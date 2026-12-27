using System.Diagnostics;
using System.IO;
using System.Text.RegularExpressions;
using System.Windows;

namespace Parallax.Station;

// One instance per shell window. Device serials and transport IDs never cross the WebView bridge.
internal sealed class AndroidRemote(bool isolated, Func<string?> context)
{
    internal sealed record Phone(string Serial, uint Transport, string Name, string Connection);
    private readonly Dictionary<string, Phone> choices = new();
    private string? workspace;
    private long deadline;
    private string package = "";
    private int busy;
    private const string Fixture = "List of devices attached\nfixture-device device model:Pixel_7 transport_id:7\n";
    private const string Changed = "The phone selection expired or changed. Choose Find phone again.";

    internal async Task<object> DiscoverAsync()
    {
        Enter();
        try
        {
            choices.Clear();
            workspace = context();
            package = isolated ? "" : FindPackage();
            var phones = Parse(isolated ? Fixture : await InventoryAsync());
            if (workspace == null || context() != workspace) throw new InvalidOperationException(Changed);
            foreach (var phone in phones) choices.Add(Guid.NewGuid().ToString("N"), phone);
            deadline = Environment.TickCount64 + 60_000;
            return new { devices = choices.Select(p => new { id = p.Key, name = p.Value.Name, connection = p.Value.Connection }).ToArray() };
        }
        finally { Volatile.Write(ref busy, 0); }
    }

    internal async Task<object> OpenAsync(string id)
    {
        Enter();
        try
        {
            if (id is not { Length: 32 } || !choices.Remove(id, out var phone) || Environment.TickCount64 >= deadline
                || workspace == null || context() != workspace)
                throw new InvalidOperationException(Changed);
            if (isolated) return new { opened = false, cancelled = true };

            // Leave time for verification and startup before the shell's 60-second RPC timeout.
            long launchBy = Math.Min(deadline, Environment.TickCount64 + 40_000);
            // Leave the WebView callback before entering a modal Windows message loop.
            await Task.Yield();
            var answer = MessageBox.Show(
                $"Open Shuttle on {phone.Name} ({phone.Connection})?\n\n" +
                "A separate scrcpy window gives this computer full control of the phone, including other apps and notifications. " +
                "Audio and automatic clipboard sync are off. Close the scrcpy window to end control.",
                "Allow Android control?", MessageBoxButton.YesNo, MessageBoxImage.Warning, MessageBoxResult.No);
            if (answer != MessageBoxResult.Yes) return new { opened = false, cancelled = true };

            if (Environment.TickCount64 >= launchBy || context() != workspace || package != FindPackage()) throw new InvalidOperationException(Changed);
            // Check only Shuttle, on the approved transport. scrcpy alone can still mirror a
            // phone if its --start-app target is missing.
            var installed = await ReadAdbAsync("Check that Shuttle is installed and the phone is connected, then try again.",
                "-t", phone.Transport.ToString(System.Globalization.CultureInfo.InvariantCulture), "shell", "pm", "path", Shuttle);
            if (!HasShuttle(installed)) throw new InvalidOperationException("Install Shuttle on this phone before connecting.");
            var current = Parse(await InventoryAsync());
            var info = Command(true);
            info.ArgumentList.Add("--serial=" + phone.Serial);
            info.ArgumentList.Add("--start-app=" + Shuttle);
            info.ArgumentList.Add("--no-power-on");
            info.ArgumentList.Add("--no-audio");
            info.ArgumentList.Add("--no-clipboard-autosync");
            if (context() != workspace || !Current(phone, current, launchBy, Environment.TickCount64)) throw new InvalidOperationException(Changed);
            try
            {
                var process = Process.Start(info) ?? throw new InvalidOperationException();
                var exit = process.WaitForExitAsync();
                _ = DiscardOutputAsync(process, exit);
                await Task.WhenAny(exit, Task.Delay(1000));
                if (exit.IsCompleted) throw new InvalidOperationException();
                return new { opened = true };
            }
            catch { throw new InvalidOperationException("scrcpy could not start. Check that Shuttle is installed and the phone is still connected."); }
        }
        finally { Volatile.Write(ref busy, 0); }
    }

    private void Enter()
    {
        if (Interlocked.Exchange(ref busy, 1) != 0)
            throw new InvalidOperationException("Finish the current phone request first.");
    }

    internal static bool Current(Phone selected, Phone[] phones, long expires, long now) =>
        now < expires && phones.Contains(selected);

    internal static Phone[] Parse(string text)
    {
        var lines = text.Split('\n', StringSplitOptions.TrimEntries | StringSplitOptions.RemoveEmptyEntries);
        if (lines.FirstOrDefault() != "List of devices attached")
            throw new InvalidOperationException("Windows could not read the Android device list.");
        var serials = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        var transports = new HashSet<uint>();
        var phones = new List<Phone>();
        foreach (var line in lines.Skip(1))
        {
            var fields = line.Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries);
            var serial = fields[0];
            var ids = fields.Where(f => f.StartsWith("transport_id:", StringComparison.Ordinal)).ToArray();
            if (!serials.Add(serial) || ids.Length > 1)
                throw new InvalidOperationException("Windows found conflicting Android connections. Connect one phone and try again.");
            if (ids.Length == 0 || !uint.TryParse(ids[0][13..], out var transport) || transport == 0) continue;
            if (!transports.Add(transport))
                throw new InvalidOperationException("Windows found conflicting Android connections. Connect one phone and try again.");
            if (fields.Length < 2 || fields[1] != "device" || serial.StartsWith("emulator-", StringComparison.OrdinalIgnoreCase)
                || !Regex.IsMatch(serial, @"\A[A-Za-z0-9\[][A-Za-z0-9_.:\[\]-]{0,191}\z")) continue;
            var model = fields.FirstOrDefault(f => f.StartsWith("model:", StringComparison.Ordinal))?[6..];
            var name = model != null && Regex.IsMatch(model, @"\A[A-Za-z0-9][A-Za-z0-9_.-]{0,47}\z")
                && !model.Contains(serial, StringComparison.OrdinalIgnoreCase) ? model.Replace('_', ' ') : "Android phone";
            bool wireless = serial.Contains(':') || serial.Contains("._adb-tls-connect._tcp", StringComparison.OrdinalIgnoreCase);
            phones.Add(new Phone(serial, transport, name, wireless ? "Wi-Fi" : "USB"));
        }
        if (phones.GroupBy(p => (p.Name, p.Connection)).Any(group => group.Count() > 1))
            throw new InvalidOperationException("Two phones have the same name and connection. Connect just the phone you want to use.");
        return phones.ToArray();
    }

    internal static Version? PackageVersion(string name)
    {
        const string prefix = "scrcpy-win64-v";
        if (!name.StartsWith(prefix, StringComparison.Ordinal)) return null;
        string suffix = name[prefix.Length..];
        return Regex.IsMatch(suffix, @"\A[1-9][0-9]{0,3}(?:\.(?:0|[1-9][0-9]{0,3})){1,2}\z")
            && Version.TryParse(suffix, out var version) && version >= new Version(4, 1) ? version : null;
    }

    private static string FindPackage()
    {
        string root = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
            "Microsoft", "WinGet", "Packages", "Genymobile.scrcpy_Microsoft.Winget.Source_8wekyb3d8bbwe");
        static bool Direct(string path) => !File.GetAttributes(path).HasFlag(FileAttributes.ReparsePoint);
        try
        {
            if (Path.IsPathFullyQualified(root) && Directory.Exists(root) && Direct(root))
            {
                var candidates = Directory.EnumerateDirectories(root, "scrcpy-win64-v*")
                    .Select(path => (path, version: PackageVersion(Path.GetFileName(path))))
                    .Where(c => c.version != null).OrderByDescending(c => c.version);
                foreach (var (path, _) in candidates)
                {
                    if (Direct(path) && new[] { "adb.exe", "scrcpy.exe", "scrcpy-server" }
                        .Select(file => Path.Combine(path, file)).All(file => File.Exists(file) && Direct(file))) return path;
                }
            }
        }
        catch (IOException) { }
        catch (UnauthorizedAccessException) { }
        throw new InvalidOperationException("Station needs scrcpy 4.1 or newer from WinGet for this Windows user.");
    }

    private ProcessStartInfo Command(bool mirror)
    {
        var adb = Path.Combine(package, "adb.exe");
        var scrcpy = Path.Combine(package, "scrcpy.exe");
        var server = Path.Combine(package, "scrcpy-server");
        var info = new ProcessStartInfo(mirror ? scrcpy : adb)
        {
            UseShellExecute = false, CreateNoWindow = true, WorkingDirectory = package,
            RedirectStandardOutput = true, RedirectStandardError = true
        };
        info.Environment.Clear();
        foreach (var key in new[] { "SystemRoot", "USERPROFILE", "LOCALAPPDATA", "APPDATA", "TEMP", "TMP" })
            info.Environment[key] = Environment.GetEnvironmentVariable(key);
        info.Environment["ADB"] = adb;
        info.Environment["SCRCPY_SERVER_PATH"] = server;
        info.Environment["ADB_MDNS_AUTO_CONNECT"] = "0";
        return info;
    }

    private const string Shuttle = "services.parallax.mobile";
    internal static bool HasShuttle(string result) => result.Split('\n', StringSplitOptions.TrimEntries)
        .Any(line => line.StartsWith("package:/", StringComparison.Ordinal) && line.EndsWith(".apk", StringComparison.Ordinal));

    private Task<string> InventoryAsync() => ReadAdbAsync(
        "Windows could not list authorized Android phones. Check the connection and choose Find phone.", "devices", "-l");

    private async Task<string> ReadAdbAsync(string failure, params string[] arguments)
    {
        var info = Command(false);
        foreach (var argument in arguments) info.ArgumentList.Add(argument);
        using var process = new Process { StartInfo = info };
        try
        {
            process.Start();
            var output = ReadBoundedAsync(process.StandardOutput);
            await Task.WhenAll(output, ReadBoundedAsync(process.StandardError), process.WaitForExitAsync())
                .WaitAsync(TimeSpan.FromSeconds(8));
            if (process.ExitCode != 0) throw new IOException();
            return await output;
        }
        catch
        {
            try { if (!process.HasExited) process.Kill(); } catch { }
            throw new InvalidOperationException(failure);
        }
    }

    private static async Task<string> ReadBoundedAsync(StreamReader reader)
    {
        var buffer = new char[32769];
        int count = await reader.ReadBlockAsync(buffer.AsMemory());
        if (count == buffer.Length) throw new IOException();
        return new string(buffer, 0, count);
    }

    // Neither child stream is a safe source of diagnostics for the UI or a log.
    private static async Task DiscardOutputAsync(Process process, Task exit)
    {
        using (process)
        {
            try
            {
                await Task.WhenAll(process.StandardOutput.BaseStream.CopyToAsync(Stream.Null),
                    process.StandardError.BaseStream.CopyToAsync(Stream.Null), exit);
            }
            catch { }
        }
    }
}
