using System.IO;
using System.Diagnostics;
using System.Text.Json;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.Wpf;
using StationWebView = Microsoft.Web.WebView2.Wpf.WebView2CompositionControl;

namespace Parallax.Station;

public sealed partial class StationWebHost : Grid, IDisposable
{
    internal const string Address = "https://station-shell.invalid/index.html";
    internal bool TestAccountPages { get; set; }
    internal const string ComputersAddress = "https://slipstream.codes/station/computers";
    internal const string PositronicDashboard = "https://positronic.app/dashboard";
    private static bool NeedsAccount(Uri address) =>
        address.GetLeftPart(UriPartial.Path).TrimEnd('/') is ComputersAddress or PositronicDashboard or PlexusOAuth or UnravelOAuth;
    private const string PlexusOAuth = "https://plexus.team/auth/parallax";
    private const string UnravelOAuth = "https://unravel.tools/auth/parallax";
    internal const string PlexusSignIn = "https://plexus.team/login?surface=station";
    private const string AskAddress = "https://my.parallax.link/station/ask";
    private readonly ChatProviders chatProviders;
    internal StationWebView Browser { get; } = new() { UseLayoutRounding=true, SnapsToDevicePixels=true };
    internal StationRuntime Runtime { get; }
    internal Task Ready => ready.Task;
    private readonly TaskCompletionSource<bool> ready = new(TaskCreationOptions.RunContinuationsAsynchronously);
    private readonly string directory;
    private readonly bool isolated;
    private readonly AndroidRemote androidRemote;
    internal Func<string,Task<CoreWebView2Environment>>? TestEnvironmentFactory { get; set; }
    internal bool TestAskStartup { get; set; }
    internal bool LiveSignInCheck { get; set; }
    internal bool UseSavedBrowserProfileForCheck { get; set; }
    internal object PageFrameMetrics(string id)
    {
        System.Windows.Controls.Image? FindImage(DependencyObject visual)
        {
            if(visual is System.Windows.Controls.Image image)return image;
            for(int i=0;i<System.Windows.Media.VisualTreeHelper.GetChildrenCount(visual);i++)
            { var child=FindImage(System.Windows.Media.VisualTreeHelper.GetChild(visual,i));if(child is not null)return child; }
            return null;
        }
        var view=pages[id].Control;var frame=FindImage(view);var source=frame?.Source as System.Windows.Interop.D3DImage;
        return new { frameType=frame?.Source?.GetType().Name,pixelWidth=source?.PixelWidth,pixelHeight=source?.PixelHeight,imageWidth=frame?.ActualWidth,imageHeight=frame?.ActualHeight,stretch=frame?.Stretch.ToString() };
    }
    internal Rect PageBounds(string id) => new(pages[id].Control.TranslatePoint(new Point(),this),pages[id].Control.RenderSize);
    internal bool IsPageVisible(string id) => pages[id].Control.Visibility == Visibility.Visible && ReferenceEquals(activePage,pages[id]);
    internal Action<string>? SignInTrace { get; set; }
    internal Task<object> CheckApplication(string address)
    {
        if (!isolated || !LiveSignInCheck) throw new InvalidOperationException("Live handoff checks require an isolated diagnostic profile.");
        return BrowserAction("browser.open",JsonSerializer.SerializeToElement(new { url=address,forceInside=true }));
    }
    internal int BrowserPageCount => pages.Count;
    internal string[] BrowserPageIds => pages.Keys.ToArray();
    internal CoreWebView2 PageCore(string id) => pages[id].Core;
    private readonly Dictionary<string,RemoteView> pages = new();
    private readonly Dictionary<string,Task<CoreWebView2Environment>> environments = new();
    private readonly JsonSerializerOptions json = new() { PropertyNamingPolicy = JsonNamingPolicy.CamelCase };
    private RemoteView? activePage;
    private bool disposed, overlayVisible;
    internal List<Uri> ExternalNavigations { get; } = new();
    internal string TestBrowserClient { get; set; } = StationBrowser.External;
    internal bool TestBrowserPicker { get; set; }
    private bool NeedsBrowserPicker => isolated ? TestBrowserPicker : DefaultBrowser.NeedsPicker("https");
    internal List<ProcessStartInfo> TestBrowserLaunches { get; } = new();
    private string RemoteClient => isolated ? TestBrowserClient : StationBrowser.Detect();
    internal void ReportFrame(bool fullscreen, bool maximized) => Send(new { type = "window.frame", fullscreen, maximized });
    public StationWebHost(string? testDirectory,StationRuntime? runtime = null)
    {
        isolated = testDirectory is not null;
        chatProviders = new ChatProviders(isolated);
        directory = testDirectory ?? StationServices.StateDirectory;
        Runtime = runtime ?? new(testDirectory); Runtime.Event += Send;
        androidRemote = new AndroidRemote(isolated, () => disposed ? null : Runtime.ContextKey);
        UseLayoutRounding=true;SnapsToDevicePixels=true;
        Children.Add(Browser);
        Loaded += async (_, _) =>
        {
            if (Browser.CoreWebView2 is not null) return;
            try { await Initialize(); }
            catch (Exception error) { ready.TrySetException(error); MessageBox.Show(error.Message,"Station could not open"); }
        };
    }
    private async Task Initialize()
    {
        var environment = await CoreWebView2Environment.CreateAsync(null,Path.Combine(directory,"shell-profile"));
        await Browser.EnsureCoreWebView2Async(environment);
        var core = Browser.CoreWebView2;
        core.SetVirtualHostNameToFolderMapping("station-shell.invalid",Path.Combine(AppContext.BaseDirectory,"Assets","Shell"),CoreWebView2HostResourceAccessKind.DenyCors);
        if (isolated)
        {
            core.GetDevToolsProtocolEventReceiver("Runtime.exceptionThrown").DevToolsProtocolEventReceived += (_, e) => File.AppendAllText(Path.Combine(directory,"shell-errors.jsonl"),e.ParameterObjectAsJson + Environment.NewLine);
            await core.CallDevToolsProtocolMethodAsync("Runtime.enable","{}");
        }
        core.NavigationCompleted += (_, e) => { if (!e.IsSuccess) ready.TrySetException(new IOException("Shell failed to load: " + e.WebErrorStatus)); };
        core.Settings.IsStatusBarEnabled = false;
        core.Settings.IsZoomControlEnabled = false;
        core.Settings.IsPinchZoomEnabled = false;
        core.Settings.AreDefaultContextMenusEnabled = false; core.Settings.AreBrowserAcceleratorKeysEnabled = false;
        core.NavigationStarting += (_, e) => { if (e.Uri != Address) e.Cancel = true; };
        core.NewWindowRequested += (_, e) => e.Handled = true;
        core.LaunchingExternalUriScheme += (_, e) => e.Cancel = true;
        core.FrameNavigationStarting += (_, e) => e.Cancel = true;
        core.WebMessageReceived += async (sender, e) =>
        {
            // A remote sub-app is a separate WebView. It can never originate
            // messages on this local-only document's capability bridge.
            if (disposed || !ReferenceEquals(sender,core) || core.Source != Address || e.Source != Address || e.WebMessageAsJson.Length > 1000000) return;
            string? id = null;
            try
            {
                using var document = JsonDocument.Parse(e.WebMessageAsJson); var message = document.RootElement;
                if (message.TryGetProperty("type",out var type))
                {
                    if (type.GetString() == "ready") { ready.TrySetResult(true); return; }
                    if (type.GetString() == "window.dragStart" && Window.GetWindow(this) is MainWindow frame)
                    {
                        frame.SetDragStart(message.GetProperty("x").GetDouble());
                        return;
                    }
                }
                id = message.GetProperty("id").GetString(); string method = message.GetProperty("method").GetString()!; var p = message.GetProperty("params").Clone();
                if (method is "auth.logout" or "auth.exchange" or "workspace.select" ||
                    (method == "window.detach" && sharing?.Terminal is null))
                    StopSharing();
                if (method == "terminal.closeTab" && sharing?.Terminal is { } owned &&
                    p.GetProperty("tabId").GetString() == owned.TabId && p.GetProperty("workspace").GetString() == owned.Workspace)
                    StopSharing("Terminal sharing ended because its tab closed.");
                if (method is "terminal.restart" or "terminal.close" && sharing?.Terminal is { } terminal &&
                    p.GetProperty("id").GetString()==terminal.Id)
                    StopSharing("Terminal sharing ended because the selected shell closed or restarted.");
                object? result;
                if (method.StartsWith("kontakt.", StringComparison.Ordinal)) result = await KontaktAction(method, p);
                else if (method == "window.detach") result = await Detach(p);
                else if (method == "activity.export") result = await Runtime.ExportAgents(Window.GetWindow(this)!,p);
                else if (method == "activity.configure") result = Runtime.ConfigureAgents(Window.GetWindow(this)!,p);
                else if (method == "agents.manage") {
                    if (isolated) throw new InvalidOperationException("Agent credentials are unavailable in isolated windows.");
                    var workspace = await Runtime.AgentWorkspace(p);
                    result = AgentInfrastructure.Manage(Window.GetWindow(this)!, workspace, () => !disposed && Runtime.ContextKey == workspace.Key);
                }
                else if (method.StartsWith("provider.",StringComparison.Ordinal)) result = await ProviderAction(method,p);
                else if (method.StartsWith("desktop.",StringComparison.Ordinal)) result = await RemoteDesktopAction(method,p);
                else if (method.StartsWith("browser.",StringComparison.Ordinal)) result = await BrowserAction(method,p);
                else if (method == "clipboard.copy") { Clipboard.SetText(p.GetProperty("text").GetString() ?? ""); result = new { copied = true }; }
                else if (method == "clipboard.paste") result = new { text = Clipboard.ContainsText() ? Clipboard.GetText() : "" };
                else result = await Runtime.Call(method,p);
                Send(new { id, ok = true, data = result });
            }
            catch (Exception error) { Send(new { id, ok = false, error = error.Message, accessDenied = error is ServiceAccessException, authenticationRequired = error is ServiceAccessException { StatusCode: 401 } }); }
        };
        WireShortcuts(Browser,false);
        core.Navigate(Address);
    }
    internal MainWindow? LastDetachedWindow { get; private set; }
    private async Task<object> ProviderAction(string method, JsonElement p)
    {
        string workspace = Runtime.ContextKey;
        bool Current() => !disposed && workspace == Runtime.ContextKey && workspace == p.GetProperty("workspace").GetString();
        if (!Current()) throw new InvalidOperationException("The active workspace changed.");
        var name = p.GetProperty("provider").GetString();
        var provider = method == "provider.send" && name == "parallax" ? null : ChatProvider.Find(name);
        if (method == "provider.status") return chatProviders.Status(workspace,provider!);
        if (method == "provider.manage")
        {
            // Exit the WebView2 callback before starting a modal WPF message loop.
            await Task.Yield();
            if (!Current()) throw new InvalidOperationException("The active workspace changed.");
            return chatProviders.Manage(Window.GetWindow(this)!,workspace,provider!,Current,
                p.TryGetProperty("model",out var preferred) ? preferred.GetString() : null);
        }
        if (method != "provider.send") throw new InvalidOperationException("Unsupported provider operation.");
        var id = p.GetProperty("id").GetString()!;
        if (!pages.TryGetValue(id,out var page) || page.WebLink || page.Workspace != workspace ||
            (page.RequestedUrl != AskAddress && page.Core.Source != AskAddress))
            throw new InvalidOperationException("Open Ask Parallax in this workspace.");
        var ticket = p.GetProperty("ticket").GetString();
        var payload = await Browser.ExecuteScriptAsync("window.station.takeProviderRequest(" + JsonSerializer.Serialize(ticket) + ")");
        if (!Current() || !pages.ContainsKey(id) || payload == "null" || payload.Length > 10_000_000)
            throw new InvalidOperationException("The provider request expired. Try again.");
        if (provider == null)
        {
            if (!Guid.TryParseExact(ticket,"D",out _)) throw new InvalidOperationException("Invalid private request.");
            return await SendPrivate(page,ticket!,payload,() => Current() && pages.ContainsKey(id));
        }
        return await chatProviders.Send(workspace,provider,p.GetProperty("model").GetString()!,payload,
            p.GetProperty("defaultModel").GetString()!);
    }

    // Private turns use the existing, isolated Parallax session. Only the local
    // shell initiates sends. The hosted page has no access to the native bridge.
    private static async Task<object> SendPrivate(RemoteView page,string ticket,string payload,Func<bool> current)
    {
        var core = page.Core;
        var navigation = page.NavigationId;
        bool Ready() => current() && !page.WebLink && !page.Checking && !page.AuthenticationRequired &&
            page.NavigationId == navigation && core.Source == AskAddress;
        if (!Ready()) throw new InvalidOperationException("Wait for Parallax to finish loading or reopen Ask.");
        const string prefix = "location.href === '" + AskAddress + "' && document.getElementById('parallax-chat')";
        var started = await core.ExecuteScriptAsync(prefix + "?.startPrivate?.('" + ticket + "'," + payload + ")");
        if (started != "true") throw new InvalidOperationException("Private routing is unavailable. Reopen Ask Parallax.");
        var timer = Stopwatch.StartNew();
        while (Ready() && timer.Elapsed < TimeSpan.FromSeconds(105))
        {
            var state = await core.ExecuteScriptAsync(prefix + "?.privateResult?.('" + ticket + "')");
            if (!Ready() || state == "null" || state == "false") break;
            if (state != "true")
            {
                var result = JsonSerializer.Deserialize<JsonElement>(state);
                if (result.TryGetProperty("error",out var error)) throw new InvalidOperationException(error.GetString());
                return result;
            }
            await Task.Delay(500);
        }
        throw new InvalidOperationException("Private reply unconfirmed. Check Recent in Parallax before retrying.");
    }
    private bool detaching;
    private async Task<object> Detach(JsonElement p)
    {
        if (detaching) throw new InvalidOperationException("Wait for the current tab to finish moving.");
        var tab = p.GetProperty("tab");
        string type = tab.GetProperty("type").GetString()!;
        if (type == "home" || !new[] { "integrations","connect","project","workstream","terminal","remote","agents","shuttles","machine","settings","browser","slipstream" }.Contains(type)) throw new InvalidOperationException("This tab cannot be moved.");
        string workspace = tab.GetProperty("workspace").GetString()!;
        string tabId = tab.GetProperty("id").GetString()!;
        if (workspace != Runtime.ContextKey) throw new InvalidOperationException("Select the tab's organization before moving it.");
        var source = Window.GetWindow(this)!;
        var sibling = new MainWindow(isolated ? directory : null,Runtime.CreateSibling());
        sibling.WindowStartupLocation = WindowStartupLocation.Manual;
        sibling.Left = source.Left + 48; sibling.Top = source.Top + 48;
        var target = sibling.WebHost;
        bool moved = false, paused = false;
        detaching = true;
        try
        {
            sibling.Show();
            await target.Ready.WaitAsync(TimeSpan.FromSeconds(30));
            // Pause delivery before the xterm write barrier and screen snapshot.
            if (type == "terminal")
            {
                if (sharing?.Terminal is { } forwarded && forwarded.TabId == tabId && forwarded.Workspace == workspace)
                    StopSharing("Terminal sharing ended because its tab moved.");
                Runtime.SetTabReady(workspace,tabId,false);
                paused = true;
            }
            // A timed-out capture may still finish later. Keep its completion tied to its own request.
            await Browser.ExecuteScriptAsync("{ const transfer = window.__tabTransfer = {result:null}; window.station.captureTab(" +
                tab.GetRawText() + ").then(value=>transfer.result={value},error=>transfer.result={error:error.message}); }");
            string snapshot = "null";
            for (int i = 0; i < 300; i++)
            {
                snapshot = await Browser.ExecuteScriptAsync("(() => { const result = window.__tabTransfer.result; if (result) delete window.__tabTransfer; return result; })()");
                if (snapshot != "null") break;
                await Task.Delay(25);
            }
            using var captured = JsonDocument.Parse(snapshot);
            if (captured.RootElement.ValueKind == JsonValueKind.Null) throw new TimeoutException("Tab snapshot timed out.");
            if (captured.RootElement.TryGetProperty("error",out var captureError)) throw new InvalidOperationException(captureError.GetString());
            if (disposed || target.disposed || workspace != Runtime.ContextKey || workspace != target.Runtime.ContextKey)
                throw new InvalidOperationException("The window or workspace changed while moving the tab.");
            snapshot = captured.RootElement.GetProperty("value").GetRawText();
            if (type == "terminal") Runtime.MoveTerminalsTo(target.Runtime,workspace,tabId);
            if (type == "browser")
            {
                string id = tab.GetProperty("browserId").GetString()!;
                if (!pages.Remove(id,out var page)) throw new InvalidOperationException("Browser tab is closed.");
                Children.Remove(page.Control); page.Control.Visibility = Visibility.Collapsed;
                page.Owner = target; target.pages.Add(id,page); target.Children.Add(page.Control);
            }
            moved = true;
            if (await target.Browser.ExecuteScriptAsync("window.station.receiveTab(" + snapshot + "); true") != "true")
                throw new InvalidOperationException("The new window could not open this tab.");
            LastDetachedWindow = sibling; sibling.Activate();
            return new { moved = true };
        }
        catch
        {
            if (moved && type == "terminal") target.Runtime.MoveTerminalsTo(Runtime,workspace,tabId);
            if (moved && type == "browser")
            {
                string id = tab.GetProperty("browserId").GetString()!;
                if (target.pages.Remove(id,out var page)) { target.Children.Remove(page.Control); page.Owner = this; pages[id] = page; Children.Add(page.Control); }
            }
            if (paused) Runtime.SetTabReady(workspace,tabId,true);
            sibling.Close(); throw;
        }
        finally { detaching = false; }
    }
    private void WireShortcuts(UIElement control,bool remote,Func<StationWebHost>? currentOwner = null)
    {
        control.PreviewKeyDown += (_, e) =>
        {
            var owner = currentOwner?.Invoke() ?? this;
            if (owner.HandleShortcut(e.Key, Keyboard.Modifiers, remote)) e.Handled = true;
        };
    }

    // Decide synchronously so WebView2 won't also deliver the key to the document.
    // Defer focus and script changes until the accelerator callback has returned.
    internal bool HandleShortcut(Key key, ModifierKeys modifiers, bool remote)
    {
        if (key == Key.F11)
        {
            Dispatcher.BeginInvoke(new Action(() =>
            {
                if (Window.GetWindow(this) is MainWindow window) window.ToggleFullscreen();
            }));
            return true;
        }
        string? script = (key, modifiers) switch
        {
            (Key.Tab, ModifierKeys.Control) => "window.station.cycleTabs(1)",
            (Key.Tab, ModifierKeys.Control | ModifierKeys.Shift) => "window.station.cycleTabs(-1)",
            (Key.T, ModifierKeys.Control) => "window.station.openTerminal()",
            (Key.K, ModifierKeys.Control) => "window.station.focusSearch()",
            (Key.J, ModifierKeys.Control) => "window.station.openAsk()",
            (Key.W, ModifierKeys.Control) when remote => "window.station.closeCurrent()",
            _ => null
        };
        if (script is null) return false;
        Dispatcher.BeginInvoke(new Action(async () =>
        {
            if (disposed || !ready.Task.IsCompletedSuccessfully) return;
            if (remote) Browser.Focus();
            await Browser.ExecuteScriptAsync(script);
        }));
        return true;
    }
    private void Send(object message)
    {
        if (disposed || Dispatcher.HasShutdownStarted) return;
        if (!Dispatcher.CheckAccess()) { Dispatcher.BeginInvoke(new Action(() => Send(message))); return; }
        if (Browser.CoreWebView2 is not null) Browser.CoreWebView2.PostWebMessageAsJson(JsonSerializer.Serialize(message,json));
    }
    private async Task<object> RemoteDesktopAction(string method, JsonElement p)
    {
        if (!p.TryGetProperty("workspace", out var scope) || scope.GetString() != Runtime.ContextKey)
            throw new InvalidOperationException("Your workspace changed. Open Remote desktop again.");

        if (method.StartsWith("desktop.host.",StringComparison.Ordinal))
            return await HostAction(method,p);

        // Never accept a URL, executable, serial number or command line from the shell.
        switch (method)
        {
            case "desktop.client":
                return new { client = RemoteClient, picker = NeedsBrowserPicker };
            case "desktop.access":
            case "desktop.support":
                string client = RemoteClient;
                bool external = client == StationBrowser.External ||
                    (p.TryGetProperty("external",out var choice) && choice.GetBoolean());
                if (!p.TryGetProperty("client", out var selected) || selected.GetString() != client ||
                    (external && (!p.TryGetProperty("picker", out var picker) || picker.GetBoolean() != NeedsBrowserPicker)))
                    throw new InvalidOperationException("The browser changed. Reopen Remote desktop to choose again.");
                if (!external)
                {
                    var launch = StationBrowser.RemoteDesktop(directory, Runtime.ContextKey, client, method);
                    if (isolated) TestBrowserLaunches.Add(launch);
                    else
                    {
                        using var process = Process.Start(launch)
                            ?? throw new InvalidOperationException("The Station browser could not start.");
                    }
                }
                else await OpenExternal(StationBrowser.Destination(method));
                return new { client, external };
            case "desktop.shuttles":
                return await Runtime.ShuttleSessions();
            case "desktop.phones":
                return await androidRemote.DiscoverAsync();
            case "desktop.phone":
                return await androidRemote.OpenAsync(p.GetProperty("id").GetString() ?? "");
            default:
                throw new InvalidOperationException("Unknown remote desktop action.");
        }
    }
    internal async Task OpenWebLink(Uri address)
    {
        var uri = StationLinks.WebAddress(address.AbsoluteUri);
        if (StationServices.IsAuthenticationAddress(uri) || uri.Host == "remotedesktop.google.com")
        {
            await OpenExternal(uri);
            return;
        }
        // OS activations never inherit workspace cookies, team parameters, app
        // handoffs, or the user's outbound link preference.
        string workspace = Runtime.ContextKey;
        string id = Guid.NewGuid().ToString("N");
        var page = await CreatePage(id,workspace,webLink:true);
        if (Runtime.ContextKey != workspace) { RemovePage(id,page); throw new InvalidOperationException("The workspace changed. Open the link again."); }
        page.RequestedUrl = uri.AbsoluteUri;
        Send(new { type = "browser.opened",id,workspace,webLink = true,title = uri.Host,url = uri.AbsoluteUri });
        page.Core.Navigate(uri.AbsoluteUri);
    }
    private async Task<object> BrowserAction(string method,JsonElement p)
    {
        if (method == "browser.preferences") return BrowserSettings.Read(Runtime);
        if (method == "browser.preferences.save") return BrowserSettings.Save(Runtime,p);
        if (method == "browser.defaults") return new { http = !isolated && DefaultBrowser.IsDefault("http"), https = !isolated && DefaultBrowser.IsDefault("https") };
        if (method == "browser.registerDefault")
        {
            if (!isolated) DefaultBrowser.Register();
            return new { opened = true };
        }
        if (method == "browser.defaultSettings") { if(!isolated) BrowserSettings.OpenSystemSettings(); return new { opened = true }; }
        if (method == "browser.registerLinks") { if(!isolated) StationLinks.Register(); return new { registered = true }; }
        if (method == "browser.open")
        {
            string workspace = Runtime.ContextKey;
            if (p.TryGetProperty("workspace",out var requested) && requested.GetString() != workspace)
                throw new InvalidOperationException("The workspace changed. Open the app again in the selected workspace.");
            var uri = Runtime.ApplicationAddress(StationServices.ValidateWebAddress(p.GetProperty("url").GetString()!),workspace);
            if ((!isolated || LiveSignInCheck) && Runtime.SharedSignInAvailable && Runtime.Workspace?.Origin == "https://slipstream.codes")
            {
                if (uri.AbsoluteUri == PlexusSignIn) uri = new Uri(PlexusOAuth);
                if (uri.AbsoluteUri == "https://unravel.tools/dashboard") uri = new Uri(UnravelOAuth);
            }
            if ((StationServices.IsAuthenticationAddress(uri) && uri.AbsoluteUri != PlexusSignIn) || (Runtime.Store.State.BrowserLinkMode == "external" && !(p.TryGetProperty("forceInside",out var force) && force.ValueKind == JsonValueKind.True))) { await OpenExternal(uri); return new { external = true }; }
            if (NeedsAccount(uri) && (!isolated || LiveSignInCheck) &&
                (!Runtime.SharedSignInAvailable || Runtime.Workspace?.Origin != "https://slipstream.codes"))
                return new { connect = true };
            if (p.TryGetProperty("askId",out var askId))
                return await PrepareAsk(askId.GetString()!,uri,workspace);
            string id = Guid.NewGuid().ToString("N"); var view = await CreatePage(id,workspace); view.RequestedUrl = uri.AbsoluteUri;
            if (uri.AbsoluteUri == PlexusSignIn || !await SharedSignIn(view,uri)) view.Core.Navigate(uri.AbsoluteUri);
            return new { id, url = uri.AbsoluteUri, workspace = view.Workspace,authenticationRequired = view.AuthenticationRequired,favicon=view.Favicon };
        }
        if (method == "browser.overlay")
        {
            overlayVisible=p.GetProperty("visible").GetBoolean();
            foreach(var candidate in pages.Values) candidate.Control.Visibility = !overlayVisible && ReferenceEquals(activePage,candidate) && !candidate.AuthenticationRequired && !candidate.Checking ? Visibility.Visible : Visibility.Collapsed;
            return new { visible=overlayVisible };
        }
        if (method == "browser.hide")
        {
            // Ctrl+J may originate in another native WebView.
            if (activePage?.Control.IsKeyboardFocusWithin == true) Browser.Focus();
            HidePages();
            return new { hidden = true };
        }
        string key = p.GetProperty("id").GetString()!;
        if (method == "browser.close" && openingAsk.TryGetValue(key,out var opening) && opening.Workspace == Runtime.ContextKey)
        {
            opening.Cancellation.Cancel();
            // Closing during the gap between two controller attempts is valid.
            if (!pages.ContainsKey(key)) return new { done = true };
        }
        if (!pages.TryGetValue(key,out var page) || page.Workspace != Runtime.ContextKey) throw new InvalidOperationException("Browser tab belongs to another organization or is closed.");
        var core = page.Core;
        switch (method)
        {
            case "browser.askContext":
                if (page.WebLink || page.Checking || page.AuthenticationRequired || core.Source != AskAddress)
                    return new { available = false };
                var state = await core.ExecuteScriptAsync(
                    "location.href === '" + AskAddress + "' ? document.getElementById('parallax-chat')?.snapshot?.() : null");
                if (page.Workspace != Runtime.ContextKey || core.Source != AskAddress || state == "null" || state.Length > 10_000_000)
                    return new { available = false };
                return JsonSerializer.Deserialize<JsonElement>(state);
            case "browser.capture":
                if (!IsPageVisible(key) || overlayVisible || page.AuthenticationRequired || page.Checking ||
                    !Uri.TryCreate(core.Source, UriKind.Absolute, out var address) || StationServices.IsAuthenticationAddress(address))
                    throw new InvalidOperationException("Select a loaded browser tab before taking a screenshot.");
                var navigation = page.NavigationId;
                using (var stream = new MemoryStream())
                {
                    await core.CapturePreviewAsync(CoreWebView2CapturePreviewImageFormat.Png, stream);
                    if (navigation != page.NavigationId || page.Workspace != Runtime.ContextKey || !IsPageVisible(key) || page.Checking)
                        throw new InvalidOperationException("The page changed. Capture the tab again.");
                    if (stream.Length > 32 * 1024 * 1024) throw new InvalidOperationException("This screenshot exceeds 32 MB.");
                    return new { image = "data:image/png;base64," + Convert.ToBase64String(stream.GetBuffer(), 0, (int)stream.Length) };
                }
            case "browser.askDraft":
                try { await ComposeInAsk(page, p); }
                catch
                {
                    // A partially prepared attachment must never be re-used.
                    if (p.TryGetProperty("action",out _) && page != activePage) page.FailedAsk = true;
                    throw;
                }
                break;
            case "browser.bounds":
                HidePages();
                var dpi=System.Windows.Media.VisualTreeHelper.GetDpi(this);
                double scaleX=dpi.DpiScaleX,scaleY=dpi.DpiScaleY;
                double x = Math.Clamp(p.GetProperty("x").GetDouble(),0,ActualWidth), y = Math.Clamp(p.GetProperty("y").GetDouble(),0,ActualHeight);
                double right=Math.Clamp(x+p.GetProperty("width").GetDouble(),x,ActualWidth),bottom=Math.Clamp(y+p.GetProperty("height").GetDouble(),y,ActualHeight);
                // The captured browser image must land on physical pixel edges;
                // fractional CSS bounds otherwise interpolate the rendered text.
                x=Math.Round(x*scaleX)/scaleX;y=Math.Round(y*scaleY)/scaleY;
                right=Math.Round(right*scaleX)/scaleX;bottom=Math.Round(bottom*scaleY)/scaleY;
                page.Control.Margin = new Thickness(x,y,0,0);
                page.Control.Width = Math.Max(1/scaleX,right-x);
                page.Control.Height = Math.Max(1/scaleY,bottom-y);
                page.Control.Visibility = overlayVisible || page.AuthenticationRequired || page.Checking ? Visibility.Collapsed : Visibility.Visible; activePage = page;
                if (page.FocusOnShow && page.Control.Visibility == Visibility.Visible)
                {
                    page.FocusOnShow = false;
                    page.Control.Focus();
                }
                return new { shown = !page.AuthenticationRequired };
            case "browser.navigate":
                var next = page.Validate(p.GetProperty("url").GetString()!);
                if (!page.WebLink) next = Runtime.ApplicationAddress(next,page.Workspace);
                if (page.RequiresBrowser(next)) { RequireAuthentication(page,key,next); break; }
                page.RequestedUrl = next.AbsoluteUri; page.AuthenticationRequired = false;
                Send(new { type = "browser.state",id = key,workspace = page.Workspace,authenticationRequired = false,error = (string?)null });
                if (page.WebLink || page.IsAppLogin(next.AbsoluteUri) || !await SharedSignIn(page,next)) core.Navigate(next.AbsoluteUri); break;
            case "browser.external": await OpenExternal(page.Validate(page.AuthenticationRequired ? page.RequestedUrl : core.Source)); break;
            case "browser.back": if (core.CanGoBack) core.GoBack(); break;
            case "browser.forward": if (core.CanGoForward) core.GoForward(); break;
            case "browser.reload": core.Reload(); break;
            case "browser.close": RemovePage(key,page); break;
            default: throw new InvalidOperationException("Unsupported browser action.");
        }
        return new { done = true };
    }
    private async Task ComposeInAsk(RemoteView page, JsonElement parameters)
    {
        var core = page.Core;
        for (var i = 0; i < 300 && page.Checking && !page.AuthenticationRequired; i++) await Task.Delay(100);
        if (page.WebLink || page.Checking || page.AuthenticationRequired || page.Workspace != Runtime.ContextKey || core.Source != AskAddress)
            throw new InvalidOperationException("Ask Parallax is unavailable. Reopen it and try again.");
        // Pull the one-use draft from the local shell, keeping the inbound bridge
        // message limit intact even for a high-resolution screenshot.
        var ticket = parameters.GetProperty("ticket").GetString();
        var draft = await Browser.ExecuteScriptAsync("window.station.takeAskDraft(" + JsonSerializer.Serialize(ticket) + ")");
        if (draft == "null" || page.Workspace != Runtime.ContextKey || core.Source != AskAddress)
            throw new InvalidOperationException("The Ask draft expired. Try again.");
        if (parameters.TryGetProperty("action",out var action))
        {
            await StartConversation(page,action.GetString()!,draft,ticket!);
            return;
        }
        var result = await core.ExecuteScriptAsync(
            "location.href === '" + AskAddress + "' ? document.getElementById('parallax-chat')?.compose(..."+draft+") : null");
        var error = JsonSerializer.Deserialize<string>(result);
        if (error != "") throw new InvalidOperationException(error ?? "Could not open the Parallax chat composer.");
        if (ReferenceEquals(activePage,page) && !overlayVisible) page.Control.Focus();
    }
    private Task OpenExternal(Uri uri)
    {
        if (!isolated) return DefaultBrowser.OpenExternal(uri);
        ExternalNavigations.Add(uri);
        return Task.CompletedTask;
    }
    private void RequireAuthentication(RemoteView page,string id,Uri login)
    {
        if (page.AuthenticationRequired) return;
        if(!Uri.TryCreate(page.RequestedUrl,UriKind.Absolute,out var requested) || requested.Scheme!="https") page.RequestedUrl=login.AbsoluteUri;
        page.AuthenticationRequired = true; page.Control.Visibility = Visibility.Collapsed;
        Send(new { type = "browser.state",id,workspace = page.Workspace,authenticationRequired = true,error = (string?)null,loading = false });
        // If a workspace launch cannot use Nexus, return to account setup.
        // A separate browser profile cannot establish this workspace session.
        if (!page.WebLink && requested is not null && NeedsAccount(requested))
        {
            Send(new { type = "account.connect", workspace = page.Workspace });
            return;
        }
        _ = CompleteAuthentication(page,id,login);
    }
    private async Task CompleteAuthentication(RemoteView page,string id,Uri login)
    {
        try
        {
            if (!page.WebLink && await TryAppAuthentication(page,id)) return;
            if(!page.Owner.disposed && page.Owner.pages.ContainsKey(id)) await page.Owner.OpenExternal(login);
        }
        catch (Exception) { if(!page.Owner.disposed) page.Owner.Send(new { type = "notice",message = "Sign-in could not finish. Continue in your browser or try again." }); }
    }
    private async Task<bool> TryAppAuthentication(RemoteView page,string id)
    {
        if(isolated || page.RequestedUrl == UnravelOAuth || !Uri.TryCreate(page.RequestedUrl,UriKind.Absolute,out var target) || target.Scheme!="https" || target.GetLeftPart(UriPartial.Authority)!="https://unravel.tools") return false;
        bool opened = false;
        page.AuthCancellation = new CancellationTokenSource();
        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(page.AuthCancellation.Token); timeout.CancelAfter(TimeSpan.FromSeconds(180));
        using var callback = new BrowserAuthCallback();
        var core=page.Core; page.HandoffActive = true;
        try
        {
            string origin=target.GetLeftPart(UriPartial.Authority);
            string start=origin+"/station/auth/start?redirect_uri="+Uri.EscapeDataString(callback.Address.AbsoluteUri)+"&state="+callback.State+"&code_challenge="+callback.Challenge+"&code_challenge_method=S256&target="+Uri.EscapeDataString(target.PathAndQuery+target.Fragment);
            var prepared=await NavigateAndWait(core,start,()=>core.Navigate(start),timeout.Token);
            if(!prepared || new Uri(core.Source).GetLeftPart(UriPartial.Authority)!=origin || new Uri(core.Source).AbsolutePath!="/station/auth/start") return false;
            string raw=await core.ExecuteScriptAsync("({flow:document.querySelector('meta[name=station-challenge]')?.content,authorize:document.querySelector('meta[name=station-authorize]')?.content,csrf:document.querySelector('meta[name=station-csrf]')?.content||document.querySelector('meta[name=csrf-token]')?.content})");
            using var meta=JsonDocument.Parse(raw); var data=meta.RootElement;
            if(!data.TryGetProperty("flow",out var flowValue) || !data.TryGetProperty("authorize",out var authorizeValue) || !data.TryGetProperty("csrf",out var csrfValue))return false;
            string flow=flowValue.GetString()??"",csrf=csrfValue.GetString()??"";
            if(flow.Length!=64 || flow.Any(c=>!char.IsAsciiLetterOrDigit(c)) || csrf.Length is < 16 or > 256)return false;
            var authorize=StationServices.ValidateWebAddress(authorizeValue.GetString()??"");
            if(authorize.AbsoluteUri!=origin+"/station/auth/authorize/"+flow)return false;
            await page.Owner.OpenExternal(authorize); opened = true;
            string code=await callback.Receive(timeout.Token);
            string form="_token="+Uri.EscapeDataString(csrf)+"&flow="+Uri.EscapeDataString(flow)+"&code="+Uri.EscapeDataString(code)+"&code_verifier="+Uri.EscapeDataString(callback.Verifier);
            page.RequestBody?.Dispose(); page.RequestBody=new MemoryStream(System.Text.Encoding.UTF8.GetBytes(form));
            string complete=origin+"/station/auth/complete";
            var request=core.Environment.CreateWebResourceRequest(complete,"POST",page.RequestBody,"Content-Type: application/x-www-form-urlencoded\r\n");
            if(!await NavigateAndWait(core,complete,()=>core.NavigateWithWebResourceRequest(request),timeout.Token))return opened;
            if(StationServices.IsAuthenticationAddress(new Uri(core.Source)))return opened;
            page.AuthenticationRequired=false; page.Checking=false;
            page.Owner.Send(new { type="browser.state",id,workspace=page.Workspace,authenticationRequired=false,url=core.Source,title=core.DocumentTitle,error=(string?)null });
            Window.GetWindow(page.Owner)?.Activate(); return true;
        }
        catch(Exception error) when(error is OperationCanceledException or IOException or InvalidOperationException or JsonException or ArgumentException) { return opened; }
        finally { page.HandoffActive=false; page.AuthCancellation.Dispose(); page.AuthCancellation=null; _=UpdateFavicon(page,id); }
    }
    internal static async Task<bool> NavigateAndWait(CoreWebView2 core,string address,Action navigate,CancellationToken cancellation)
    {
        ulong? navigation=null; var result=new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);
        void Starting(object? sender,CoreWebView2NavigationStartingEventArgs e) { if(e.Uri==address)navigation=e.NavigationId; }
        void Completed(object? sender,CoreWebView2NavigationCompletedEventArgs e) { if(navigation==e.NavigationId)result.TrySetResult(e.IsSuccess && e.HttpStatusCode<400); }
        core.NavigationStarting+=Starting; core.NavigationCompleted+=Completed;
        try { navigate(); return await result.Task.WaitAsync(cancellation); }
        finally { core.NavigationStarting-=Starting; core.NavigationCompleted-=Completed; }
    }
    private static readonly HashSet<string> FirstPartyOrigins = new(StringComparer.OrdinalIgnoreCase)
    {
        "https://continuum.ceo", "https://slipstream.codes", "https://plexus.team", "https://positronic.app",
        "https://my.parallaxweb.services", "https://nebula.parallax.link", "https://nucleus.parallax.link", "https://my.parallax.link", "https://unravel.tools", "https://pulsar.parallax.link"
    };
    // These routes may redirect through existing OAuth without showing a login document.
    // NavigationCompleted keeps any rendered authentication screen outside Station.
    private static bool IsSilentSignInRoute(Uri uri) =>
        uri.GetLeftPart(UriPartial.Authority) == "https://my.parallaxweb.services" && uri.AbsolutePath == "/oauth/authorize"
        || uri.GetLeftPart(UriPartial.Path).TrimEnd('/') == PositronicDashboard + "/login"
        || FirstPartyOrigins.Contains(uri.GetLeftPart(UriPartial.Authority)) && uri.AbsolutePath.TrimEnd('/') == "/login";
    private static readonly SemaphoreSlim SharedSignInGate = new(1,1);
    private async Task<bool> SharedSignIn(RemoteView page,Uri destination,CancellationToken cancellation = default)
    {
        if (destination.Host == "unravel.tools" && destination.AbsoluteUri != UnravelOAuth) return false;
        if ((isolated && !LiveSignInCheck) || !Runtime.SharedSignInAvailable || !FirstPartyOrigins.Contains(destination.GetLeftPart(UriPartial.Authority))) return false;
        await SharedSignInGate.WaitAsync(cancellation);
        const string nexus = "https://my.parallaxweb.services";
        try
        {
            cancellation.ThrowIfCancellationRequested();
            var core = page.Core;
            if (page.Workspace != Runtime.ContextKey || Runtime.Workspace is null) return false;
            page.SharedSession = true;
            string prepare=nexus + "/station/session/start?target=" + Uri.EscapeDataString(destination.AbsoluteUri) + "&subject=" + Runtime.Workspace!.UserId;
            using var prepareTimeout=CancellationTokenSource.CreateLinkedTokenSource(cancellation);
            prepareTimeout.CancelAfter(TimeSpan.FromSeconds(25));
            if(!await NavigateAndWait(core,prepare,()=>core.Navigate(prepare),prepareTimeout.Token))
                throw new IOException("The shared sign-in navigation did not finish. Open the app again to retry.");
            var landed = new Uri(core.Source);
            if (landed.GetLeftPart(UriPartial.Authority) == destination.GetLeftPart(UriPartial.Authority) && (!StationServices.IsAuthenticationAddress(landed) || page.IsAppLogin(landed.AbsoluteUri))) { page.SharedSession = true; return true; }
            if (new Uri(core.Source).GetLeftPart(UriPartial.Authority) != nexus) throw new InvalidOperationException("Unexpected shared sign-in destination.");
            string raw = await core.ExecuteScriptAsync("document.querySelector('meta[name=station-challenge]')?.content||null");
            string? challenge = JsonSerializer.Deserialize<string>(raw);
            if (challenge is null || challenge.Length != 64 || challenge.Any(c => !char.IsAsciiLetterOrDigit(c))) throw new InvalidOperationException("The Nexus shared sign-in service needs to be deployed.");
            if (page.Workspace != Runtime.ContextKey) { page.SharedSession = false; return false; }
            SignInTrace?.Invoke("Requesting scoped session ticket");
            cancellation.ThrowIfCancellationRequested();
            string ticket = await Runtime.SharedSessionTicket(challenge);
            cancellation.ThrowIfCancellationRequested();
            SignInTrace?.Invoke("Scoped session ticket received");
            page.RequestBody?.Dispose();
            var body = page.RequestBody = new MemoryStream(System.Text.Encoding.UTF8.GetBytes("ticket=" + Uri.EscapeDataString(ticket)));
            var request = core.Environment.CreateWebResourceRequest(nexus + "/station/session/complete","POST",body,"Content-Type: application/x-www-form-urlencoded\r\n");
            page.SharedSession = true;
            using var completionTimeout = CancellationTokenSource.CreateLinkedTokenSource(cancellation);
            completionTimeout.CancelAfter(TimeSpan.FromSeconds(30));
            if (!await NavigateAndWait(core,nexus + "/station/session/complete",() => core.NavigateWithWebResourceRequest(request),completionTimeout.Token))
                throw new InvalidOperationException("Shared sign-in did not complete. Try opening the application again.");
            return true;
        }
        catch (Exception error)
        {
            SignInTrace?.Invoke("Shared sign-in failure: " + error.ToString());
            page.SharedSession = false;
            cancellation.ThrowIfCancellationRequested();
            Send(new { type = "notice",message = "Shared app sign-in is not ready: " + error.Message });
            return false;
        }
        finally { SharedSignInGate.Release(); }
    }
    private void HidePages() { foreach (var page in pages.Values) page.Control.Visibility = Visibility.Collapsed; activePage = null; }
    private static async Task UpdateFavicon(RemoteView page,string id)
    {
        int revision=++page.FaviconRevision;
        var core=page.Core;if(core is null || page.Owner.disposed)return;
        string source;
        try{source=core.Source;}catch(Exception error) when(error is InvalidOperationException or System.Runtime.InteropServices.COMException){return;}
        string? data=null;
        try
        {
            if(!string.IsNullOrEmpty(core.FaviconUri))
            {
                using var icon=await core.GetFaviconAsync(CoreWebView2FaviconImageFormat.Png);
                if(icon is not null)
                {
                    using var bytes=new MemoryStream();var buffer=new byte[8192];int count;
                    while((count=await icon.ReadAsync(buffer))>0)
                    {
                        if(bytes.Length+count>65536)return;
                        bytes.Write(buffer,0,count);
                    }
                    if(bytes.Length>0)data="data:image/png;base64,"+Convert.ToBase64String(bytes.ToArray());
                }
            }
        }
        catch(Exception error) when(error is InvalidOperationException or IOException or System.Runtime.InteropServices.COMException or OperationCanceledException) { return; }
        if(revision!=page.FaviconRevision || page.Owner.disposed || !page.Owner.pages.TryGetValue(id,out var current) || !ReferenceEquals(current,page))return;
        try{if(core.Source!=source)return;}catch(Exception error) when(error is InvalidOperationException or System.Runtime.InteropServices.COMException){return;}
        page.Favicon=data;
        if(!page.HandoffActive)page.Owner.Send(new { type="browser.state",id,workspace=page.Workspace,favicon=data });
    }
    private static bool InitializationCanceled(Exception error) => error is OperationCanceledException || error.HResult == unchecked((int)0x80004004);
    private async Task<RemoteView> CreatePage(string id,string workspace,CancellationToken cancellation = default,bool webLink = false)
    {
        try { return await CreatePageOnce(id,workspace,cancellation,webLink); }
        catch(Exception error) when(!disposed && !cancellation.IsCancellationRequested && InitializationCanceled(error))
        {
            // No navigation or authentication write has happened yet. Retry only
            // controller initialization, never session-ticket exchange or submission.
            await Task.Delay(100,cancellation);
            try { return await CreatePageOnce(id,workspace,cancellation,webLink); }
            catch(Exception retry) when(!cancellation.IsCancellationRequested && InitializationCanceled(retry))
            { throw new IOException("Station could not initialize the app view. Open the app again to retry.",retry); }
        }
    }
    private async Task<RemoteView> CreatePageOnce(string id,string workspace,CancellationToken cancellation,bool webLink)
    {
        // Ask has a dedicated region with no WPF content over it. A windowed
        // WebView avoids creating a composition surface on the input thread.
        // Keep both types measured but noninteractive until initialization.
        bool ask = openingAsk.ContainsKey(id);
        FrameworkElement control = ask ? new WebView2() : new StationWebView();
        control.UseLayoutRounding = control.SnapsToDevicePixels = true;
        control.IsHitTestVisible = false;
        control.Width = control.Height = 1;
        control.HorizontalAlignment = HorizontalAlignment.Left;
        control.VerticalAlignment = VerticalAlignment.Top;
        var page = new RemoteView(control,workspace,this,webLink);
        var profileKey = webLink ? "web:" + workspace : workspace;
        if (ask) page.RequestedUrl = AskAddress;
        pages[id] = page;
        Task<CoreWebView2Environment>? pending = null;
        try
        {
            if (ask)
            {
                // Let input queued by the shell run before native window creation.
                await System.Windows.Threading.Dispatcher.Yield(System.Windows.Threading.DispatcherPriority.Background);
                cancellation.ThrowIfCancellationRequested();
            }
            Children.Add(control); SetZIndex(control,10);
            environments.TryGetValue(profileKey,out pending);
            if (pending is null)
            {
                string profile=Path.Combine(LiveSignInCheck && UseSavedBrowserProfileForCheck ? StationServices.StateDirectory : directory,webLink ? "web-profiles" : "workspace-profiles",workspace);
                environments[profileKey] = pending = isolated && TestEnvironmentFactory is not null ? TestEnvironmentFactory(profile) : CoreWebView2Environment.CreateAsync(null,profile);
            }
            var environment = await pending.WaitAsync(cancellation);
            cancellation.ThrowIfCancellationRequested();
            await page.WebView.EnsureCoreWebView2Async(environment);
            cancellation.ThrowIfCancellationRequested();
            control.Visibility=Visibility.Collapsed;control.IsHitTestVisible=true;
            var core = page.Core;
            core.Settings.IsStatusBarEnabled=false;
            // Only the local shell can call native code. Remote documents, including
            // the first-party Plexus login form, have no Station message bridge.
            core.Settings.IsWebMessageEnabled = false;
            core.Settings.AreHostObjectsAllowed = false;
            if (isolated && TestAccountPages) InterceptAccountPages(core);
            WireShortcuts(control,true,() => page.Owner);
            if (isolated) core.SetVirtualHostNameToFolderMapping("station-check.invalid",Path.Combine(directory,"fixture"),CoreWebView2HostResourceAccessKind.DenyCors);
            if (isolated && TestAskStartup) StationAskStartupChecks.Intercept(core);
            core.NavigationStarting += (_, e) =>
            {
                page.NavigationId = e.NavigationId;
                if(!e.IsRedirected)
                {
                    page.FaviconRevision++;page.Favicon=null;
                    if(!page.HandoffActive)page.Owner.Send(new {type="browser.state",id,workspace,favicon=(string?)null});
                }
                if (Uri.TryCreate(e.Uri,UriKind.Absolute,out var tracingUri)) SignInTrace?.Invoke("Navigation " + e.NavigationId + " " + tracingUri.GetLeftPart(UriPartial.Path));
                if (e.Uri == "about:blank") return;
                try
                {
                    var uri = page.Validate(e.Uri);
                    if (!page.WebLink && !page.SharedSession && page.RequestedUrl == AskAddress && uri.GetLeftPart(UriPartial.Path) == "https://my.parallax.link/auth/nexus" && uri.Query == "?surface=station")
                    {
                        e.Cancel = true;
                        page.Owner.Send(new { type = "ask.connect", workspace });
                        return;
                    }
                    if (page.RequiresBrowser(uri) && !(page.SharedSession && IsSilentSignInRoute(uri))) { e.Cancel = true; page.Owner.RequireAuthentication(page,id,uri); return; }
                    page.Checking = true; control.Visibility = Visibility.Collapsed;
                }
                catch { e.Cancel = true; }
            };
            core.LaunchingExternalUriScheme += (_, e) => e.Cancel = true;
            core.SourceChanged += (_, _) => { if(!page.HandoffActive) page.Owner.Send(new { type = "browser.state", id, workspace, url = core.Source, canGoBack = core.CanGoBack, canGoForward = core.CanGoForward }); };
            core.HistoryChanged += (_, _) => page.Owner.Send(new { type = "browser.state",id,workspace,canGoBack = core.CanGoBack,canGoForward = core.CanGoForward });
            core.FaviconChanged += async (_, _) => await UpdateFavicon(page,id);
            core.DocumentTitleChanged += (_, _) => { if(!page.HandoffActive)page.Owner.Send(new { type = "browser.state", id, workspace, title = core.DocumentTitle }); };
            core.NavigationCompleted += async (_, e) =>
            {
                SignInTrace?.Invoke("Completed " + e.NavigationId + " success=" + e.IsSuccess + " status=" + e.HttpStatusCode + " error=" + e.WebErrorStatus);
                if (e.NavigationId != page.NavigationId) return;
                page.RequestBody?.Dispose(); page.RequestBody = null;
                if (page.AuthenticationRequired) return;
                if (Uri.TryCreate(core.Source,UriKind.Absolute,out var completedUri) &&
                    completedUri.Scheme is "http" or "https" && !page.IsAppLogin(core.Source) && (e.HttpStatusCode is 401 or 403 || (e.IsSuccess && page.RequiresBrowser(completedUri))))
                {
                    page.Owner.RequireAuthentication(page,id,completedUri);
                    return;
                }
                try
                {
                    // Keep the surface hidden until a credential form has been ruled out.
                    if (e.IsSuccess && core.Source != "about:blank" && !page.IsAppLogin(core.Source) && await core.ExecuteScriptAsync("!!document.querySelector('input[type=password]')") == "true")
                    { page.Owner.RequireAuthentication(page,id,page.Validate(core.Source)); return; }
                    // Older Ask deployments expose the task API but only a single-request UI.
                    // Install the same chat client in that page, without a native message handler.
                    if (!page.WebLink && e.IsSuccess && core.Source == AskAddress && e.NavigationId == page.NavigationId)
                    {
                        var script = await File.ReadAllTextAsync(Path.Combine(AppContext.BaseDirectory,"Assets","Shell","ask-chat.js"));
                        await core.ExecuteScriptAsync("if (location.href === '" + AskAddress + "' && !document.getElementById('parallax-chat')) {" + script + "\n}");
                    }
                }
                catch (Exception) { if (page.Owner.disposed) return; }
                if (e.NavigationId != page.NavigationId || page.AuthenticationRequired) return;
                _ = UpdateFavicon(page,id);
                page.Checking = false;
                if (!page.Owner.overlayVisible && ReferenceEquals(page.Owner.activePage,page)) control.Visibility = Visibility.Visible;
                page.Owner.Send(new { type = "browser.state",id,workspace,loading = false,error = e.IsSuccess ? null : e.WebErrorStatus.ToString() });
            };
            core.WindowCloseRequested += (_, _) => Dispatcher.BeginInvoke(new Action(() => { page.Owner.Send(new { type = "browser.closed",id,workspace }); page.Owner.Children.Remove(control); page.WebView.Dispose(); page.Owner.pages.Remove(id); }));
            core.NewWindowRequested += async (_, e) =>
            {
                using var deferral = e.GetDeferral(); e.Handled = true;
                if (workspace != page.Owner.Runtime.ContextKey) return;
                try
                {
                    if (e.Uri != "about:blank")
                    {
                        var target = page.Validate(e.Uri);
                        if (page.RequiresBrowser(target)) { await page.Owner.OpenExternal(target); return; }
                    }
                    string popupId = Guid.NewGuid().ToString("N"); var popup = await page.Owner.CreatePage(popupId,workspace,webLink:page.WebLink); popup.RequestedUrl = e.Uri;
                    e.NewWindow = popup.Core;
                    page.Owner.Send(new { type = "browser.opened",id = popupId,workspace,webLink = page.WebLink,title = "New tab",url = e.Uri });
                }
                catch (Exception error) { page.Owner.Send(new { type = "notice",message = error.Message }); }
            };
            return page;
        }
        catch
        {
            if (pending is not null && (pending.IsFaulted || pending.IsCanceled) && environments.TryGetValue(profileKey,out var cached) && ReferenceEquals(cached,pending)) environments.Remove(profileKey);
            if (pages.TryGetValue(id,out var current) && current == page) RemovePage(id,page);
            throw;
        }
    }
    public void Dispose()
    {
        if (disposed) return;
        StopSharing();
        disposed = true;
        foreach (var pending in openingAsk.Values.ToArray()) pending.Cancellation.Cancel();
        Runtime.Dispose();
        foreach (var page in pages.Values)
        {
            page.AuthCancellation?.Cancel();
            page.WebView.Dispose();
        }
        pages.Clear();
        Browser.Dispose();
        ready.TrySetCanceled();
    }
    private sealed class RemoteView(FrameworkElement control,string workspace,StationWebHost owner,bool webLink)
    {
        public bool WebLink { get; } = webLink;
        public Uri Validate(string address) => WebLink ? StationLinks.WebAddress(address) : StationServices.ValidateWebAddress(address);
        public bool IsAppLogin(string address) => !WebLink && (
            (RequestedUrl == PlexusSignIn && address is PlexusSignIn or "https://plexus.team/login")
            || (SharedSession && RequestedUrl is PlexusOAuth or UnravelOAuth && address == RequestedUrl + "/confirm"));
        public bool RequiresBrowser(Uri uri) => (StationServices.IsAuthenticationAddress(uri) && !IsAppLogin(uri.AbsoluteUri))
            || (WebLink && uri.Host == "remotedesktop.google.com");
        public FrameworkElement Control { get; } = control;
        public IWebView2 WebView { get; } = (IWebView2)control;
        public CoreWebView2 Core => WebView.CoreWebView2;
        public string Workspace { get; } = workspace;
        public StationWebHost Owner = owner;
        public MemoryStream? RequestBody;
        public CancellationTokenSource? AuthCancellation;
        public bool HandoffActive;
        public string? Favicon;
        public int FaviconRevision;
        public ulong NavigationId;
        public bool FailedAsk, FocusOnShow, AuthenticationRequired, SharedSession, Checking = true;
        public string RequestedUrl = "https://example.com/";
    }
}
