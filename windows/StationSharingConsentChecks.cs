namespace Parallax.Station;

// Pure consent state checks. No registration, desktop capture or input.
internal static class StationSharingConsentChecks
{
    internal static void Run()
    {
        static void Require(bool valid)
        {
            if (!valid) throw new InvalidOperationException("Unexpected Station sharing consent state.");
        }
        static void Reject(Action action)
        {
            try { action(); }
            catch (InvalidOperationException) { return; }
            throw new InvalidOperationException("Station allowed an invalid terminal sharing action.");
        }
        var access = new StationSharingConsent();
        var first = new StationSharingConsent.Request("a", "phone", false);
        var second = new StationSharingConsent.Request("b", "tablet", true);
        Require(access.Observe(first) && !access.Trusted);
        var generation = access.Generation;
        Require(access.Observe(first with {}) && access.Generation == generation);
        Require(ReferenceEquals(access.Active, first));
        foreach (var changed in new[]{ first with { Viewer="other" }, first with { Control=true } })
        {
            bool rejected = false;
            try { access.Observe(changed); } catch (InvalidOperationException) { rejected=true; }
            Require(rejected && ReferenceEquals(access.Active,first));
        }
        Require(access.Observe(second) && access.Generation != generation);
        Require(!access.Approve(first, true, true) && !access.Approved);
        Require(!access.Approve(second, false, true));
        Require(access.Approve(second, true, true) && access.Count == 0);
        access.End();
        Require(!access.AcceptAnswer(second) && !access.Observe(second) && access.Count == 0);

        var view = first with { Id="c" };
        Require(access.Observe(view) && access.Approve(view, true, true));
        Require(access.AcceptAnswer(view) && access.Count == 1);
        Require(!access.RejectAnswer(view) && access.Answered);
        access.End();
        var cancelled = second with { Id="cancelled" };
        Require(access.Observe(cancelled) && access.Approve(cancelled, true, true));
        Require(access.RejectAnswer(cancelled) && access.Active == null && access.Count == 1);
        Require(!access.AcceptAnswer(cancelled) && !access.Observe(cancelled));
        var reconnect = view with { Id="d" };
        Require(access.Observe(reconnect) && access.Trusted && access.Approve(reconnect, false, false));
        Require(!access.RejectAnswer(cancelled) && access.Trusted && access.Approved);
        var control = view with { Id="e", Control=true };
        Require(access.Observe(control) && !access.Trusted && !access.Approve(control, false, false));
        Require(access.Approve(control, true, false) && access.AcceptAnswer(control));
        Require(access.Observe(control with { Id="f" }) && !access.Trusted);
        Require(access.Observe(second with { Id="g" }) && !access.Trusted);
        var browser = view with { Id="h", Viewer=null };
        Require(access.Observe(browser) && !access.Trusted && access.Approve(browser, true, true));
        Require(access.AcceptAnswer(browser) && access.Count == 1);
        var pending = second with { Id="i" };
        Require(access.Observe(pending) && access.Approve(pending, true, true));
        access.End(revoke:true);
        Require(!access.AcceptAnswer(pending) && access.Count == 0 && !access.Approved && !access.Answered);
        Require(access.Observe(view with { Id="j" }) && !access.Trusted);

        var desktop = first with { Id="desktop", Control=true };
        var terminal = first with { Id="terminal", Terminal=true };
        Require(access.Observe(desktop) && access.Approve(desktop,true,true) && access.AcceptAnswer(desktop));
        Reject(() => access.ConsumeTerminalInput(desktop,1,"x"));
        Reject(() => access.Observe(terminal with { Viewer=null }));
        Reject(() => access.Observe(terminal with { Control=true }));
        Require(access.Observe(terminal) && !access.Trusted && !access.Approve(terminal,false,false));
        Reject(() => access.Observe(terminal with { Terminal=false }));
        Reject(() => access.ConsumeTerminalInput(terminal,1,"x"));
        Require(access.Approve(terminal,true,true));
        Reject(() => access.ConsumeTerminalInput(terminal,1,"x"));
        Require(access.AcceptAnswer(terminal));
        Reject(() => access.ConsumeTerminalInput(terminal with {},1,"x"));
        Reject(() => access.ConsumeTerminalInput(terminal,0,"x"));
        Reject(() => access.ConsumeTerminalInput(terminal,1,""));
        Reject(() => access.ConsumeTerminalInput(terminal,1,new string('x',4097)));
        access.ConsumeTerminalInput(terminal,1,new string('x',4096));
        Reject(() => access.ConsumeTerminalInput(terminal,1,"x"));
        Reject(() => access.ConsumeTerminalInput(terminal,long.MaxValue,"x"));
        Reject(() => access.ConsumeTerminalInput(terminal,3,"x"));
        access.ConsumeTerminalInput(terminal,2,"x");
        Reject(() => access.ConsumeTerminalInput(terminal,2,"x"));
        Require(access.Observe(first with { Id="view" }) && !access.Trusted);
        Require(access.Observe(desktop with { Id="control" }) && !access.Trusted);
        var next = terminal with { Id="next" };
        Require(access.Observe(next) && access.Trusted && access.Approve(next,false,false) && access.AcceptAnswer(next));
        Reject(() => access.ConsumeTerminalInput(terminal,4,"x"));
        access.ConsumeTerminalInput(next,1,"x");
        access.End(revoke:true);
        Reject(() => access.ConsumeTerminalInput(next,2,"x"));
        Require(access.Observe(terminal with { Id="new" }) && !access.Trusted);
    }
}
