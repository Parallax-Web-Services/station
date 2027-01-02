using System.Text.Json;

namespace Parallax.Station;

// The Windows vault scopes this entry to this PC and Windows user. The workspace
// includes the origin, account and team. A new PC registration invalidates the
// old grants. Neither viewer labels nor credentials belong in this record.
internal sealed class StationDesktopTrust
{
    private sealed record Saved(string Computer, Dictionary<string,string> Grants);
    private readonly string computer;
    private readonly Func<string?> read;
    private readonly Action<string?> write;
    private string? snapshot;

    internal static StationDesktopTrust For(string workspace, string computer)
    {
        string key="Desktop/"+workspace;
        return new(computer, () => DeviceCredential.Load(key), value => {
            if (value == null) DeviceCredential.Delete(key);
            else DeviceCredential.Save(key,value);
        });
    }

    internal StationDesktopTrust(string computer, Func<string?> read, Action<string?> write)
    {
        this.computer=computer;
        this.read=read;
        this.write=write;
    }

    // Stay under the 2560-byte generic credential limit, including UTF-16 JSON.
    private const int Limit=15;
    private static bool Valid(string id, string mode) =>
        id is { Length:64 } && id.All(char.IsAsciiHexDigit) && mode is "view" or "control";

    private Saved? Read()
    {
        snapshot=read();
        if (snapshot==null) return null;
        var saved=JsonSerializer.Deserialize<Saved>(snapshot);
        if (saved?.Grants==null || !Guid.TryParseExact(saved.Computer,"D",out _) ||
            saved.Grants.Count>Limit || saved.Grants.Any(pair=>!Valid(pair.Key,pair.Value)))
            throw new InvalidOperationException("Saved desktop access is invalid. Revoke trust before sharing.");
        return saved;
    }

    internal int Count() => Read()?.Grants.Count ?? 0;

    internal Dictionary<string,string> Load()
    {
        var saved=Read();
        return saved!=null && saved.Computer==computer ? saved.Grants : new();
    }

    // A second window may have revoked trust while the first was waiting for
    // an answer. Never keep using or re-save its stale copy of those grants.
    internal void CheckCurrent()
    {
        if (snapshot!=read()) throw new InvalidOperationException("Desktop access changed. Enable sharing again.");
    }

    internal void Remember(Dictionary<string,string> existing, string viewer, string mode)
    {
        if (!Valid(viewer,mode)) throw new InvalidOperationException("Invalid desktop access.");
        var grants=new Dictionary<string,string>(existing) { [viewer]=mode };
        if (grants.Count>Limit)
            throw new InvalidOperationException("Revoke old desktop permissions before trusting another device.");
        var next=JsonSerializer.Serialize(new Saved(computer,grants));
        Change(() => {
            CheckCurrent();
            write(next);
            snapshot=next;
        });
    }

    internal void Forget() => Change(() => {
        write(null);
        snapshot=null;
    });

    // Separate Station windows and preview builds can share the same vault.
    // Serialize the check-and-write with deletes so revocation always wins.
    private static void Change(Action change)
    {
        using var gate=new Mutex(false,@"Local\Parallax.Station.DesktopTrust");
        try
        {
            if (!gate.WaitOne(1000)) throw new InvalidOperationException("Desktop access is busy. Try again.");
        }
        catch (AbandonedMutexException) { /* The previous writer closed. Check the current vault. */ }
        try { change(); }
        finally { gate.ReleaseMutex(); }
    }
}
