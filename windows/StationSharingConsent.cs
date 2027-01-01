namespace Parallax.Station;

// The native host owns this state. A prompt and an answer each retain their
// exact request object across asynchronous work, including a pending revoke.
internal sealed class StationSharingConsent
{
    internal sealed record Request(string Id, string? Viewer, bool Control);
    private readonly Dictionary<string,bool> trusted = new();
    private string? ended;
    private bool remember;
    internal long Generation { get; private set; }
    internal Request? Active { get; private set; }
    internal bool Approved { get; private set; }
    internal bool Answered { get; private set; }
    internal int Count => trusted.Count;
    internal bool Trusted => Active?.Viewer is string viewer &&
        trusted.TryGetValue(viewer, out bool control) && (!Active.Control || control);

    internal bool Observe(Request request)
    {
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
        Approved = true;
        remember = confirmed && rememberDevice && request.Viewer != null;
        return true;
    }

    internal bool AcceptAnswer(Request request)
    {
        if (!ReferenceEquals(Active,request) || !Approved || Answered) return false;
        Answered = true;
        if (remember && request.Viewer is string viewer) trusted[viewer] = request.Control;
        return true;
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
        Approved = Answered = remember = false;
        Generation++;
    }
}
