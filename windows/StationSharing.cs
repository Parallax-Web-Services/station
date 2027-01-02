using System.Runtime.InteropServices;
using System.Net.Http;
using System.Text.Json;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Threading;
using Microsoft.Win32;
using Parallax.Station.DesktopViewHost;

namespace Parallax.Station;

public sealed partial class StationWebHost
{
    private sealed class Share
    {
        internal readonly string Workspace, Computer, Page;
        internal readonly string? Revision;
        internal readonly DesktopMonitor? Monitor;
        internal readonly DesktopControl? Input;
        internal readonly StationRuntime.TerminalBinding? Terminal;

        internal Share(string workspace, string computer, string page, StationRuntime.TerminalBinding? terminal)
        {
            Workspace = workspace;
            Computer = computer;
            Page = page;
            Terminal = terminal;
            Consent = new StationSharingConsent(terminal==null ? StationDesktopTrust.For(workspace,computer) : null);
            if (terminal != null)
            {
                Stop.Content = $"{Label} available · Stop sharing";
                Indicator.Title = "Station terminal sharing";
                return;
            }
            var inventory = DesktopCapture.Inventory(computer);
            Revision = inventory.Revision;
            Monitor = inventory.Monitors.Single(m=>m.Primary);
            Input = new DesktopControl(computer);
        }

        internal string Label => Terminal == null ? "Station" :
            $"{Terminal.Session.DisplayName} (PID {Terminal.Session.ProcessId})";
        internal readonly StationSharingConsent Consent;
        internal string? ViewerName;
        internal Window? Prompt;
        internal string? Lease;
        internal bool ViewOnly;
        internal long LastSeen = Environment.TickCount64;
        internal readonly DispatcherTimer Watch = new() { Interval = TimeSpan.FromSeconds(1) };
        internal readonly Button Stop = new() { Padding = new Thickness(14,7,14,7), Content = "Station available · Stop sharing" };
        internal readonly Window Indicator = new() { Title="Station sharing", Topmost=true, ResizeMode=ResizeMode.NoResize,
            SizeToContent=SizeToContent.WidthAndHeight, ShowActivated=false, WindowStartupLocation=WindowStartupLocation.Manual,
            Top=8, Left=8, WindowStyle=WindowStyle.ToolWindow };
        internal ControlRequest Scope => new(Computer, Monitor!.Id, Revision!, Lease);

        internal void ReleaseInput()
        {
            if (Input != null) Input.Allowed = false;
            Lease = null;
        }

        internal void Release()
        {
            ReleaseInput();
            ViewOnly = false;
            Prompt?.Close();
            Prompt = null;
            Stop.Content = $"{Label} available · Stop sharing";
        }
    }
    private Share? sharing;
    private string? enablingPage;
    private Task departure = Task.CompletedTask;
    private bool waitingToClose;
    [DllImport("user32.dll")] private static extern IntPtr OpenInputDesktop(uint flags, bool inherit, uint access);
    [DllImport("user32.dll")] private static extern bool CloseDesktop(IntPtr desktop);
    private static bool Unlocked()
    {
        var input = OpenInputDesktop(0,false,0x0100);
        if (input == IntPtr.Zero) return false;
        CloseDesktop(input);
        return true;
    }
    private void SessionChanged(object sender, SessionSwitchEventArgs args) =>
        Dispatcher.BeginInvoke(new Action(StopSharing));

    private async Task EndRequest(Share current, bool revoke=false)
    {
        var session = current.Consent.Active?.Id;
        try { current.Consent.End(revoke); }
        finally { current.Release(); }
        if (session == null || current.Workspace != Runtime.ContextKey) return;
        try { await Runtime.ComputerSignal("/"+current.Computer+"/stop", new { page=current.Page, session }); }
        catch (ServiceRequestException error) when (error.StatusCode == 409) { /* Already ended by the viewer. */ }
    }

    private async Task MarkAway(Share current)
    {
        if (current.Workspace != Runtime.ContextKey) return;
        try { await Runtime.ComputerSignal("/"+current.Computer+"/away", new { page=current.Page }); }
        catch { /* Local sharing has stopped. Presence also expires without a heartbeat. */ }
    }

    private async void SharingWindowClosing(object? sender, System.ComponentModel.CancelEventArgs args)
    {
        if (sender is not Window owner || disposed) return;
        if (waitingToClose) { args.Cancel=true; return; }
        StopSharing();
        // Closing Station disposes the HTTP client. Give the offline message
        // a short chance to arrive without delaying local stop or blocking WPF.
        if (args.Cancel || departure.IsCompleted || Dispatcher.HasShutdownStarted) return;
        args.Cancel=true;
        waitingToClose=true;
        await Task.WhenAny(departure, Task.Delay(1200));
        waitingToClose=false;
        if (!disposed && !Dispatcher.HasShutdownStarted && owner.IsLoaded) owner.Close();
    }

    private void StopSharing() => StopSharing("");

    private void StopSharing(string reason)
    {
        if (enablingPage == null && sharing == null) return;
        enablingPage = null;
        SystemEvents.SessionSwitch -= SessionChanged;
        if (sharing is not Share current) return;
        sharing = null;
        current.Watch.Stop();
        // Closing, locking and stopping all release the live session. Only
        // explicit revocation erases a saved desktop permission.
        current.Consent.End(revoke:current.Terminal!=null);
        current.Release();
        current.Input?.Dispose();
        if (current.Indicator.IsVisible) current.Indicator.Close();
        departure = MarkAway(current);
        Send(new { type="desktop.stopped", workspace=current.Workspace, page=current.Page, reason });
    }

    private void CheckShare(Share current)
    {
        if (sharing != current || disposed || current.Workspace != Runtime.ContextKey ||
            Environment.TickCount64-current.LastSeen > 16000 || !Unlocked() || !Runtime.SharedSignInAvailable ||
            (current.Terminal is { } terminal
                ? !Runtime.IsCurrentTerminal(terminal)
                : DesktopCapture.Inventory(current.Computer).Revision != current.Revision))
            throw new InvalidOperationException(current.Terminal != null
                ? "Terminal sharing stopped. Check the selected shell and connection before sharing again."
                : "Sharing stopped. Check the display and enable sharing again.");
    }

    private async Task<object> EnableHost(JsonElement p)
    {
        var owner = Window.GetWindow(this);
        if (isolated || waitingToClose || enablingPage != null || sharing != null || Runtime.Workspace?.Origin!="https://slipstream.codes" ||
            !Runtime.SharedSignInAvailable || !Unlocked() || owner?.IsActive != true)
            throw new InvalidOperationException("Sign in to Station on this PC and enable sharing from its active window.");
        var page = p.GetProperty("page").GetGuid().ToString();
        var workspace = Runtime.ContextKey;
        var terminal = p.TryGetProperty("terminalId",out var selected)
            ? Runtime.BindTerminal(selected.GetString() ?? "") : null;
        bool Cancelled() => enablingPage != page || disposed || workspace != Runtime.ContextKey || !Unlocked() ||
            (terminal != null && (!Runtime.SharedSignInAvailable || !Runtime.IsCurrentTerminal(terminal)));
        owner.Closing -= SharingWindowClosing;
        owner.Closing += SharingWindowClosing;
        enablingPage = page;
        SystemEvents.SessionSwitch += SessionChanged;
        try
        {
            // Let the WebView callback return before showing a native dialog.
            await System.Windows.Threading.Dispatcher.Yield();
            if (Cancelled() || !owner.IsActive || MessageBox.Show(owner,
                terminal == null
                    ? "Share your primary screen on your Parallax account? Trusted devices can reconnect with their saved permissions. Other requests need your approval. Lock Windows or close the Remote desktop tab to stop sharing."
                    : $"Make {terminal.Session.DisplayName} (PID {terminal.Session.ProcessId}) available to Shuttle? An approved device can see this terminal's output and run any command as you, even after the current program exits. Only this terminal is shared. Closing or restarting the terminal, stopping sharing or locking Windows clears trust.",
                "Enable Station sharing", MessageBoxButton.YesNo, MessageBoxImage.Question, MessageBoxResult.No)!=MessageBoxResult.Yes || Cancelled())
                return new { enabled=false };
            // Lookup alone must not publish presence until the host can receive requests.
            var data = await Runtime.ComputerSignal("/status", new { page, hosting=false });
            if (Cancelled()) return new { enabled=false };
            var local = data.GetProperty("computers").EnumerateArray().FirstOrDefault(c => c.GetProperty("local").GetBoolean());
            if (local.ValueKind == JsonValueKind.Undefined)
                local = await Runtime.ComputerSignal("",new { name=Environment.MachineName });
            if (Cancelled()) return new { enabled=false };
            string computer = local.GetProperty("id").GetGuid().ToString();
            var current = sharing = new Share(workspace,computer,page,terminal);
            current.Stop.Click += (_,_) => { if (sharing==current) StopSharing(); };
            current.Indicator.Closed += (_,_) => { if (sharing==current) StopSharing(); };
            current.Indicator.Content = current.Stop;
            current.Indicator.Show();
            current.Watch.Tick += (_,_) => {
                try { CheckShare(current); current.Consent.CheckSavedAccess(); }
                catch { if(sharing==current) StopSharing(current.Terminal == null
                    ? "Sharing stopped. Check your display and connection before enabling sharing again."
                    : "Terminal sharing stopped. Check the selected shell and connection before sharing again."); }
            };
            current.Watch.Start();
            return new { enabled=true, page, computer };
        }
        catch { if (sharing?.Page==page) StopSharing(); throw; }
        finally
        {
            if (enablingPage==page)
            {
                enablingPage=null;
                if (sharing==null) SystemEvents.SessionSwitch -= SessionChanged;
            }
        }
    }

    // A non-modal local prompt keeps the Stop button and heartbeat responsive.
    // A replaced or revoked request closes this prompt immediately.
    private enum Decision { Decline, Once, Remember }

    private Task<Decision> ConfirmRequest(Share current, StationSharingConsent.Request request, bool remember)
    {
        var owner=Window.GetWindow(this);
        if (owner==null || (request.Terminal && !owner.IsActive) || current.Prompt!=null)
            return Task.FromResult(Decision.Decline);
        var action = request.Terminal ? $"read {current.Label} and run any command as you in that terminal, even after the current program exits"
            : request.Control ? "see your primary screen and use your keyboard and mouse" : "see your primary screen";
        bool canSave = !request.Terminal && request.Viewer!=null;
        var duration = canSave
            ? "Trust lets this signed-in device reconnect with this access whenever you enable sharing, until you revoke trust in Remote desktop."
            : remember ? "This device can reconnect with the same access until you revoke trust, stop forwarding or lock Windows." : "Allow this session only.";
        var prompt = current.Prompt = new Window { Owner=owner, ShowActivated=owner.IsActive,
            Title=request.Terminal ? "Station terminal sharing" : "Station screen sharing", Width=460,
            SizeToContent=SizeToContent.Height, ResizeMode=ResizeMode.NoResize, WindowStartupLocation=WindowStartupLocation.CenterOwner };
        var panel = new StackPanel { Margin=new Thickness(20) };
        panel.Children.Add(new TextBlock { Text=$"Allow this device to {action}?", FontSize=17, TextWrapping=TextWrapping.Wrap });
        panel.Children.Add(new TextBlock { Text=current.ViewerName, FontWeight=FontWeights.SemiBold, Margin=new Thickness(0,12,0,0), TextWrapping=TextWrapping.Wrap });
        panel.Children.Add(new TextBlock { Text=duration+" Only approve a request you initiated.", Margin=new Thickness(0,12,0,16), TextWrapping=TextWrapping.Wrap });
        var buttons=new StackPanel { Orientation=Orientation.Horizontal, HorizontalAlignment=HorizontalAlignment.Right };
        var allow=new Button { Content=remember ? "Allow and trust" : "Allow once", Padding=new Thickness(14,6,14,6) };
        var decline=new Button { Content="Decline", Padding=allow.Padding, Margin=new Thickness(10,0,0,0), IsDefault=true };
        var result = Decision.Decline;
        buttons.Children.Add(allow);
        if (canSave)
        {
            var trust=new Button { Content=request.Control ? "Trust for control" : "Trust for viewing",
                Padding=allow.Padding, Margin=decline.Margin };
            trust.Click += (_,_) => { result=Decision.Remember; prompt.Close(); };
            buttons.Children.Add(trust);
        }
        buttons.Children.Add(decline);
        panel.Children.Add(buttons);
        prompt.Content=panel;
        var decision = new TaskCompletionSource<Decision>(TaskCreationOptions.RunContinuationsAsynchronously);
        allow.Click += (_,_) => { result=remember ? Decision.Remember : Decision.Once; prompt.Close(); };
        decline.Click += (_,_) => prompt.Close();
        prompt.PreviewKeyDown += (_,e) => { if (e.Key==System.Windows.Input.Key.Escape) prompt.Close(); };
        prompt.Closed += (_,_) => {
            if (current.Prompt==prompt) current.Prompt=null;
            decision.TrySetResult(result);
        };
        prompt.Show();
        if (prompt.ShowActivated) decline.Focus();
        return decision.Task;
    }

    internal static bool TransientHeartbeat(Exception error) => error is
        ServiceNetworkException { HttpRequestError: HttpRequestError.ConnectionError or
            HttpRequestError.NameResolutionError or HttpRequestError.ResponseEnded } or
        ServiceRequestException { StatusCode: 502 or 503 or 504 };

    private async Task<object> PollHost(Share current)
    {
        var access=current.Consent;
        var generation=access.Generation;
        JsonElement data;
        try
        {
            object presence = current.Terminal != null
                ? new { page=current.Page, hosting=true, terminal=true }
                : new { page=current.Page, hosting=true };
            try { data=await Runtime.ComputerSignal("/status",presence); }
            catch (Exception error) when (current.Terminal==null && TransientHeartbeat(error))
            {
                // Recheck this page's presence once, within the existing
                // watchdog. No retry for session actions, input or approvals.
                await Task.Delay(250);
                if (generation!=access.Generation) return new { stale=true };
                CheckShare(current);
                access.CheckSavedAccess();
                data=await Runtime.ComputerSignal("/status",presence);
            }
        }
        catch (Exception error) when (generation!=access.Generation && TransientHeartbeat(error))
        { return new { stale=true }; }
        CheckShare(current);
        access.CheckSavedAccess();
        current.LastSeen=Environment.TickCount64;
        bool terminal = current.Terminal != null;
        var local = data.GetProperty("computers").EnumerateArray().FirstOrDefault(c=>
            c.GetProperty("local").GetBoolean() && c.GetProperty("id").GetString()==current.Computer);
        if (local.ValueKind == JsonValueKind.Undefined) throw new InvalidOperationException("This computer has been removed.");
        if ((local.TryGetProperty("terminal",out var advertised) && advertised.ValueKind == JsonValueKind.True) != terminal ||
            (terminal && (!local.TryGetProperty("control",out var control) || control.ValueKind != JsonValueKind.False)))
            throw new InvalidOperationException("Station could not confirm the requested sharing mode.");
        if (generation!=access.Generation) return new { stale=true };
        var signal=data.GetProperty("signal");
        if (signal.ValueKind==JsonValueKind.Null)
        {
            if (access.Active!=null) { access.End(); current.Release(); }
            return new { signal=(object?)null, count=access.Count };
        }
        if (signal.GetProperty("role").GetString()!="host" || signal.GetProperty("computer").GetString()!=current.Computer)
            throw new InvalidOperationException("Unexpected screen request.");
        var viewer=signal.GetProperty("viewerId").GetString();
        if (viewer!=null && (viewer.Length!=64 || !viewer.All(char.IsAsciiHexDigit)))
            throw new InvalidOperationException("Invalid requesting device.");
        string mode=signal.GetProperty("mode").GetString()!;
        if (terminal ? mode != "terminal" || viewer == null : mode is not ("view" or "control"))
            throw new InvalidOperationException("Unexpected access level.");
        string session=signal.GetProperty("id").GetGuid().ToString();
        var before=access.Active;
        if (!access.Observe(new(session,viewer,mode=="control",terminal))) return new { stale=true };
        if (!ReferenceEquals(before,access.Active))
        {
            current.Release();
            current.ViewerName=signal.GetProperty("viewerName").GetString();
            current.Stop.Content="Request waiting in Station · Stop sharing";
        }
        bool accepted=signal.GetProperty("accepted").GetBoolean();
        if (accepted && !access.Approved) throw new InvalidOperationException("This window did not approve sharing.");
        // The shell needs only the ability to offer trust, never a device identifier.
        return new { signal=new { id=session, mode, accepted, canTrust=viewer!=null,
            viewerName=signal.GetProperty("viewerName"), sdp=signal.GetProperty("sdp") },
            review=!terminal && !access.Trusted, trusted=access.Trusted, count=access.Count };
    }

    private async Task<object> HostAction(string method, JsonElement p)
    {
        if (method is "desktop.host.saved" or "desktop.host.forget")
        {
            // This action can only inspect the count or remove access. A grant
            // requires local confirmation and a server-accepted answer.
            if (isolated || Runtime.Workspace?.Origin!="https://slipstream.codes")
                return new { count=0 };
            var saved=StationDesktopTrust.For(Runtime.ContextKey,"");
            if (method=="desktop.host.forget")
            {
                if (sharing is { Terminal:null } active && active.Workspace==Runtime.ContextKey)
                {
                    // A second Remote desktop tab may own this host. Tear down
                    // its peer too, even if Windows cannot clear the vault.
                    try { saved.Forget(); }
                    finally { StopSharing(); }
                }
                else saved.Forget();
                return new { count=0 };
            }
            try { return new { count=saved.Count() }; }
            catch (Exception e) when (e is JsonException or InvalidOperationException)
            { return new { count=-1 }; }
        }
        if (method=="desktop.host.enable") return await EnableHost(p);
        if (!isolated && method=="desktop.host.disable" && enablingPage!=null && p.GetProperty("page").GetString()==enablingPage)
        {
            StopSharing();
            return new { stopped=true };
        }
        if (isolated || sharing is not Share current || p.GetProperty("page").GetString()!=current.Page)
            throw new InvalidOperationException("Enable sharing on this PC first.");
        var access=current.Consent;
        var request=access.Active;
        if (method is not ("desktop.host.disable" or "desktop.host.status" or "desktop.host.revoke") &&
            (request==null || request.Id!=p.GetProperty("session").GetGuid().ToString()))
        {
            if (method=="desktop.host.answer") return new { accepted=false, ended=true };
            throw new InvalidOperationException("The request ended.");
        }
        try
        {
            if (method=="desktop.host.disable") { StopSharing(); return new { stopped=true }; }
            CheckShare(current);
            if (method=="desktop.host.revoke")
            {
                await EndRequest(current,revoke:true);
                return new { revoked=true };
            }
            if (method=="desktop.host.status") return await PollHost(current);
            if (request==null) throw new InvalidOperationException("The request ended.");
            if (method=="desktop.host.stop") { await EndRequest(current); return new { stopped=true }; }
            if (method=="desktop.host.approve" && !access.Approved)
            {
                // Only the native dialog can opt in to persistent desktop trust.
                // A shell-supplied flag is limited to the current terminal.
                bool remember=request.Terminal && request.Viewer!=null && p.GetProperty("remember").GetBoolean();
                var decision=access.Trusted ? Decision.Decline : await ConfirmRequest(current,request,remember);
                if (current!=sharing || !ReferenceEquals(request,access.Active)) return new { approved=false };
                CheckShare(current);
                if (!access.Approve(request,decision!=Decision.Decline,decision==Decision.Remember))
                {
                    await EndRequest(current);
                    return new { approved=false };
                }
                current.Stop.Content=request.Terminal ? $"{current.Label} shared · Stop sharing"
                    : request.Control ? "Control allowed · Stop sharing" : "Screen visible · Stop sharing";
                return new { approved=true };
            }
            if (!access.Approved) throw new InvalidOperationException("Approve this request on the PC first.");
            if (method=="desktop.host.ice") return await Runtime.ComputerSignal("/ice",new { page=current.Page });
            if (method=="desktop.host.frame" && !request.Terminal && current.Monitor != null)
            {
                var frame = DesktopCapture.Frame(current.Monitor,1440);
                return new { frame.Width, frame.Height, frame.Jpeg };
            }
            if (method=="desktop.host.answer" && !access.Answered)
            {
                JsonElement result;
                try
                {
                    result = await Runtime.ComputerSignal("/"+current.Computer+"/answer",new {
                        page=current.Page, session=request.Id, mode=request.Mode, sdp=p.GetProperty("sdp").GetString() });
                }
                catch (ServiceRequestException error) when (error.StatusCode==409)
                {
                    // The viewer may leave while Station is gathering ICE candidates.
                    // Only release the pending request, even if a new one has arrived.
                    if (sharing==current && access.RejectAnswer(request)) current.Release();
                    return new { accepted=false, ended=true };
                }
                if (!ReferenceEquals(request,access.Active)) return new { accepted=false, ended=true };
                CheckShare(current);
                if (!result.GetProperty("accepted").GetBoolean() || !access.AcceptAnswer(request))
                    throw new InvalidOperationException("Sharing cancelled.");
                return new { accepted=true, count=access.Count };
            }
            if (current.Terminal is { } terminal && request.Terminal && access.Answered)
            {
                if (method=="desktop.host.terminalCheck") return new { terminalId=terminal.Id };
                if (method=="desktop.host.terminalInput")
                {
                    var packet = p.GetProperty("input");
                    var sequence = packet.GetProperty("sequence").GetInt64();
                    var data = packet.GetProperty("data").GetString();
                    access.ConsumeTerminalInput(request, sequence, data);
                    await terminal.Session.WriteSharedAsync(data!);
                    return new { accepted=true, sequence };
                }
            }
            if (request.Control && access.Answered && current.Input != null &&
                method is "desktop.host.renew" or "desktop.host.input" or "desktop.host.releaseInput")
            {
                // A refused input or expired lease ends control for this request only.
                // Ignore late renewals and queued inputs until a new request is approved.
                if (current.ViewOnly) return new { viewOnly=true };
                try
                {
                    if (method=="desktop.host.renew")
                    {
                        if (current.Lease!=null) current.Input.Renew(current.Scope);
                        else
                        {
                            current.Input.Allowed=true;
                            var lease=JsonSerializer.SerializeToElement(current.Input.Acquire(current.Scope));
                            current.Lease=lease.GetProperty("leaseId").GetString();
                        }
                        return new { acquired=true };
                    }
                    if (method=="desktop.host.input" && current.Lease!=null)
                    {
                        var packet = p.GetProperty("input");
                        return current.Input.Input(current.Scope with {
                            Sequence=packet.GetProperty("sequence").GetInt64(), Type=packet.GetProperty("type").GetString(),
                            Button=packet.TryGetProperty("button",out var button)?button.GetString():null,
                            U=packet.TryGetProperty("u",out var u)?u.GetDouble():null,
                            V=packet.TryGetProperty("v",out var v)?v.GetDouble():null,
                            Key=packet.TryGetProperty("key",out var key)?key.GetInt32():null
                        });
                    }
                }
                catch (ControlFailure) { /* Release held input below. Never retry a rejected event. */ }
                current.ReleaseInput();
                current.ViewOnly=true;
                current.Stop.Content="View only · Stop sharing";
                return new { viewOnly=true };
            }
            throw new InvalidOperationException("The requested action is not approved.");
        }
        catch (Exception error)
        {
            if (sharing==current && (method=="desktop.host.status" || ReferenceEquals(request,access.Active)))
                StopSharing(method=="desktop.host.status" && error is ServiceRequestException { StatusCode:409 }
                    ? "Sharing expired or another Station window is sharing this PC. Check the other window before trying again."
                    : "Sharing stopped. Check your connection and enable sharing again.");
            throw;
        }
    }
}
