using System.Diagnostics;
using System.IO;
using System.Text.Json;
using System.Text.RegularExpressions;

namespace Parallax.Station;

internal record KontaktStatus(string State, string? Name, bool Automatic, bool Owned, bool Rendering,
    int Seconds, string[] Events);

// All process transitions, settings changes and exit callbacks share the same gate.
// A second Station process must also acquire the user-local file handle before acting.
internal sealed class KontaktWorker(string settingsDirectory, string defaultRoot,
    Func<string,string> inventory, string version = KontaktInstallation.Release)
{
    private record Settings(string Root, string[] Automatic);
    private readonly object gate = new();
    private readonly Queue<string> events = new();
    private readonly Stopwatch elapsed = new();
    private readonly string settingsFile = Path.Combine(settingsDirectory,"kontakt.json");
    private Settings settings = new(defaultRoot, []);
    private FileStream? ownership;
    private Process? owned;
    private Task completion = Task.CompletedTask;
    private string state = "checking";
    private string? name, failure, signal;
    private bool restart, closing, rendering, stopping, connected;
    private bool Automatic => settings.Automatic.Contains(settings.Root, StringComparer.OrdinalIgnoreCase);

    private void Change(string next)
    {
        if (next == state) return;
        state = next;
        if (events.Count == 8) events.Dequeue();
        events.Enqueue($"{DateTime.UtcNow:HH:mm:ss}  {state}");
    }

    internal KontaktStatus Status()
    {
        lock (gate)
        {
            if (state == "connecting" && elapsed.Elapsed.TotalSeconds >= 12) Change("waiting");
            int seconds = state is "connecting" or "waiting" ? (int)elapsed.Elapsed.TotalSeconds : 0;
            return new(state, name, Automatic, owned != null, rendering, seconds, events.ToArray());
        }
    }

    private void Save(Settings next)
    {
        string temp = settingsFile + "." + Guid.NewGuid().ToString("N");
        try
        {
            File.WriteAllText(temp, JsonSerializer.Serialize(next));
            File.Move(temp, settingsFile, true);
            settings = next;
        }
        finally { File.Delete(temp); }
    }

    private bool Acquire(string action)
    {
        Directory.CreateDirectory(settingsDirectory);
        try { ownership = new FileStream(Path.Combine(settingsDirectory,"kontakt.owner"),FileMode.OpenOrCreate,FileAccess.ReadWrite,FileShare.None); }
        catch (IOException error) when ((error.HResult & 0xffff) == 32) { Change("outside"); return false; }
        Settings saved = File.Exists(settingsFile) ? JsonSerializer.Deserialize<Settings>(File.ReadAllText(settingsFile))
            ?? throw new InvalidDataException() : new(defaultRoot, []);
        if (saved.Automatic == null || !Path.IsPathFullyQualified(saved.Root)) throw new InvalidDataException();
        // Another instance may have switched installations while this window or
        // a native confirmation was open. Require a fresh check before acting.
        if (!string.Equals(saved.Root,settings.Root,StringComparison.OrdinalIgnoreCase))
        {
            if (action is not ("startup" or "check" or "locate"))
            {
                Change("changed");
                return false;
            }
            events.Clear();
        }
        settings = saved;
        return true;
    }

    private void Release()
    {
        ownership?.Dispose();
        ownership = null;
    }

    // Only the confirmed native installation picker can supply a path.
    internal Task<KontaktStatus> Act(string action, string? selection = null, Func<bool>? confirmLegacy = null) => Task.Run(() =>
    {
        lock (gate)
        {
            try
            {
                if (closing) return Status();
                if (owned != null)
                {
                    if (action is "enable" or "disable") SetAutomatic(action == "enable");
                    if (action is "stop" or "restart" or "interrupt" or "interruptRestart")
                        Stop(action is "restart" or "interruptRestart", action is "interrupt" or "interruptRestart");
                    return Status();
                }
                if (action is "stop" or "restart" or "interrupt" or "interruptRestart") return Status();
                if (!Acquire(action)) return Status();
                if (action == "locate" && selection != null)
                {
                    var root = Path.TrimEndingDirectorySeparator(Path.GetFullPath(selection));
                    if (KontaktInstallation.Inspect(root,version) is not ("stopped" or "update" or "configuration"))
                        throw new InvalidDataException();
                    Save(settings with { Root = root });
                    events.Clear();
                }
                var installed = KontaktInstallation.Inspect(settings.Root, version);
                if (installed is "stopped" or "update")
                {
                    string active = inventory(settings.Root);
                    if (active != "clear") installed = active;
                }
                if (action == "update" && (installed is "update" or "stopped"))
                {
                    installed = KontaktInstallation.Update(settings.Root, confirmLegacy);
                    if (installed == "stopped") installed = "updated";
                }
                Change(installed);
                if (action == "disable" || (action == "enable" && installed == "stopped")) SetAutomatic(action == "enable");
                if (installed == "stopped" && (action == "start" || (action == "startup" && Automatic))) Start();
                return Status();
            }
            catch
            {
                if (owned != null) throw new InvalidOperationException("Could not change the worker. Check local permissions.");
                Change("uncertain");
                return Status();
            }
            finally { if (owned == null) Release(); }
        }
    });

    private void SetAutomatic(bool enable)
    {
        var roots = settings.Automatic.ToHashSet(StringComparer.OrdinalIgnoreCase);
        if (enable) roots.Add(settings.Root); else roots.Remove(settings.Root);
        Save(settings with { Automatic = roots.ToArray() });
    }

    private void Start()
    {
        // A fresh, unguessable signal is private to this launch. Never touch stop.request.
        signal = Path.Combine(settings.Root, "station-" + Guid.NewGuid().ToString("N") + ".stop");
        var start = KontaktInstallation.Invocation(settings.Root, "-u","-m","unravel_worker.remote_instrument",
            "--host","host.json","--connection","connection.json","--stop-file",Path.GetFileName(signal));
        try { owned = Process.Start(start) ?? throw new IOException(); }
        catch { Change("failed"); return; }
        stopping = restart = connected = rendering = false;
        name = failure = null;
        elapsed.Restart();
        Change("connecting");
        completion = Observe(owned);
    }

    private void Stop(bool again, bool interrupt)
    {
        if (owned == null || owned.HasExited || stopping) return;
        // Drain is checked before leasing, including a lease in flight at click time.
        using (File.Open(signal + (interrupt ? "" : ".drain"),FileMode.CreateNew,FileAccess.Write,FileShare.Read)) { }
        restart = again;
        stopping = true;
        Change(interrupt ? "stopping" : again ? "restarting" : "draining");
    }

    internal async Task CloseAsync(bool interrupt = false)
    {
        Task exit = await Task.Factory.StartNew(() =>
        {
            lock (gate)
            {
                Stop(false, interrupt);
                closing = true;
                restart = false;
                return completion;
            }
        }, CancellationToken.None, TaskCreationOptions.DenyChildAttach, TaskScheduler.Default);
        await exit;
    }

    private async Task Observe(Process process)
    {
        // Never run synchronous stream callbacks under Start's lock.
        await Task.Yield();
        var output = Read(process.StandardOutput, false);
        var errors = Read(process.StandardError, true);
        await process.WaitForExitAsync();
        await Task.WhenAll(output, errors);
        lock (gate)
        {
            bool clean = stopping && process.ExitCode == 0 && failure == null;
            bool again = restart && clean && !closing;
            process.Dispose();
            owned = null;
            name = null;
            elapsed.Reset();
            connected = rendering = stopping = restart = false;
            Change(failure ?? (clean ? "stopped" : "failed"));
            try
            {
                foreach (string file in new[] { signal!, signal + ".drain" })
                    if (File.Exists(file) && !File.GetAttributes(file).HasFlag(FileAttributes.ReparsePoint)) File.Delete(file);
                if (again)
                {
                    var check = KontaktInstallation.Inspect(settings.Root,version);
                    if (check == "stopped")
                    {
                        var active = inventory(settings.Root);
                        if (active == "clear") Start(); else Change(active);
                    }
                    else Change(check);
                }
            }
            catch { Change("uncertain"); }
            finally { if (owned == null) Release(); }
        }
    }

    private async Task Read(StreamReader stream, bool error)
    {
        // Keep draining even malformed, arbitrarily long lines, without buffering raw logs.
        var buffer = new char[1024];
        var line = new char[512];
        int used = 0;
        try
        {
            int count;
            while ((count = await stream.ReadAsync(buffer)) != 0)
            {
                for (int i = 0; i < count; i++)
                {
                    if (buffer[i] == '\n')
                    {
                        if (used <= line.Length) Receive(new string(line,0,used).TrimEnd('\r'),error);
                        used = 0;
                    }
                    else if (used < line.Length) line[used++] = buffer[i];
                    else used = line.Length + 1;
                }
            }
            if (error && used > 0 && used <= line.Length) Receive(new string(line,0,used).TrimEnd('\r'),true);
        }
        catch (IOException) { lock (gate) failure ??= "failed"; }
    }

    private void Receive(string line, bool error)
    {
        lock (gate)
        {
            if (error)
            {
                failure ??= line switch
                {
                    "Worker authentication or endpoint is unavailable." or
                    "Worker authorization was revoked or the endpoint became unavailable." or
                    "The token belongs to a different instrument worker." => "authorization",
                    "Worker replay journal requires operator recovery." or
                    "Worker replay journal is invalid; execution is disabled." or
                    "Worker replay journal is full." or
                    "Previously observed job will not execute again." => "journal",
                    "Legacy worker lock found. Check for a running worker before recovery." => "legacy",
                    "Cannot lock this worker. Check whether it is already running." => "conflict",
                    "Cannot open the private worker lock. Check folder permissions." => "unsafe",
                    "Instrument worker stopped; check enrollment, connection and private host configuration." or
                    "Worker connection file is too large." => "configuration",
                    _ => null
                };
                return;
            }
            try
            {
                using var doc = JsonDocument.Parse(line,new JsonDocumentOptions { MaxDepth = 3 });
                var data = doc.RootElement;
                if (data.ValueKind != JsonValueKind.Object || !data.TryGetProperty("state", out var field)
                    || field.ValueKind != JsonValueKind.String || data.EnumerateObject().Count() !=
                        (data.TryGetProperty("name", out var label) && field.GetString()=="connected" ? 2 : 1)) return;
                switch (field.GetString())
                {
                    case "connected":
                        connected = true;
                        if (label.ValueKind == JsonValueKind.String && label.GetString() is string value
                            && Regex.IsMatch(value, @"\A[\p{L}\d][\p{L}\d .'-]{0,47}\z") && !Regex.IsMatch(value,@"[\w-]{24,}")) name = value;
                        if (!stopping && !rendering) Change("connected");
                        break;
                    case "waiting_for_server":
                        connected = false;
                        if (!stopping) { elapsed.Restart(); Change("waiting"); }
                        break;
                    case "rendering" when connected:
                        rendering = true;
                        if (!stopping) Change("rendering");
                        break;
                    case "completed" or "render_stopped" when rendering:
                        rendering = false;
                        if (!stopping) Change(connected ? "connected" : "waiting");
                        break;
                }
            }
            catch (JsonException) { }
        }
    }
}
