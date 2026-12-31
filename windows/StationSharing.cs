using System.Runtime.InteropServices;
using System.Text.Json;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Threading;
using Microsoft.Win32;
using Parallax.Station.DesktopViewHost;

namespace Parallax.Station;

public sealed partial class StationWebHost
{
    // Authority lives on the local host. Only the server can identify a requesting device.
    private sealed class Share(string workspace, string computer, string page, string revision, DesktopMonitor monitor)
    {
        internal readonly string Workspace = workspace, Computer = computer, Page = page, Revision = revision;
        internal readonly DesktopMonitor Monitor = monitor;
        internal readonly Dictionary<string, bool> Trust = new();
        internal string? Request, Viewer, Lease;
        internal bool Control, Approved, Answered;
        internal long LastSeen = Environment.TickCount64;
        internal readonly DesktopControl Input = new(computer);
        internal readonly DispatcherTimer Watch = new() { Interval = TimeSpan.FromSeconds(1) };
        internal readonly Button Stop = new() { Padding = new Thickness(14,7,14,7), Content = "Station available · Stop sharing" };
        internal readonly Window Indicator = new() { Title="Station sharing", Topmost=true, ResizeMode=ResizeMode.NoResize,
            SizeToContent=SizeToContent.WidthAndHeight, ShowActivated=false, WindowStartupLocation=WindowStartupLocation.Manual,
            Top=8, Left=8, WindowStyle=WindowStyle.ToolWindow };
        internal ControlRequest Scope => new(Computer, Monitor.Id, Revision, Lease);
        internal bool Trusted => Viewer != null && Trust.TryGetValue(Viewer, out bool control) && (!Control || control);
        internal void Reset()
        {
            Input.Allowed = false;
            Request = Viewer = Lease = null;
            Approved = Control = Answered = false;
            Stop.Content = "Station available · Stop sharing";
        }
    }
    private Share? sharing;
    private bool enabling;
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

    private async Task EndRequest(Share current)
    {
        var request = current.Request;
        current.Reset();
        if (request == null || current.Workspace != Runtime.ContextKey) return;
        try { await Runtime.ComputerSignal("/"+current.Computer+"/stop", new { page=current.Page, session=request }); }
        catch { /* Local capture and input are already off. The heartbeat will expire. */ }
    }
    private void StopSharing()
    {
        if (sharing is not Share current) return;
        sharing = null;
        current.Watch.Stop();
        SystemEvents.SessionSwitch -= SessionChanged;
        current.Trust.Clear();
        _ = EndRequest(current);
        current.Input.Dispose();
        if (current.Indicator.IsVisible) current.Indicator.Close();
        Send(new { type="desktop.stopped", workspace=current.Workspace });
    }

    private void CheckShare(Share current)
    {
        if (sharing != current || disposed || current.Workspace != Runtime.ContextKey ||
            Environment.TickCount64-current.LastSeen > 16000 || !Unlocked() ||
            DesktopCapture.Inventory(current.Computer).Revision != current.Revision)
            throw new InvalidOperationException("Sharing stopped. Check the display and enable sharing again.");
    }

    private async Task<object> EnableHost()
    {
        if (isolated || enabling || sharing != null || Runtime.Workspace?.Origin!="https://slipstream.codes" ||
            !Runtime.SharedSignInAvailable || !Unlocked() || Window.GetWindow(this)?.IsActive != true)
            throw new InvalidOperationException("Sign in to Station on this PC and enable sharing from its active window.");
        enabling = true;
        try
        {
            var workspace = Runtime.ContextKey;
            if (MessageBox.Show(Window.GetWindow(this),
                "Make this PC available on your Parallax account? Requests to see your primary display or control this PC require your approval. Closing the Remote desktop tab or locking Windows ends sharing and clears trust.",
                "Enable Station sharing", MessageBoxButton.YesNo, MessageBoxImage.Question, MessageBoxResult.No)!=MessageBoxResult.Yes)
                return new { enabled=false };
            var page = Guid.NewGuid().ToString();
            var data = await Runtime.ComputerSignal("/status", new { page });
            var local = data.GetProperty("computers").EnumerateArray().FirstOrDefault(c => c.GetProperty("local").GetBoolean());
            if (disposed || workspace != Runtime.ContextKey || !Unlocked()) throw new InvalidOperationException("Account changed.");
            if (local.ValueKind == JsonValueKind.Undefined)
                local = await Runtime.ComputerSignal("",new { name=Environment.MachineName });
            string computer = local.GetProperty("id").GetGuid().ToString();
            if (disposed || workspace != Runtime.ContextKey || !Unlocked()) throw new InvalidOperationException("Account changed.");
            var inventory = DesktopCapture.Inventory(computer);
            var current = sharing = new Share(workspace,computer,page,inventory.Revision,inventory.Monitors.Single(m=>m.Primary));
            current.Stop.Click += (_,_) => StopSharing();
            current.Indicator.Closed += (_,_) => { if(sharing==current) StopSharing(); };
            current.Indicator.Content = current.Stop;
            current.Indicator.Show();
            SystemEvents.SessionSwitch += SessionChanged;
            current.Watch.Tick += (_,_) => { try { CheckShare(current); } catch { if(sharing==current) StopSharing(); } };
            current.Watch.Start();
            return new { enabled=true, page, computer };
        }
        catch { StopSharing(); throw; }
        finally { enabling=false; }
    }

    private async Task<object> HostAction(string method, JsonElement p)
    {
        if (method=="desktop.host.enable") return await EnableHost();
        if (isolated || sharing is not Share current || p.GetProperty("page").GetString()!=current.Page)
            throw new InvalidOperationException("Enable sharing on this PC first.");
        try
        {
            if (method=="desktop.host.disable") { StopSharing(); return new { stopped=true }; }
            CheckShare(current);
            if (method=="desktop.host.revoke")
            {
                current.Trust.Clear();
                await EndRequest(current);
                return new { revoked=true };
            }
            if (method=="desktop.host.status")
            {
                var data = await Runtime.ComputerSignal("/status",new { page=current.Page });
                CheckShare(current);
                current.LastSeen = Environment.TickCount64;
                if (!data.GetProperty("computers").EnumerateArray().Any(c => c.GetProperty("local").GetBoolean() && c.GetProperty("id").GetString()==current.Computer))
                    throw new InvalidOperationException("This computer has been removed.");
                var signal = data.GetProperty("signal");
                if (signal.ValueKind == JsonValueKind.Null)
                {
                    current.Reset();
                    return new { signal=(object?)null, count=current.Trust.Count };
                }
                if (signal.GetProperty("role").GetString()!="host" || signal.GetProperty("computer").GetString()!=current.Computer)
                    throw new InvalidOperationException("Unexpected screen request.");
                var session = signal.GetProperty("id").GetGuid().ToString();
                if (current.Request != session)
                {
                    current.Reset();
                    current.Request = session;
                    current.Viewer = signal.GetProperty("viewerId").GetString();
                    current.Control = signal.GetProperty("mode").GetString() switch
                    { "control"=>true, "view"=>false, _=>throw new InvalidOperationException("Unexpected access level.") };
                }
                if (signal.GetProperty("accepted").GetBoolean() && !current.Approved)
                    throw new InvalidOperationException("This window did not approve sharing.");
                return new { signal, trusted=current.Trusted, count=current.Trust.Count };
            }
            string sessionId = p.GetProperty("session").GetGuid().ToString();
            if (current.Request != sessionId) throw new InvalidOperationException("The request ended.");
            if (method=="desktop.host.stop") { await EndRequest(current); return new { stopped=true }; }
            if (method=="desktop.host.approve" && !current.Approved)
            {
                var remember = current.Viewer?.Length == 64 && p.GetProperty("remember").GetBoolean();
                if (!current.Trusted)
                {
                    var level = current.Control ? "view your primary screen and use your keyboard and mouse" : "view your primary screen";
                    var permission = remember ? " and reconnect with the same permissions until you revoke trust, stop sharing or lock Windows" : " for this session only";
                    if (Window.GetWindow(this)?.IsActive != true ||
                        MessageBox.Show(Window.GetWindow(this), $"Allow the requesting device to {level}{permission}? Only approve a request you initiated.",
                            "Station screen sharing", MessageBoxButton.YesNo, MessageBoxImage.Warning, MessageBoxResult.No) != MessageBoxResult.Yes)
                    {
                        await EndRequest(current);
                        return new { approved=false };
                    }
                    CheckShare(current);
                    if (remember) current.Trust[current.Viewer!] = current.Control;
                }
                current.Approved = true;
                current.Stop.Content = current.Control ? "Control allowed · Stop sharing" : "Screen visible · Stop sharing";
                return new { approved=true };
            }
            if (!current.Approved) throw new InvalidOperationException("Approve this request on the PC first.");
            if (method=="desktop.host.ice") return await Runtime.ComputerSignal("/ice",new { page=current.Page });
            if (method=="desktop.host.frame")
            {
                var frame = DesktopCapture.Frame(current.Monitor,1440);
                return new { frame.Width, frame.Height, frame.Jpeg };
            }
            if (method=="desktop.host.answer" && !current.Answered)
            {
                var result = await Runtime.ComputerSignal("/"+current.Computer+"/answer",new {
                    page=current.Page, session=sessionId, mode=current.Control ? "control" : "view", sdp=p.GetProperty("sdp").GetString() });
                CheckShare(current);
                if (current.Request != sessionId || !result.GetProperty("accepted").GetBoolean()) throw new InvalidOperationException("Sharing cancelled.");
                current.Answered = true;
                return result;
            }
            if (current.Control && current.Answered)
            {
                if (method=="desktop.host.renew")
                {
                    if (current.Lease!=null) return current.Input.Renew(current.Scope);
                    current.Input.Allowed=true;
                    var lease=JsonSerializer.SerializeToElement(current.Input.Acquire(current.Scope));
                    current.Lease=lease.GetProperty("leaseId").GetString();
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
            throw new InvalidOperationException("The requested action is not approved.");
        }
        catch { if (sharing == current) StopSharing(); throw; }
    }
}
