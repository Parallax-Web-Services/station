using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Windows;
using System.Windows.Interop;
using Microsoft.Win32;
using Windows.System;

namespace Parallax.Station;

internal static class DefaultBrowser
{
    internal const string Name = "Parallax Station";
    internal const string ProgId = "Parallax.Station.Web";
    internal const string Client = @"Software\Clients\StartMenuInternet\Parallax.Station";
    internal const string Capabilities = Client + @"\Capabilities";
    internal const string Handler = @"Software\Classes\" + ProgId;
    internal const string Applications = @"Software\RegisteredApplications";

    // Advertise only web protocols. Windows owns the choice of default handler.
    internal static IEnumerable<(string Key, string Value, string Data)> Registration(string executable)
    {
        if (!Path.IsPathFullyQualified(executable) || !Path.GetFileName(executable).Equals("Parallax.Station.exe",StringComparison.OrdinalIgnoreCase)
            || executable.Contains('"')) throw new InvalidOperationException("Use the installed Station executable to enable browser support.");
        string command = $"\"{executable}\"";
        string icon = command + ",0";
        yield return (Handler, "", Name);
        yield return (Handler, "URL Protocol", "");
        yield return (Handler + @"\DefaultIcon", "", icon);
        yield return (Handler + @"\shell\open\command", "", command + " --browser-url \"%1\"");
        yield return (Handler + @"\Application", "ApplicationName", Name);
        yield return (Handler + @"\Application", "ApplicationIcon", icon);
        yield return (Client, "", Name);
        yield return (Client + @"\DefaultIcon", "", icon);
        yield return (Client + @"\shell\open\command", "", command);
        yield return (Capabilities, "ApplicationName", Name);
        yield return (Capabilities, "ApplicationIcon", icon);
        yield return (Capabilities, "ApplicationDescription", "Open web links in Parallax Station tabs.");
        yield return (Capabilities + @"\URLAssociations", "http", ProgId);
        yield return (Capabilities + @"\URLAssociations", "https", ProgId);
        yield return (Capabilities + @"\Startmenu", "StartMenuInternet", "Parallax.Station");
        yield return (Applications, Name, Capabilities);
    }

    internal static void Register()
    {
        foreach (var (key, name, data) in Registration(Environment.ProcessPath ?? ""))
        {
            using var entry = Registry.CurrentUser.CreateSubKey(key);
            entry.SetValue(name, data, RegistryValueKind.String);
        }
        SHChangeNotify(0x08000000, 0, IntPtr.Zero, IntPtr.Zero); // SHCNE_ASSOCCHANGED
        string page = "ms-settings:defaultapps";
        if (OperatingSystem.IsWindowsVersionAtLeast(10,0,22000))
            page += "?registeredAppUser=" + Uri.EscapeDataString(Name);
        Process.Start(new ProcessStartInfo(page) { UseShellExecute = true });
    }

    [DllImport("shell32.dll")]
    private static extern void SHChangeNotify(int change, uint flags, IntPtr first, IntPtr second);

    [DllImport("shlwapi.dll", CharSet = CharSet.Unicode)]
    private static extern int AssocQueryString(uint flags, uint field, string association, string? verb, StringBuilder result, ref uint length);

    private static string? Association(string scheme, uint field)
    {
        var value = new StringBuilder(1024);
        uint length = (uint)value.Capacity;
        return AssocQueryString(0x1000 /* ASSOCF_IS_PROTOCOL */,field,scheme,null,value,ref length) == 0 ? value.ToString() : null;
    }

    internal static bool IsStation(string? id) => string.Equals(id,ProgId,StringComparison.OrdinalIgnoreCase);
    internal static bool IsDefault(string scheme) => IsStation(Association(scheme,20 /* ASSOCSTR_PROGID */));

    // Ask Windows for a different browser if the URL would return to Station.
    // Also handle executable-based associations and an unresolved system default.
    internal static bool NeedsPicker(string? id, string? executable) =>
        IsStation(id) || string.Equals(Path.GetFileName(executable),"Parallax.Station.exe",StringComparison.OrdinalIgnoreCase)
        || (string.IsNullOrEmpty(id) && string.IsNullOrEmpty(executable));
    internal static bool NeedsPicker(string scheme) => NeedsPicker(Association(scheme,20), Association(scheme,2 /* ASSOCSTR_EXECUTABLE */));

    internal static LauncherOptions BrowserPicker()
    {
        var app = Application.Current;
        var owner = app.Windows.OfType<MainWindow>().FirstOrDefault(w => w.IsActive) ?? app.MainWindow;
        var options = new LauncherOptions { DisplayApplicationPicker = true };
        WinRT.Interop.InitializeWithWindow.Initialize(options, new WindowInteropHelper(owner).Handle);
        return options;
    }

    internal static async Task OpenExternal(Uri uri)
    {
        if (uri.Scheme is not ("http" or "https") || uri.UserInfo.Length != 0)
            throw new ArgumentException("Choose a web address without credentials.");
        if (NeedsPicker(uri.Scheme))
        {
            await Task.Yield();
            if (!await Launcher.LaunchUriAsync(uri, BrowserPicker()))
                throw new InvalidOperationException("Choose another browser to continue outside Station.");
            return;
        }
        Process.Start(new ProcessStartInfo(uri.AbsoluteUri) { UseShellExecute = true });
    }
}
