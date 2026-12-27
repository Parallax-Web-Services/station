using System.Diagnostics;
using System.IO;

namespace Parallax.Station;

// Chromium runs as a full browser. The WebView2 shell never receives its page,
// account, session state or screen contents.
internal static class StationBrowser
{
    internal static readonly string Executable = Path.Combine(AppContext.BaseDirectory, "Browser", "chrome.exe");

    internal static bool Installed()
    {
        if (!File.Exists(Executable)) return false;
        var product = FileVersionInfo.GetVersionInfo(Executable);
        // Catch packaging mistakes. The installer is responsible for trusting the build.
        return product.CompanyName == "Parallax Web Services" && product.ProductName == "Parallax";
    }

    internal static ProcessStartInfo RemoteDesktop(string directory, string workspace, Uri target)
    {
        // The key is supplied by StationRuntime, never by a page.
        var profile = Path.Combine(directory, "browser-profiles", workspace);
        return new ProcessStartInfo(Executable)
        {
            WorkingDirectory = Path.GetDirectoryName(Executable)!,
            UseShellExecute = false,
            ArgumentList = { "--user-data-dir=" + profile, target.AbsoluteUri },
        };
    }
}
