using System.Diagnostics;
using System.IO;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;

namespace Parallax.Station;

// A provider and an exact local ID are the only routing input. There is no
// host URL, executable, shell command, prompt text or raw RPC in this bridge.
internal sealed record LocalAgent(string Provider, string Id, string Mode)
{
    private static string DirectoryPath => Path.Combine(AppContext.BaseDirectory, "LocalAgent");
    internal static string Wsl => Path.Combine(Environment.SystemDirectory, "wsl.exe");
    internal static string Arguments
    {
        get
        {
            if (!File.Exists(Path.Combine(DirectoryPath, "station.cjs")) ||
                !File.Exists(Path.Combine(DirectoryPath, "station.sh")) || !File.Exists(Wsl))
                throw new InvalidOperationException("This build needs the packaged local adapters and WSL.");
            return $" --cd \"{DirectoryPath}\" --exec /bin/bash ./station.sh ";
        }
    }

    internal static LocalAgent Parse(JsonElement request)
    {
        string provider = request.GetProperty("provider").GetString() ?? "";
        string id = request.GetProperty("id").GetString() ?? "";
        string mode = request.GetProperty("mode").GetString() ?? "";
        bool allowed = provider switch
        {
            "codex" => mode is "read" or "queue" && Guid.TryParseExact(id,"D",out var guid) && guid.ToString("D") == id,
            "claude" => mode is "read" or "attach" && Regex.IsMatch(id, @"\A[a-f0-9]{8}\z"),
            _ => false
        };
        if (!allowed) throw new InvalidOperationException("Select a valid session and access level.");
        return new(provider,id,mode);
    }

    internal string ReadOnlyMcpConfig()
    {
        var launch = new {
            command = Wsl,
            args = new[] { "--cd", DirectoryPath, "--exec", "/bin/bash", "./station.sh", "mcp", Provider, Id }
        };
        var servers = new Dictionary<string, object> { ["station-" + Provider + "-" + Id[..8]] = launch };
        return JsonSerializer.Serialize(new { mcpServers = servers }, new JsonSerializerOptions { WriteIndented = true });
    }

    internal TerminalProfile Profile()
    {
        string label = Provider == "codex" ? "Codex" : "Claude Code";
        string action = Mode == "attach" ? "attach" : "console";
        string send = Mode == "queue" ? " --allow-send" : "";
        return new(Wsl, Arguments + $"{action} {Provider} {Id}{send}", $"{label} · {Id[..8]}");
    }

    internal static async Task<JsonElement> ListAsync()
    {
        var start = new ProcessStartInfo(Wsl, Arguments + "list") {
            UseShellExecute=false, CreateNoWindow=true, RedirectStandardOutput=true,
            RedirectStandardError=true, StandardOutputEncoding=Encoding.UTF8
        };
        using var child = Process.Start(start) ?? throw new InvalidOperationException("Could not start the WSL adapters.");
        try
        {
            using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(22));
            var output = child.StandardOutput.ReadToEndAsync(timeout.Token);
            var errors = child.StandardError.BaseStream.CopyToAsync(Stream.Null, timeout.Token);
            await child.WaitForExitAsync(timeout.Token);
            await errors;
            var text = await output;
            if (child.ExitCode != 0 || text.Length > 100000) throw new InvalidDataException();
            using var json = JsonDocument.Parse(text);
            var root = json.RootElement;
            if (root.GetProperty("sessions").ValueKind != JsonValueKind.Array ||
                root.GetProperty("unavailable").ValueKind != JsonValueKind.Array) throw new InvalidDataException();
            return root.Clone();
        }
        catch
        {
            try { if (!child.HasExited) child.Kill(entireProcessTree:true); } catch { }
            throw new InvalidOperationException("Could not list local sessions. Check WSL and Node.js 22 or later.");
        }
    }
}
