using System.Text.Json;

namespace Parallax.Station;

internal static class AndroidRemoteChecks
{
    // Only constructed with isolated=true. No device, subprocess, or Windows prompt is required.
    internal static void Run()
    {
        Check(AndroidRemote.PackageVersion("scrcpy-win64-v4.1") == new Version(4, 1)
            && AndroidRemote.PackageVersion("scrcpy-win64-v4.10.1") > AndroidRemote.PackageVersion("scrcpy-win64-v4.9"),
            "WinGet package versions were not compared numerically.");
        foreach (var invalid in new[] { "scrcpy-win64-v4.0", "scrcpy-win64-v4.1-beta", "scrcpy-win32-v5.0",
            "scrcpy-win64-v4.1\\other", "scrcpy-win64-v4.1.1.exe", "../scrcpy-win64-v4.1", "scrcpy-win64-v04.01" })
            Check(AndroidRemote.PackageVersion(invalid) == null, "An unexpected package directory was accepted.");

        const string header = "List of devices attached\r\n";
        const string usb = "test-SERIAL device product:phone model:Pixel_7 device:panther transport_id:5\r\n";
        const string wifi = "192.0.2.1:5555 device model:Second_Phone transport_id:9\n";
        const string wireless = "adb-test-X._adb-tls-connect._tcp device model:Wireless transport_id:12\n";
        var phones = AndroidRemote.Parse(header + usb + wifi + wireless);
        Check(phones.Length == 3 && phones[0].Name == "Pixel 7" && phones[0].Connection == "USB"
            && phones[1].Connection == "Wi-Fi" && phones[2].Connection == "Wi-Fi", "Device labels do not match their transports.");
        Check(AndroidRemote.Current(phones[0], AndroidRemote.Parse(header + wifi + usb), 100, 99),
            "Reordering devices invalidated the selected phone.");
        Check(!AndroidRemote.Current(phones[0], phones, 100, 100), "An expired choice remained usable.");
        foreach (var changed in new[]
        {
            "", wifi, usb.Replace("id:5", "id:6"), usb.Replace("test-SERIAL", "replacement"),
            usb.Replace("Pixel_7", "replacement"), usb.Replace(" device ", " offline "),
            usb.Replace(" device ", " unauthorized "), usb.Replace(" device ", " recovery ")
        })
            Check(!AndroidRemote.Current(phones[0], AndroidRemote.Parse(header + changed), 100, 10),
                "A changed or unauthorized Android connection passed review.");

        Check(AndroidRemote.Parse(header + "bad;input device transport_id:2\n--option device transport_id:3\nmissing device\n").Length == 0,
            "An invalid serial or missing transport was offered.");
        Reject(() => AndroidRemote.Parse(header + usb + usb.Replace("id:5", "id:8")));
        Reject(() => AndroidRemote.Parse(header + usb + wifi.Replace("id:9", "id:5")));
        Reject(() => AndroidRemote.Parse(header + usb + usb.Replace("test-SERIAL", "another").Replace("id:5", "id:8")));
        Reject(() => AndroidRemote.Parse("malformed\n" + usb));

        Check(AndroidRemote.HasShuttle("package:/data/app/services.parallax.mobile-abc/base.apk\r\n")
            && !AndroidRemote.HasShuttle("") && !AndroidRemote.HasShuttle("Error: package not found"),
            "Shuttle installation check did not recognize the Android package response.");
        string? workspace = "local";
        var remote = new AndroidRemote(true, () => workspace);
        string Discover()
        {
            var data = JsonSerializer.SerializeToElement(remote.DiscoverAsync().GetAwaiter().GetResult());
            var item = data.GetProperty("devices").EnumerateArray().Single();
            Check(!data.GetRawText().Contains("fixture-device") && item.EnumerateObject().Count() == 3
                && item.GetProperty("name").GetString() == "Pixel 7" && item.GetProperty("connection").GetString() == "USB",
                "Android discovery exposed a native identifier or lost its fixture.");
            return item.GetProperty("id").GetString()!;
        }
        var stale = Discover();
        workspace = "other";
        Reject(() => remote.OpenAsync(stale).GetAwaiter().GetResult());
        workspace = "local";
        var first = Discover();
        var second = Discover();
        Check(first != second && Guid.TryParseExact(second, "N", out _), "Find phone reused a previous choice.");
        Reject(() => remote.OpenAsync(first).GetAwaiter().GetResult());
        Reject(() => remote.OpenAsync("fixture-device").GetAwaiter().GetResult());
        var cancel = JsonSerializer.SerializeToElement(remote.OpenAsync(second).GetAwaiter().GetResult());
        Check(cancel.GetProperty("cancelled").GetBoolean() && !cancel.GetProperty("opened").GetBoolean(),
            "The isolated Android check did not cancel safely.");
        Reject(() => remote.OpenAsync(second).GetAwaiter().GetResult());
    }

    private static void Check(bool success, string message)
    {
        if (!success) throw new InvalidOperationException(message);
    }

    private static void Reject(Action attempt)
    {
        try { attempt(); }
        catch (InvalidOperationException) { return; }
        throw new InvalidOperationException("An ambiguous, stale or untrusted Android selection was accepted.");
    }
}
