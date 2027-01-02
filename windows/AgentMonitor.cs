using System.Diagnostics;
using System.IO;
using System.Text;
using System.Text.Json;
using System.Windows;

namespace Parallax.Station;

// One monitor per signed-in desktop, shared by all windows. Neither worker
// registers the computer for remote access or attaches to an agent.
internal sealed class AgentMonitor : IDisposable
{
    private static AgentMonitor? current;
    private static readonly string[] Providers = ["codex","claude","cursor","antigravity","gemini","copilot"];
    private readonly string account;
    private readonly SlipstreamClient api;
    private readonly WorkspaceStore store;
    private CancellationTokenSource running = new();
    private Task<JsonElement>? scan;
    private DateTime sampled;
    private string? stationId, presenceIssue, historyIssue;
    private DateTimeOffset? syncedAt;
    private bool catchingUp;
    private int skippedLargeRecords;

    private AgentMonitor(string account, SlipstreamClient api, WorkspaceStore store)
    {
        this.account = account;
        this.api = api.CloneForWindow();
        this.store = store;
        Start();
    }

    internal static void Connect(string key, SlipstreamClient client, WorkspaceStore store)
    {
        if (client.UsesTestHandler || client.Origin.AbsoluteUri != "https://slipstream.codes/") return;
        if (current?.account == key) return;
        Stop();
        current = new AgentMonitor(key,client,store);
    }
    internal static AgentMonitor Require(string key) => current?.account == key ? current :
        throw new InvalidOperationException("Reconnect this window to your Parallax account.");
    internal static void Stop() { current?.Dispose(); current = null; }
    public void Dispose() { running.Cancel(); running.Dispose(); api.Dispose(); }

    private AgentPreferences Settings => store.State.AgentSync.GetValueOrDefault(account) ?? new();
    private void Start()
    {
        var settings = Settings;
        if (settings.Presence) _ = Repeat(false,running.Token);
        if (settings.History) _ = Repeat(true,running.Token);
    }

    internal object Configure(Window owner, long userId, JsonElement p)
    {
        var prior = Settings;
        var next = new AgentPreferences(p.GetProperty("presence").GetBoolean(), p.GetProperty("history").GetBoolean());
        var explanation = new List<string>();
        if (next.Presence && !prior.Presence) explanation.Add("Share this PC’s name, running agents and live session titles with your other devices. If conversation sync is on, share recent session titles too.");
        if (next.History && !prior.History) explanation.Add("Continuously upload past and new Codex and Claude Code user and assistant messages from Windows and WSL to your private Slipstream account. Conversations can include sensitive information. Turning sync off stops future uploads and keeps earlier copies.");
        if (explanation.Count > 0 && MessageBox.Show(owner,
            "Parallax account " + userId + " on slipstream.codes\n\n" + string.Join("\n\n",explanation) + "\n\nEnable for this account on this PC?",
            "Station · Agent sync",MessageBoxButton.YesNo,MessageBoxImage.Question,MessageBoxResult.No) != MessageBoxResult.Yes)
            return new { canceled=true };
        if (current != this || Settings != prior) throw new InvalidOperationException("Your connection changed. Reopen Agents.");
        store.State.AgentSync[account] = next;
        try { store.Save(); } catch { store.State.AgentSync[account] = prior; throw; }
        running.Cancel(); running.Dispose(); running = new();
        presenceIssue = historyIssue = null; catchingUp = false;
        Start();
        return new { canceled=false };
    }

    private async Task Repeat(bool history, CancellationToken stop)
    {
        int failures = 0;
        while (!stop.IsCancellationRequested)
        {
            int seconds = history ? 35 : 20;
            try
            {
                if (history)
                {
                    var (more,skipped) = await Import(stop);
                    stop.ThrowIfCancellationRequested();
                    skippedLargeRecords+=skipped;
                    catchingUp = more;
                    if (more) seconds = 6;
                    syncedAt = DateTimeOffset.UtcNow; historyIssue = null;
                }
                else
                {
                    var activity = await Snapshot();
                    stop.ThrowIfCancellationRequested();
                    var result = await api.AccountPost("station/agents",new { name=Environment.MachineName,
                        agents=activity.GetProperty("agents"), sessions=SharedSessions(activity, Settings.History) },stop);
                    stop.ThrowIfCancellationRequested();
                    stationId = result.GetProperty("id").GetString(); presenceIssue = null;
                }
                failures = 0;
            }
            catch (Exception e)
            {
                if (stop.IsCancellationRequested) return;
                string issue = e switch {
                    ServiceAccessException => "Reconnect Station to resume sync.",
                    ServiceRequestException error => $"Slipstream returned {error.StatusCode}. Sync will retry.",
                    ServiceNetworkException => "Offline. Sync will retry.",
                    _ => "Check WSL and Node.js 22 or newer. Sync will retry."
                };
                if (history) historyIssue = issue; else presenceIssue = issue;
                seconds = Math.Min(240, 15 << Math.Min(++failures,4));
            }
            try { await Task.Delay(TimeSpan.FromSeconds(seconds), stop); }
            catch (OperationCanceledException) { return; }
        }
    }

    internal async Task<object> Overview()
    {
        var snapshot = await Snapshot();
        if (current != this) throw new InvalidOperationException("Your account changed.");
        return new { local=snapshot, stationId, presence=Settings.Presence, history=Settings.History,
            presenceIssue, historyIssue, catchingUp, syncedAt, skippedLargeRecords };
    }
    private Task<JsonElement> Snapshot()
    {
        if (scan is null || scan.IsCompleted && (scan.Status != TaskStatus.RanToCompletion || DateTime.UtcNow-sampled > TimeSpan.FromSeconds(10)))
        {
            sampled=DateTime.UtcNow;
            scan=LocalSnapshot();
        }
        return scan;
    }

    internal static async Task<JsonElement> LocalSnapshot()
    {
        var processes = Task.Run(() => {
            var result = new HashSet<string>();
            using var own = Process.GetCurrentProcess();
            foreach (var process in Process.GetProcesses())
            {
                using (process) try
                {
                    string provider=process.ProcessName.ToLowerInvariant();
                    if (Providers.Contains(provider) && process.SessionId == own.SessionId) result.Add(provider);
                }
                catch (Exception) { /* Processes may exit during enumeration. */ }
            }
            return result;
        });
        JsonElement? wsl = null;
        try
        {
            using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(30));
            using var child = StartAdapter("presence");
            using var registration = timeout.Token.Register(()=>Kill(child));
            var drain = child.StandardError.BaseStream.CopyToAsync(Stream.Null,timeout.Token);
            var output = await child.StandardOutput.ReadToEndAsync(timeout.Token);
            await child.WaitForExitAsync(timeout.Token);
            await drain;
            if (child.ExitCode == 0 && output.Length <= 160000)
                wsl = JsonSerializer.Deserialize<JsonElement>(output);
        }
        catch { /* Windows app status remains available when WSL isn't installed. */ }
        return Combine(await processes,wsl);
    }

    // Sharing activity alone does not publish titles from the local history index.
    internal static JsonElement[] SharedSessions(JsonElement activity, bool history) =>
        activity.GetProperty("sessions").EnumerateArray()
            .Where(row=>history || row.GetProperty("active").GetBoolean()).ToArray();

    internal static JsonElement Combine(HashSet<string> processes, JsonElement? wsl)
    {
        var counts = Providers.ToDictionary(provider=>provider,provider=>processes.Contains(provider) ? 1 : 0);
        var sessions = new List<object>();
        if (wsl is { ValueKind: JsonValueKind.Object } data)
        {
            foreach (var row in data.GetProperty("agents").EnumerateArray())
            {
                string provider = row.GetProperty("provider").GetString() ?? "";
                if (counts.TryGetValue(provider,out int count))
                    counts[provider] = Math.Max(count,Math.Clamp(row.GetProperty("count").GetInt32(),0,100));
            }
            foreach (var row in data.GetProperty("sessions").EnumerateArray().Take(100))
            {
                var provider = row.GetProperty("provider").GetString();
                var id = row.GetProperty("id").GetString();
                if (provider is not ("claude" or "codex") || id?.Length != 64 || !id.All(char.IsAsciiHexDigitLower)) continue;
                string title = row.GetProperty("title").GetString() ?? "";
                if (string.IsNullOrWhiteSpace(title)) title = provider + " · " + id[..8];
                if (row.TryGetProperty("active",out var flag) && flag.ValueKind == JsonValueKind.False)
                {
                    if (provider!="claude" || !row.TryGetProperty("source",out var source) ||
                        source.GetString() is not ("windows" or "wsl") ||
                        !row.TryGetProperty("updatedAt",out var when) || !when.TryGetDateTimeOffset(out var modified)) continue;
                    sessions.Add(new { provider,id,title,active=false,source=source.GetString(),updatedAt=modified.UtcDateTime });
                }
                else sessions.Add(new { provider,id,title,active=true });
            }
        }
        return JsonSerializer.SerializeToElement(new { name=Environment.MachineName, wsl=wsl.HasValue,
            agents=counts.Select(pair=>new { provider=pair.Key,active=pair.Value>0,count=pair.Value }),sessions });
    }

    internal static async Task WriteKits(Stream target,Func<int,Task<JsonElement>> read)
    {
        using var zip=new System.IO.Compression.ZipArchive(target,System.IO.Compression.ZipArchiveMode.Create,true);
        int offset=0;
        for (int page=1; page<=10000; page++)
        {
            var result=await read(offset);
            if (result.GetProperty("kit") is not { ValueKind: JsonValueKind.Object } kit) throw new InvalidDataException();
            using var stream=zip.CreateEntry($"parachute-{page:D5}.json").Open();
            byte[] raw=Encoding.UTF8.GetBytes(kit.GetRawText());
            await stream.WriteAsync(raw);
            if (result.GetProperty("nextOffset") is { ValueKind: JsonValueKind.Null }) return;
            int next=result.GetProperty("nextOffset").GetInt32();
            if (next<=offset) throw new InvalidDataException();
            offset=next;
        }
        throw new InvalidDataException("The conversation is too large for a single archive.");
    }

    private static void Kill(Process child)
    {
        try { if (!child.HasExited) child.Kill(entireProcessTree:true); } catch { }
    }
    private static Process StartAdapter(string mode)
    {
        var start = new ProcessStartInfo(LocalAgent.Wsl, LocalAgent.Arguments + mode) {
            UseShellExecute=false,CreateNoWindow=true,RedirectStandardInput=true,RedirectStandardOutput=true,RedirectStandardError=true,
            StandardInputEncoding=new UTF8Encoding(false),StandardOutputEncoding=Encoding.UTF8
        };
        if (mode is "sync-history" or "presence")
        {
            start.Environment["STATION_WINDOWS_HOME"] = Environment.GetFolderPath(Environment.SpecialFolder.UserProfile);
            start.Environment["WSLENV"] = "STATION_WINDOWS_HOME/p" +
                (start.Environment.TryGetValue("WSLENV",out var env) && !string.IsNullOrEmpty(env) ? ":"+env : "");
        }
        return Process.Start(start) ?? throw new IOException("Local agent adapter unavailable.");
    }
    private async Task<(bool more,int skipped)> Import(CancellationToken stop)
    {
        using var timeout=CancellationTokenSource.CreateLinkedTokenSource(stop);
        timeout.CancelAfter(TimeSpan.FromMinutes(3));
        var cancel=timeout.Token;
        using var child = StartAdapter("sync-history");
        using var registration = cancel.Register(()=>Kill(child));
        try
        {
            var drain=child.StandardError.BaseStream.CopyToAsync(Stream.Null,cancel);
            var result=await Transfer(child.StandardOutput,child.StandardInput,account,
                chunk => api.AccountPost("station/agents/history",chunk,cancel),cancel);
            child.StandardInput.Close();
            await child.WaitForExitAsync(cancel);
            await drain;
            if (child.ExitCode != 0) throw new InvalidDataException();
            return result;
        }
        finally { Kill(child); }
    }

    // Keep transcript bytes inside the native process. Only the historic
    // page the owner explicitly opens is ever returned to the shell.
    internal static async Task<(bool more,int skipped)> Transfer(TextReader input,TextWriter output,string key,
        Func<JsonElement,Task<JsonElement>> post,CancellationToken stop)
    {
        await output.WriteLineAsync(JsonSerializer.Serialize(new { account=key.ToLowerInvariant() }));
        await output.FlushAsync(stop);
        for (int i=0; i<=8; i++)
        {
            string? line=await input.ReadLineAsync(stop);
            if (line == null || line.Length > 524288) throw new InvalidDataException();
            using var doc=JsonDocument.Parse(line);
            var value=doc.RootElement;
            if (value.TryGetProperty("done",out var done) && done.GetBoolean()) return (value.GetProperty("more").GetBoolean(), value.TryGetProperty("skippedLargeRecords",out var count) ? count.GetInt32() : 0);
            if (i==8 || value.GetProperty("provider").GetString() is not ("codex" or "claude") ||
                value.GetProperty("messages").GetArrayLength()>100 ||
                value.GetProperty("messages").EnumerateArray().Any(m=>m.GetProperty("role").GetString() is not ("user" or "assistant")))
                throw new InvalidDataException();
            long nextOffset=value.GetProperty("nextOffset").GetInt64();
            if (nextOffset<=value.GetProperty("offset").GetInt64()) throw new InvalidDataException();
            stop.ThrowIfCancellationRequested();
            var result=await post(value);
            stop.ThrowIfCancellationRequested();
            if (result.GetProperty("nextOffset").GetInt64()!=nextOffset) throw new InvalidDataException();
            await output.WriteLineAsync(JsonSerializer.Serialize(new { nextOffset }));
            await output.FlushAsync(stop);
        }
        throw new InvalidDataException();
    }
}
