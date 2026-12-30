using System.Diagnostics;
using System.IO;
using System.Text.Json;
using System.Security.Cryptography;
using System.Text;

namespace Parallax.Station;

internal sealed class KontaktInstallation
{
    internal const string Release = "FD38ABB6E040921D256ACB5420BEE0422474A7FD050B2BB7F5DA5FA666C003E4";
    const string Updater = "7B786D938AE241DDADBB56F91241CEC24D21C1D20D6B94BE2FA3E524416BB4C7";
    const string Patched = "AFFF22C84DE7EE8B94BD48446AAEE2B511DA39E872CC4C1D5880C22EC7194F9D";
    const string Legacy = "E38C12655FD7B65DA3E08E931E44C1301D4636FBB5F419498D88A9616280406D";

    internal static string Default => Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
        "Unravel", "InstrumentWorker");
    internal static string Hash(string code) => Convert.ToHexString(SHA256.HashData(
        Encoding.UTF8.GetBytes(code.Replace("\r\n", "\n"))));

    internal static string Python(string root) => Path.Combine(root, "venv", "Scripts", "python.exe");
    internal static string Inspect(string root, string expected = Release)
    {
        if (!Path.IsPathFullyQualified(root) || root.StartsWith(@"\\") || !Directory.Exists(root)) return "missing";
        for (DirectoryInfo? parent = new(root); parent != null; parent = parent.Parent)
            if ((parent.Attributes & FileAttributes.ReparsePoint) != 0) return "unsafe";
        foreach (string name in new[] { "venv", "venv/Scripts", "unravel_worker" })
        {
            var directory = new DirectoryInfo(Path.Combine(root, name));
            if (!directory.Exists) return "missing";
            if (directory.Attributes.HasFlag(FileAttributes.ReparsePoint)) return "unsafe";
        }
        var module = Path.Combine(root, "unravel_worker", "remote_instrument.py");
        foreach (string path in new[] { Python(root), Path.Combine(root,"venv/pyvenv.cfg"), module,
            Path.Combine(root,"unravel_worker/__init__.py"), Path.Combine(root,"host.json"), Path.Combine(root,"connection.json") })
        {
            if (!File.Exists(path)) return path.EndsWith(".json") ? "configuration" : "missing";
            if (File.GetAttributes(path).HasFlag(FileAttributes.ReparsePoint)) return "unsafe";
        }
        if (new FileInfo(module).Length > 65536) return "unsupported";
        string hash = Hash(File.ReadAllText(module));
        if (hash == expected) return "stopped";
        return hash is Legacy or Patched ? "update" : "unsupported";
    }

    // A process inventory is a veto only. It can never establish ownership.
    internal static string Inventory(string root)
    {
        var locatorType = Type.GetTypeFromProgID("WbemScripting.SWbemLocator", true)!;
        dynamic locator = Activator.CreateInstance(locatorType)!;
        dynamic service = locator.ConnectServer(".", @"root\cimv2");
        dynamic processes = service.ExecQuery("SELECT CommandLine,ExecutablePath FROM Win32_Process WHERE Name='python.exe' OR Name='pythonw.exe'");
        bool uncertain = false;
        foreach (dynamic item in processes)
        {
            string? command = item.Properties_.Item("CommandLine").Value;
            if (string.IsNullOrEmpty(command)) { uncertain = true; continue; }
            if (command.Contains("unravel_worker.remote_instrument", StringComparison.OrdinalIgnoreCase) ||
                command.Contains("remote_instrument.py", StringComparison.OrdinalIgnoreCase))
            {
                if (command.Contains(root, StringComparison.OrdinalIgnoreCase) ||
                    string.Equals((string?)item.Properties_.Item("ExecutablePath").Value, Python(root), StringComparison.OrdinalIgnoreCase))
                    return "outside";
                uncertain = true;
            }
        }
        return uncertain ? "uncertain" : "clear";
    }

    internal static ProcessStartInfo Invocation(string root, params string[] args)
    {
        var start = new ProcessStartInfo(Python(root))
        {
            UseShellExecute = false, CreateNoWindow = true, WorkingDirectory = root,
            RedirectStandardError = true, RedirectStandardOutput = true
        };
        start.Environment.Remove("PYTHONPATH");
        start.Environment.Remove("PYTHONHOME");
        start.Environment["PYTHONNOUSERSITE"] = "1";
        foreach (string arg in args) start.ArgumentList.Add(arg);
        return start;
    }

    private static string Fetch(string root, DirectoryInfo staging)
    {
        var script = Path.Combine(staging.FullName,"fetch.py");
        using (var source = typeof(KontaktInstallation).Assembly.GetManifestResourceStream("KontaktFetch.py")!)
        using (var target = File.Open(script,FileMode.CreateNew,FileAccess.Write))
            source.CopyTo(target);
        using var child = Process.Start(Invocation(root,"-I","-B",script))!;
        var output = child.StandardOutput.BaseStream.CopyToAsync(Stream.Null);
        var errors = child.StandardError.BaseStream.CopyToAsync(Stream.Null);
        child.WaitForExit();
        Task.WaitAll(output,errors);
        return child.ExitCode switch { 0 => "ready", 3 => "authorization", 4 => "configuration", 5 => "conflict", _ => "unavailable" };
    }

    // A private distribution can carry the package alongside Station. Otherwise
    // the installed worker requests only the two pinned files from its own server.
    internal static string Update(string root, Func<bool>? confirmLegacy)
    {
        var staging = Directory.CreateTempSubdirectory("station-kontakt-");
        try
        {
            string package = Path.Combine(AppContext.BaseDirectory,"kontakt-worker.json");
            if (!File.Exists(package))
            {
                var result = Fetch(root, staging);
                if (result != "ready") return result;
                package = Path.Combine(staging.FullName,"package.json");
            }
            if (new FileInfo(package).Length > 131072 || File.GetAttributes(package).HasFlag(FileAttributes.ReparsePoint))
                return "package";
            using var document = JsonDocument.Parse(File.ReadAllBytes(package));
            var files = document.RootElement;
            if (files.EnumerateObject().Count() != 2) return "package";
            foreach (var (name, hash) in new[] { ("update_private_host.py", Updater), ("remote_instrument.py", Release) })
            {
                string? code = files.GetProperty(name).GetString();
                if (code == null || Hash(code) != hash) return "package";
                File.WriteAllText(Path.Combine(staging.FullName, name), code);
            }
            var options = Invocation(root, "-I", "-B", Path.Combine(staging.FullName,"update_private_host.py"), "--directory",root);
            options.ArgumentList.Add("--prompt-legacy");
            options.RedirectStandardInput = true;
            using var child = Process.Start(options)!;
            var stderr = child.StandardError.ReadToEndAsync();
            // Keep the same updater and directory handle throughout confirmation.
            // Only the native dialog can authorize recovery, never a WebView message.
            using (var input = child.StandardInput)
            {
                if (child.StandardOutput.ReadLine() == "confirm-legacy")
                {
                    bool approved = confirmLegacy?.Invoke() == true;
                    input.WriteLine(approved ? "recover" : "cancel");
                }
            }
            var stdout = child.StandardOutput.BaseStream.CopyToAsync(Stream.Null);
            child.WaitForExit();
            Task.WaitAll(stdout, stderr);
            if (child.ExitCode == 0) return Inspect(root);
            return stderr.Result.Trim() switch
            {
                "Update blocked: confirm" => "confirm",
                "Update blocked: unconfirmed" => "unconfirmed",
                "Update blocked: interpreter" => "interpreter",
                "Update blocked: render" => "renderGuard",
                "Update blocked: occupied" => "occupied",
                "Update blocked: busy" => "conflict",
                "Update blocked: configuration" => "configuration",
                "Update blocked: unsafe" => "unsafe",
                _ => "unsupported"
            };
        }
        catch { return "package"; }
        finally
        {
            foreach (string file in new[] { "fetch.py", "package.json", "update_private_host.py", "remote_instrument.py" })
                File.Delete(Path.Combine(staging.FullName,file));
            staging.Delete();
        }
    }
}
