namespace Parallax.Station;

// The native host owns this state. A prompt and an answer each retain their
// exact request object across asynchronous work, including a pending revoke.
internal sealed class StationSharingConsent
{
    internal sealed record Request(string Id, string? Viewer, bool Control, bool Terminal=false)
    {
        internal string Mode => Terminal ? "terminal" : Control ? "control" : "view";
    }
    private readonly StationDesktopTrust? desktop;
    private readonly Dictionary<string,string> trusted;
    internal StationSharingConsent(StationDesktopTrust? desktop = null)
    {
        this.desktop = desktop;
        trusted = desktop?.Load() ?? new();
    }

    internal void CheckSavedAccess() => desktop?.CheckCurrent();
    private long lastInput;
    private string? ended;
    private bool remember;
    internal long Generation { get; private set; }
    internal Request? Active { get; private set; }
    internal bool Approved { get; private set; }
    internal bool Answered { get; private set; }
    internal int Count => trusted.Count;
    internal bool Trusted => Active?.Viewer is string viewer &&
        trusted.TryGetValue(viewer, out var mode) && (mode == Active.Mode || (mode == "control" && Active.Mode == "view"));

    internal bool Observe(Request request)
    {
        if (request.Terminal && (desktop != null || request.Viewer == null || request.Control))
            throw new InvalidOperationException("Terminal access requires a signed-in device and a terminal-only request.");
        if (request.Id == ended) return false;
        if (Active?.Id == request.Id)
        {
            if (Active != request) throw new InvalidOperationException("The requesting device or access level changed.");
            return true;
        }
        End();
        Active = request;
        return true;
    }

    internal bool Approve(Request request, bool confirmed, bool rememberDevice)
    {
        if (!ReferenceEquals(Active,request) || Approved || (!confirmed && !Trusted)) return false;
        CheckSavedAccess();
        Approved = true;
        remember = confirmed && rememberDevice && request.Viewer != null;
        return true;
    }

    internal bool AcceptAnswer(Request request)
    {
        if (!ReferenceEquals(Active,request) || !Approved || Answered) return false;
        CheckSavedAccess();
        if (remember && request.Viewer is string viewer)
        {
            desktop?.Remember(trusted,viewer,request.Mode);
            trusted[viewer] = request.Mode;
        }
        Answered = true;
        return true;
    }

    internal void ConsumeTerminalInput(Request request, long sequence, string? data)
    {
        if (!ReferenceEquals(request,Active) || !request.Terminal || !Approved || !Answered)
            throw new InvalidOperationException("This terminal connection is no longer approved.");
        if (sequence != lastInput+1 || sequence > 9_007_199_254_740_991 || data is not { Length: > 0 and <= 4096 })
            throw new InvalidOperationException("Terminal input is invalid or out of order.");
        // Consume before writing. An uncertain write must never be retried.
        lastInput = sequence;
    }

    internal bool RejectAnswer(Request request)
    {
        if (!ReferenceEquals(Active,request) || Answered) return false;
        End();
        return true;
    }

    internal void End(bool revoke=false)
    {
        if (revoke) trusted.Clear();
        if (Active != null) ended = Active.Id;
        Active = null;
        lastInput = 0;
        Approved = Answered = remember = false;
        Generation++;
        if (revoke) desktop?.Forget();
    }
}
