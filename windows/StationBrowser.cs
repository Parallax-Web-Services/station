using System.Diagnostics;
using System.IO;
using System.Security.Cryptography;
using System.Text.Json;

namespace Parallax.Station;

// Full browser processes own their pages, sessions and account data. No browser
// executable, command-line switch, profile path or destination comes from JS.
internal static class StationBrowser
{
    internal const string Parallax = "parallax", Preview = "chromium-preview", External = "external";
    internal static readonly string Executable = Path.Combine(AppContext.BaseDirectory, "Browser", "chrome.exe");

    internal static string Detect()
    {
        try
        {
            if (!File.Exists(Executable)) return External;
            var product = FileVersionInfo.GetVersionInfo(Executable);
            var root = Path.GetDirectoryName(Executable)!;
            string version = product.ProductVersion ?? "";
            if (!Version.TryParse(version, out var parsed) || parsed.ToString() != version) return External;
            // Chromium's installer archive stores runtime files under its version.
            // A standalone browser binary alone is not a usable distribution.
            string runtime = File.Exists(Path.Combine(root,"chrome.dll")) ? root : Path.Combine(root,version);
            foreach (var file in new[] { "chrome.dll", "chrome_elf.dll", "resources.pak", "icudtl.dat", "chrome_100_percent.pak", @"locales\en-US.pak" })
                if (!File.Exists(Path.Combine(runtime,file))) return External;
            if (FileVersionInfo.GetVersionInfo(Path.Combine(runtime,"chrome.dll")).ProductVersion != version) return External;
            // The release packager is responsible for verifying the trusted fork.
            if (product.CompanyName == "Parallax Web Services" && product.ProductName == "Parallax") return Parallax;

            // Only explicit development builds contain this pin. Never present
            // upstream Chromium as the Parallax fork or share their profiles.
            using var pin = typeof(StationBrowser).Assembly.GetManifestResourceStream("chromium-preview.json");
            if (pin == null || product.CompanyName != "The Chromium Authors" || product.ProductName != "Chromium") return External;
            using var data = JsonDocument.Parse(pin);
            if (data.RootElement.GetProperty("version").GetString() != version) return External;
            using var fileStream = File.OpenRead(Executable);
            var sha = Convert.ToHexString(SHA256.HashData(fileStream));
            return sha.Equals(data.RootElement.GetProperty("executableSha256").GetString(), StringComparison.OrdinalIgnoreCase) ? Preview : External;
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException or System.ComponentModel.Win32Exception)
        { return External; }
    }

    internal static Uri Destination(string method) => method switch
    {
        "desktop.access" => new("https://remotedesktop.google.com/access"),
        "desktop.support" => new("https://remotedesktop.google.com/support"),
        _ => throw new ArgumentException("Unknown remote desktop action.")
    };

    internal static ProcessStartInfo RemoteDesktop(string directory, string workspace, string client, string method)
    {
        if (client is not (Preview or Parallax)) throw new InvalidOperationException("Open Remote desktop to select a browser.");
        var profiles = client == Preview ? "chromium-preview-profiles" : "browser-profiles";
        var profile = Path.Combine(directory,profiles,workspace);
        return new ProcessStartInfo(Executable)
        {
            WorkingDirectory = Path.GetDirectoryName(Executable)!,
            UseShellExecute = false,
            ArgumentList = { "--user-data-dir=" + profile, "--no-first-run", "--no-default-browser-check", Destination(method).AbsoluteUri },
        };
    }
}
