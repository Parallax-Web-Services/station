using System.Diagnostics;
using System.IO;
using System.Net;
using System.Net.Http;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Windows.Input;
using Microsoft.Web.WebView2.Core;

namespace Parallax.Station;

internal static class WebShellChecks
{
    // Pure checks. These never capture a display or send real Windows input.
    private static void CheckDesktopControl()
    {
        var click=new DesktopViewHost.DesktopControl.InputFocus(1,2,1000);
        if (!click.Matches(1,1000) || !click.Matches(2,1100) || !click.Matches(2,2000) ||
            click.Matches(1,2000) || click.Matches(0,2000) ||
            new DesktopViewHost.DesktopControl.InputFocus(1,2,1000).Matches(3,1100) ||
            new DesktopViewHost.DesktopControl.InputFocus(1,2,1000).Matches(2,1501) ||
            new DesktopViewHost.DesktopControl.InputFocus(1,0,1000).Matches(2,1100))
            throw new InvalidOperationException("Held input did not stay on the intended window.");

        static ServiceNetworkException Network(HttpRequestError error) =>
            new("station.invalid",new HttpRequestException(error,"Synthetic network error"));
        if (!StationWebHost.TransientHeartbeat(Network(HttpRequestError.ConnectionError)) ||
            !StationWebHost.TransientHeartbeat(new ServiceRequestException(503,"Unavailable")) ||
            StationWebHost.TransientHeartbeat(Network(HttpRequestError.SecureConnectionError)) ||
            StationWebHost.TransientHeartbeat(new ServiceAccessException("Access expired",401)) ||
            StationWebHost.TransientHeartbeat(new ServiceRequestException(409,"Replaced")) ||
            StationWebHost.TransientHeartbeat(new InvalidOperationException("Unexpected response")))
            throw new InvalidOperationException("Station could not distinguish a transient heartbeat failure.");
    }

    public static async Task Run(MainWindow window,string output)
    {
        var host = window.WebHost!;
        if (System.Windows.Application.Current is App { Kontakt: not null })
            throw new InvalidOperationException("A check created a Kontakt manager.");
        foreach (var unavailable in new[] { "{}", "{\"station_sign_in\":{\"available\":false,\"nexus_origin\":\"https://my.parallaxweb.services\"}}", "{\"station_sign_in\":{\"available\":true,\"nexus_origin\":\"https://untrusted.example\"}}" })
            if (StationRuntime.AdvertisesSharedSignIn(JsonSerializer.Deserialize<JsonElement>(unavailable))) throw new InvalidOperationException("Shared sign-in attempted without an advertised trusted capability.");
        if (!StationRuntime.AdvertisesSharedSignIn(JsonSerializer.Deserialize<JsonElement>("{\"station_sign_in\":{\"available\":true,\"nexus_origin\":\"https://my.parallaxweb.services\"}}"))) throw new InvalidOperationException("Advertised shared sign-in was ignored.");
        bool contractFixture = File.Exists(Path.Combine(output,"project-hierarchy-contract.json"));
        if (contractFixture)
        {
            var api = new SlipstreamClient("https://station-contract.invalid",new FixtureApi(output,startupFailures:2)); api.Authenticate("synthetic-ui-contract-token"); host.Runtime.SetTestClient(api);
        }
        if (contractFixture)
        {
            using var compatibility = new StationRuntime(Path.Combine(output,"legacy-project-contract"));
            var legacy = new SlipstreamClient("https://station-contract.invalid",new FixtureApi(output,legacyProject:true)); legacy.Authenticate("synthetic-legacy-contract-token"); compatibility.SetTestClient(legacy);
            await compatibility.Bootstrap();
            var result = (JsonElement)await compatibility.Call("project.tree",JsonSerializer.SerializeToElement(new { workspace = compatibility.Workspace!.Key,id = 1 }));
            if (result.GetProperty("tasks").GetArrayLength() != 1 || result.GetProperty("capabilities").GetProperty("task_creation").GetBoolean()) throw new InvalidOperationException("Existing service workstream tasks were not exposed as read-only project navigation.");
            bool rejected = false;
            try { await compatibility.Call("project.tree",JsonSerializer.SerializeToElement(new { workspace = "unauthorized-organization",id = 1 })); }
            catch (ServiceAccessException) { rejected = true; }
            if (!rejected) throw new InvalidOperationException("Project navigation accepted an unauthorized organization.");
        }
        await host.Ready.WaitAsync(TimeSpan.FromSeconds(35));
        await BrowserContractChecks.Run();
        await PackagedBrowserChecks.Run(output);
        await ChatProviderChecks.Run(window);
        if(host.Browser.CoreWebView2.Settings.IsStatusBarEnabled)throw new InvalidOperationException("The shell still exposes the browser link-status footer.");
        async Task<string> Script(string source) => await host.Browser.ExecuteScriptAsync(source);
        async Task<JsonElement> Rpc(string method,object? parameters = null)
        {
            string key = Guid.NewGuid().ToString("N");
            await Script($"window.__check=window.__check||{{}};window.station.call({JsonSerializer.Serialize(method)},{JsonSerializer.Serialize(parameters ?? new { })}).then(data=>window.__check[{JsonSerializer.Serialize(key)}]={{ok:true,data}},error=>window.__check[{JsonSerializer.Serialize(key)}]={{ok:false,error:error.message}})");
            for (int attempt = 0; attempt < 300; attempt++)
            {
                string result = await Script($"window.__check[{JsonSerializer.Serialize(key)}]||null");
                if (result != "null")
                {
                    using var parsed = JsonDocument.Parse(result); var value = parsed.RootElement;
                    if (!value.GetProperty("ok").GetBoolean()) throw new InvalidOperationException(value.GetProperty("error").GetString());
                    return value.GetProperty("data").Clone();
                }
                await Task.Delay(100);
            }
            throw new TimeoutException("Shell RPC timed out: " + method);
        }
        async Task Wait(string expression,string failure)
        {
            for (int attempt = 0; attempt < 250; attempt++) { if (await Script(expression) == "true") return; await Task.Delay(100); }
            File.WriteAllText(Path.Combine(output,"shell-failure-state.json"),await Script("JSON.stringify({tree:document.querySelector('.project-tree')?.innerText,buttons:[...document.querySelectorAll('.project-tree button')].map(button=>({label:button.getAttribute('aria-label'),text:button.textContent,svg:button.querySelector('svg')?.getAttribute('class')})),notice:document.querySelector('.station-notice')?.innerText,expanded:localStorage.getItem('station.expanded')})"));
            using (var capture = File.Create(Path.Combine(output,"shell-failure.png"))) await host.Browser.CoreWebView2.CapturePreviewAsync(CoreWebView2CapturePreviewImageFormat.Png,capture);
            throw new InvalidOperationException(failure);
        }
        async Task Click(string selector,string text)
        {
            await Wait($"[...document.querySelectorAll({JsonSerializer.Serialize(selector)})].some(button=>button.textContent.trim()==={JsonSerializer.Serialize(text)})","Missing web control: " + text);
            await Script($"[...document.querySelectorAll({JsonSerializer.Serialize(selector)})].find(button=>button.textContent.trim()==={JsonSerializer.Serialize(text)}).click()");
        }
        async Task Capture(string name)
        { await Task.Delay(250); using var file = File.Create(Path.Combine(output,name + ".png")); await host.Browser.CoreWebView2.CapturePreviewAsync(CoreWebView2CapturePreviewImageFormat.Png,file); }
        await Wait("!!document.querySelector('.station-brand')","React Station shell did not mount.");
        if (await Script("!!document.querySelector('meta[name=parallax-router]')") == "true")
        {
            await Script("""
                {
                    const worker = new Worker('/parallax-router/worker.js', {type:'module'});
                    worker.onmessage = ({data}) => {
                        if(data.id === 1) {
                            window.routerCheck = data;
                            worker.postMessage({id:2,text:'Do something with it.'});
                        } else { window.routerFallback = data; worker.terminate(); }
                    };
                    worker.onerror = () => { window.routerCheck = {status:'unavailable'}; worker.terminate(); };
                    worker.postMessage({id:1, text:'This thing crashes every time I click the blue button.'});
                }
                """);
            await Wait("!!window.routerCheck","The packaged Parallax Router did not respond.");
            var prediction = await Script("window.routerCheck");
            File.WriteAllText(Path.Combine(output,"router.json"),prediction);
            if (await Script("window.routerCheck.task === 'code' && window.routerCheck.model === 'slipstream-v1'") != "true")
                throw new InvalidOperationException("The local Slipstream classifier failed the crash prompt.");
            await Wait("window.routerFallback?.task === 'general' && window.routerFallback.abstained && typeof window.parallaxRanker?.rank === 'function'",
                "The packaged router did not defer an unclear request to the generalist.");
        }
        if(contractFixture)
        {
            await Wait("!!document.querySelector('.connection-status')","An unavailable startup connection was not handled as offline.");
            await Click(".connection-status button","Retry connection");
            await Wait("!document.querySelector('.connection-status') && document.querySelector('.station-statusbar').textContent.includes('Connected workspace')","Startup recovery did not reuse the saved connection.");
        }
        await Wait("!document.querySelector('.station-sidebar [data-product],.sidebar-apps,.home-page .kontakt-service') && document.querySelectorAll('.home-app-grid button').length===7 && [...document.querySelectorAll('.home-app-grid img')].every(image => image.naturalWidth>0)","Applications were not directly accessible on Home.");
        await Script("document.querySelector('.station-brand-launcher .parallax-launcher-trigger').click()");
        await Wait("document.querySelectorAll('[role=dialog] .parallax-launcher-card').length===7","The shared web app switcher did not open from the sidebar header.");
        if(contractFixture)
        {
            await host.Browser.CoreWebView2.CallDevToolsProtocolMethodAsync("Input.insertText","{\"text\":\"Slipstream\"}");
            await Wait("document.querySelectorAll('[role=dialog] .parallax-launcher-card').length===1","Header switcher search did not filter applications.");
            await Script("document.querySelector('[role=dialog] [data-product=slipstream] a').click()");
            await Wait("!document.querySelector('[role=dialog]') && !!document.querySelector('.tab-pane.active .slipstream-workspace')","Choosing a header switcher app did not close the dialog and open its Station surface.");
            await Click(".primary-nav button","HomeCtrl K");
        }
        else
        {
            await Script("document.querySelector('[role=dialog] .parallax-launcher-close').click()");
            await Wait("!document.querySelector('[role=dialog]')","The header switcher did not close.");
        }
        await Capture("shell-home");
        await Rpc("browser.preferences.save",new { linkMode="external" });
        int modePages=host.BrowserPageCount;
        var externalPreference=await Rpc("browser.open",new { url="https://station-check.invalid/station-test.html" });
        if(!externalPreference.GetProperty("external").GetBoolean() || host.BrowserPageCount!=modePages)throw new InvalidOperationException("The default-browser preference was ignored.");
        await Rpc("browser.preferences.save",new { linkMode="station" });
        if(contractFixture)
        {
            await Click(".home-app-grid button","SLIPSTREAM");
            await Wait("!!document.querySelector('.tab-pane.active .slipstream-workspace')","Slipstream opened a website instead of its connected operational surface.");
            await Wait("!!document.querySelector('.slipstream-workspace [aria-label=\"SLIPSTREAM workstreams\"] .work-card')","Slipstream did not load the existing workstream connection.");
            if(host.BrowserPageCount!=0)throw new InvalidOperationException("Opening connected Slipstream required a separate browser login.");
            await Click(".primary-nav button","HomeCtrl K");
        }
        await Click(".home-apps .section-heading button","Browse tools");
        await Wait("document.querySelectorAll('.tab-pane.active .parallax-launcher-card').length===7","The Home tools grid did not render.");
        await Wait("!document.querySelector('[data-product=nexus]')","Nexus appeared without opting into SaaS administration.");
        await Capture("shell-apps");
        await Wait("document.querySelector('[data-product=unravel] a')?.href==='https://unravel.tools/dashboard' && document.querySelector('[data-product=unravel] img')?.naturalWidth>0","Unravel app entry or its existing logo was not packaged.");
        if (contractFixture)
        {
            await Click(".sidebar-tools button","Settings");
            await Script("document.querySelector('[aria-label=\"Show NEXUS for SaaS administration\"]').click()");
            await Wait("document.querySelector('[data-product=nexus]')!==null","Opting into SaaS administration did not expose Nexus.");
            await Script("document.querySelector('[aria-label=\"Show NEXUS for SaaS administration\"]').click()");
            await Wait("document.querySelector('[data-product=nexus]')===null","Turning off optional Nexus did not hide it.");
            await Click(".primary-nav button","HomeCtrl K");
        }
        await Script("document.querySelector('.tab-pane.active .parallax-launcher-search input').focus()");
        await host.Browser.CoreWebView2.CallDevToolsProtocolMethodAsync("Input.insertText","{\"text\":\"Quark\"}");
        await Wait("document.querySelectorAll('.tab-pane.active .parallax-launcher-card').length===1","App grid search failed.");
        await Click(".primary-nav button","Integrations");
        await Wait("!!document.querySelector('.tab-pane.active .integrations-page .kontakt-service') && !document.querySelector('.home-page .kontakt-service')","Kontakt must live in Integrations.");
        await Click(".primary-nav button","HomeCtrl K");
        await Wait("document.querySelector('.tab-pane.active .parallax-launcher-search input').value==='Quark'","Returning to Home lost the tools search.");
        await Click(".home-apps .section-heading button","Show apps");
        await Click(".sidebar-tools button","TerminalLocal");
        await Wait("!!document.querySelector('.terminal-view.active .xterm')","Web terminal did not open.");
        await Wait("document.querySelector('.tab-pane.active .terminal-session-tabs img')?.naturalWidth>0 && getComputedStyle(document.querySelector('.tab-pane.active .terminal-sessions')).backgroundColor==='rgb(48, 10, 36)'","Ubuntu terminal logo or color scheme did not render.");
        var sessions = await Rpc("terminal.list");
        if (sessions.GetArrayLength() != 1 || sessions[0].GetProperty("shell").GetString() != "wsl") throw new InvalidOperationException("Terminal did not default to one WSL session.");
        string first = sessions[0].GetProperty("id").GetString()!; int process = sessions[0].GetProperty("processId").GetInt32();
        async Task Input(string text,string? id = null) => await Rpc("terminal.input",new { id = id ?? first,data = text });
        async Task Screen(string needle,string? id = null) => await Wait($"window.station.readTerminal({JsonSerializer.Serialize(id ?? first)}).includes({JsonSerializer.Serialize(needle)})","Terminal did not display: " + needle);
        await Input("printf 'WEB_KERNEL=%s\\n' \"$(uname -s)\"; test -t 0 && printf 'WEB_TTY_%s\\n' OK\r");
        await Screen("WEB_KERNEL=Linux"); await Screen("WEB_TTY_OK");
        await Input("read -rs -p \"$(printf WEB_%s_READY SECRET)\" STATION_SECRET; printf '\\nWEB_SECRET_%s\\n' DONE; unset STATION_SECRET\r");
        await Screen("WEB_SECRET_READY"); await Input("web-synthetic-secret-42\r"); await Screen("WEB_SECRET_DONE");
        if (await Script($"window.station.readTerminal('{first}').includes('web-synthetic-secret-42')") != "false") throw new InvalidOperationException("The no-echo secret was displayed.");
        await Input("sleep 30\r"); await Task.Delay(200); await Input("\u0003"); await Input("printf 'WEB_INTERRUPT_%s\\n' OK\r"); await Screen("WEB_INTERRUPT_OK");
        string fixture = Path.Combine(output,"fixture").Replace("'","'\\''");
        await Input("cd -- \"$(wslpath -u '" + fixture + "')\"\r");
        await Click(".terminal-toolbar button","New terminal");
        await Wait("document.querySelectorAll('.terminal-session-tabs>div:not(.terminal-actions)').length===2","Second terminal session was not presented in React.");
        sessions = await Rpc("terminal.list"); string second = sessions[1].GetProperty("id").GetString()!;
        await Input("printf 'WEB_SECOND_%s\\n' OK\r",second); await Screen("WEB_SECOND_OK",second);
        await Input("test -f station-proof.txt && printf 'WEB_CWD_%s\\n' PRESERVED\r"); await Screen("WEB_CWD_PRESERVED");
        if (sessions[1].GetProperty("processId").GetInt32() == process) throw new InvalidOperationException("Terminal sessions share one process.");
        await Wait("document.querySelector('.terminal-page .forward-toggle')?.textContent==='Forward to Shuttle' && !document.querySelector('.terminal-page .forward-status')","Terminal forwarding must start off and require an explicit action.");
        var firstBinding = host.Runtime.BindTerminal(first);
        var secondBinding = host.Runtime.BindTerminal(second);
        if (!host.Runtime.IsCurrentTerminal(firstBinding) ||
            host.Runtime.IsCurrentTerminal(firstBinding with { Workspace="other" }) ||
            host.Runtime.IsCurrentTerminal(firstBinding with { Generation=firstBinding.Generation+1 }) ||
            host.Runtime.IsCurrentTerminal(firstBinding with { Session=secondBinding.Session }))
            throw new InvalidOperationException("A terminal sharing binding changed its shell or workspace.");
        await Script("document.querySelector('[aria-label=\"Close terminal 2\"]').parentElement.dispatchEvent(new MouseEvent('auxclick',{button:1,bubbles:true,cancelable:true}))");
        await Wait("document.querySelectorAll('.terminal-session-tabs>div:not(.terminal-actions)').length===1","Closing a terminal did not update React.");
        if (host.Runtime.IsCurrentTerminal(secondBinding) || !host.Runtime.IsCurrentTerminal(firstBinding))
            throw new InvalidOperationException("A closed terminal retained its sharing binding.");
        await Script("document.querySelector('[role=switch][aria-label=\"Use WSL\"]').click()");
        await Wait("document.querySelector('[role=switch][aria-label=\"Use WSL\"]').getAttribute('aria-checked')==='false' && document.querySelectorAll('.terminal-session-tabs>div').length===2","WSL toggle did not open or select a Windows session.");
        var toggled = await Rpc("terminal.list"); string windowsSession = toggled.EnumerateArray().Single(session => session.GetProperty("shell").GetString() == "cmd").GetProperty("id").GetString()!;
        await Input("echo WEB_CMD_%OS%\r",windowsSession); await Screen("WEB_CMD_Windows_NT",windowsSession);
        await Script("document.querySelector('[role=switch][aria-label=\"Use WSL\"]').click()");
        await Wait("document.querySelector('[role=switch][aria-label=\"Use WSL\"]').getAttribute('aria-checked')==='true'","WSL toggle did not return to the existing WSL session.");
        if ((await Rpc("terminal.list")).GetArrayLength() != 2) throw new InvalidOperationException("Toggling WSL restarted or duplicated an existing session.");
        await Script("document.querySelector('[aria-label=\"Close terminal 2\"]').click()");
        await Wait("document.querySelectorAll('.terminal-session-tabs>div').length===1","Closing the Windows profile session failed.");
        await Capture("shell-terminal");
        var sizeJson = await Script($"window.station.terminalSize('{first}')"); using var sizeDoc = JsonDocument.Parse(sizeJson);
        string dimensions = sizeDoc.RootElement.GetProperty("rows").GetInt32() + " " + sizeDoc.RootElement.GetProperty("columns").GetInt32();
        await Input("printf 'WEB_SIZE=%s\\n' \"$(stty size)\"\r"); await Screen("WEB_SIZE=" + dimensions);
        await Script("(()=>{const select=document.querySelector('[aria-label=\"Terminal shell profile\"]');select.value='powershell';select.dispatchEvent(new Event('change',{bubbles:true}));})()");
        await Wait("document.querySelector('[aria-label=\"Terminal shell profile\"]').value==='powershell' && document.querySelectorAll('.terminal-session-tabs>div').length===2","Selecting PowerShell did not create a separate terminal session.");
        var powerShellInfo = (await Rpc("terminal.list")).EnumerateArray().Single(session => session.GetProperty("shell").GetString() == "powershell");
        string powerShellSession = powerShellInfo.GetProperty("id").GetString()!;
        int powerShellProcess = powerShellInfo.GetProperty("processId").GetInt32();
        string powerShellName = powerShellInfo.GetProperty("displayName").GetString()!;
        using (var nativePowerShell = Process.GetProcessById(powerShellProcess))
            if (nativePowerShell.ProcessName != (powerShellName == "PowerShell 7" ? "pwsh" : "powershell")) throw new InvalidOperationException("PowerShell did not launch the selected native executable.");
        await Input("$StationProof = 41; Write-Output ('WEB_POWERSHELL_' + $PSVersionTable.PSVersion.Major); Write-Output ('WEB_PS_STATE_' + ($StationProof + 1)); Write-Output ('WEB_PS_HISTORY_' + (Get-PSReadLineOption).HistorySaveStyle)\r",powerShellSession);
        await Screen(powerShellName == "PowerShell 7" ? "WEB_POWERSHELL_7" : "WEB_POWERSHELL_5",powerShellSession);
        await Screen("WEB_PS_STATE_42",powerShellSession); await Screen("WEB_PS_HISTORY_SaveNothing",powerShellSession);
        await Script("document.querySelector('[role=switch][aria-label=\"Use WSL\"]').click()");
        await Wait("document.querySelector('[aria-label=\"Terminal shell profile\"]').value==='wsl'","WSL toggle did not return from PowerShell to the existing Ubuntu session.");
        await Script("document.querySelector('[role=switch][aria-label=\"Use WSL\"]').click()");
        await Wait("document.querySelector('[aria-label=\"Terminal shell profile\"]').value==='powershell'","WSL toggle did not remember the selected Windows PowerShell profile.");
        if ((await Rpc("terminal.list")).GetArrayLength()!=2) throw new InvalidOperationException("Switching between WSL and PowerShell duplicated sessions.");
        await Capture("shell-terminal-powershell");
        await Script("document.querySelector('.new-terminal-tab').click()");
        await Wait("document.querySelector('.station-tab.selected').innerText.trim()==='Terminal 2' && !!document.querySelector('.tab-pane.active .xterm')","Title bar did not create a separate terminal tab.");
        var independent = (await Rpc("terminal.list")).EnumerateArray().Single(t => t.GetProperty("tabId").GetString()!=powerShellInfo.GetProperty("tabId").GetString());
        string independentId = independent.GetProperty("id").GetString()!;
        if (independent.GetProperty("shell").GetString()!="powershell" || independent.GetProperty("processId").GetInt32()==powerShellProcess)
            throw new InvalidOperationException("New terminal tab did not start its own process in the current profile.");
        await Input("Write-Output ('WEB_INDEPENDENT_' + (2+3))\r",independentId);
        await Screen("WEB_INDEPENDENT_5",independentId);
        await TitleBarChecks.Run(window,output);
        await Script("document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'Tab',ctrlKey:true,bubbles:true,cancelable:true}))");
        await Wait("!!document.querySelector('.tab-pane.active .home-page')","Ctrl+Tab failed to wrap to Home.");
        await Script("document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'Tab',ctrlKey:true,shiftKey:true,bubbles:true,cancelable:true}))");
        await Wait("document.querySelector('.station-tab.selected').innerText.trim()==='Terminal 2'","Ctrl+Shift+Tab failed to wrap to the last tab.");
        if (contractFixture)
        {
            await Click(".primary-nav button","HomeCtrl K");
            await Wait("[...document.querySelectorAll('.tree-label')].some(button=>button.textContent==='First project')","Authorized projects did not appear in the React sidebar.");
            await Script("{const button=document.querySelector('[aria-label=\"Expand First project\"]');if(!button.querySelector('.rotated'))button.click();}");
            await Wait("!![...document.querySelectorAll('.tree-expander')].find(button=>button.getAttribute('aria-label')?.endsWith('Parent task'))","Parent task did not load.");
            if (await Script("!!document.querySelector('.tab-pane.active .home-intro')") != "true") throw new InvalidOperationException("Expanding projects unexpectedly opened a details tab.");
            await Script("{const button=[...document.querySelectorAll('.tree-expander')].find(button=>button.getAttribute('aria-label')?.endsWith('Parent task'));if(!button.querySelector('.rotated'))button.click();}");
            await Wait("!![...document.querySelectorAll('.tree-expander')].find(button=>button.getAttribute('aria-label')?.endsWith('Child task'))","Child task did not nest.");
            await Script("{const button=[...document.querySelectorAll('.tree-expander')].find(button=>button.getAttribute('aria-label')?.endsWith('Child task'));if(!button.querySelector('.rotated'))button.click();}");
            await Click(".tree-label","Nested subtask");
            await Wait("document.querySelector('.tab-pane.active h1')?.textContent==='Nested subtask'","Nested task selection did not open its details.");
            await Capture("shell-project");
            await Click(".primary-nav button","HomeCtrl K");
            await Wait("!!document.querySelector('.tab-pane.active .work-card')","Service workstreams did not appear on Home.");
            await Script("document.querySelector('.tab-pane.active .work-card').click()");
            await Wait("document.querySelector('.tab-pane.active .messages')?.textContent.includes('Inspect the project; wait for human approval.')===true","Agent conversation did not render from the service contract.");
            await Capture("shell-workstream");
            await Click(".tab-pane.active .decision-buttons button","Review approval");
            await Wait("!!document.querySelector('[role=dialog]')","Human decision did not open in React.");
            await Click("[role=dialog] button","Cancel");
        }
        StationSharingConsentChecks.Run();
        CheckDesktopControl();
        await AgentMonitorChecks.Run();
        AndroidRemoteChecks.Run();
        await Click(".sidebar-tools button","Remote desktop");
        await Wait("!!document.querySelector('.tab-pane.active .remote-desktop')", "Remote desktop did not open.");
        int remotePages = host.BrowserPageCount, remoteLinks = host.ExternalNavigations.Count;
        async Task RejectRemote(string method, object parameters, string reason)
        {
            try { await Rpc(method, parameters); }
            catch (InvalidOperationException error) when (error.Message.Contains(reason, StringComparison.Ordinal)) { return; }
            throw new InvalidOperationException("Station accepted an invalid remote desktop request.");
        }
        const string targetId = "0fc7b291-227c-44a6-8bf2-ad6f2059aeee";
        var config = await Rpc("local.mcp", new { workspace=host.Runtime.ContextKey, provider="codex", id=targetId, mode="queue" });
        using (var jsonConfig = JsonDocument.Parse(config.GetProperty("text").GetString()!))
        {
            var mcpArgs = jsonConfig.RootElement.GetProperty("mcpServers").GetProperty("station-codex-0fc7b291")
                .GetProperty("args").EnumerateArray().Select(x=>x.GetString()).ToArray();
            if (mcpArgs.Length != 8 || mcpArgs[5] != "mcp" || mcpArgs[6] != "codex" || mcpArgs[7] != targetId ||
                mcpArgs.Contains("--allow-send")) throw new InvalidOperationException("MCP template must bind one read-only session.");
        }
        await RejectRemote("local.mcp", new { workspace=host.Runtime.ContextKey, provider="codex", id=targetId+" --allow-send", mode="read" }, "valid session");
        await RejectRemote("local.mcp", new { workspace=host.Runtime.ContextKey, provider="claude", id="1234abcd", mode="queue" }, "valid session");
        await RejectRemote("local.sessions", new { workspace=host.Runtime.ContextKey }, "isolated mode");
        await RejectRemote("desktop.access", new { workspace = "other-workspace" }, "workspace changed");
        await RejectRemote("desktop.launch", new { workspace = host.Runtime.ContextKey }, "Unknown remote desktop action");
        await RejectRemote("desktop.host.enable", new { workspace = host.Runtime.ContextKey }, "Sign in to Station");
        await RejectRemote("desktop.host.enable", new { workspace = host.Runtime.ContextKey, terminalId = first }, "Sign in to Station");
        await RejectRemote("desktop.host.terminalCheck", new { workspace = host.Runtime.ContextKey }, "Enable sharing");
        await RejectRemote("desktop.host.terminalInput", new { workspace = host.Runtime.ContextKey }, "Enable sharing");
        await RejectRemote("desktop.host.frame", new { workspace = host.Runtime.ContextKey }, "Enable sharing");
        await RejectRemote("desktop.host.input", new { workspace = host.Runtime.ContextKey }, "Enable sharing");
        string[] destinations = { "https://remotedesktop.google.com/access", "https://remotedesktop.google.com/support" };
        await RejectRemote("desktop.access", new { workspace = host.Runtime.ContextKey, client = StationBrowser.Parallax }, "browser changed");
        await Click(".tab-pane.active .remote-desktop button", "Open in default browser");
        await Wait("!!document.querySelector('.tab-pane.active .remote-desktop button:enabled')", "Could not open remote access.");
        await Click(".tab-pane.active .remote-desktop button", "Support in default browser");
        await Wait("!!document.querySelector('.tab-pane.active .remote-desktop button:enabled')", "Could not open support.");
        if (host.BrowserPageCount != remotePages || host.TestBrowserLaunches.Count != 0 ||
            !host.ExternalNavigations.Skip(remoteLinks).Select(u => u.AbsoluteUri).SequenceEqual(destinations))
            throw new InvalidOperationException("Unexpected remote desktop fallback.");
        await Capture("shell-remote-desktop-fallback");

        host.TestBrowserPicker = true;
        await RejectRemote("desktop.access", new { workspace = host.Runtime.ContextKey, client = StationBrowser.External, picker = false }, "browser changed");
        await Click(".primary-nav button","HomeCtrl K");
        await Click(".sidebar-tools button","Remote desktop");
        await Click(".tab-pane.active .remote-desktop button", "Choose another browser");
        await Wait("!!document.querySelector('.tab-pane.active .remote-desktop button:enabled')", "Could not request an external browser.");
        await Wait("document.querySelector('.tab-pane.active .remote-desktop').textContent.includes('Choose browser for support')", "Support still claimed to open in Station.");
        if (host.ExternalNavigations.Count != remoteLinks + 3 || host.ExternalNavigations.Last().AbsoluteUri != destinations[0])
            throw new InvalidOperationException("Choosing a browser changed the Remote Desktop destination.");

        host.TestBrowserClient = StationBrowser.Parallax;
        await RejectRemote("desktop.support", new { workspace = host.Runtime.ContextKey, client = StationBrowser.External }, "browser changed");
        await Click(".primary-nav button","HomeCtrl K");
        await Click(".sidebar-tools button","Remote desktop");
        await Click(".tab-pane.active .remote-desktop button", "Open Google Remote Desktop");
        await Wait("!!document.querySelector('.tab-pane.active .remote-desktop button:enabled')", "Station could not open access.");
        await Click(".tab-pane.active .remote-desktop button", "Share or enter a code");
        await Wait("!!document.querySelector('.tab-pane.active .remote-desktop button:enabled')", "Station could not open support.");
        if (host.BrowserPageCount != remotePages || host.ExternalNavigations.Count != remoteLinks + 3 ||
            host.TestBrowserLaunches.Count != 2)
            throw new InvalidOperationException("A packaged Station browser launch escaped its profile.");
        for (int i = 0; i < destinations.Length; i++)
        {
            var launch = host.TestBrowserLaunches[i];
            if (launch.FileName != StationBrowser.Executable || launch.UseShellExecute ||
                launch.ArgumentList.Count != 4 || launch.ArgumentList[3] != destinations[i] ||
                launch.ArgumentList[1] != "--no-first-run" || launch.ArgumentList[2] != "--no-default-browser-check" ||
                !launch.ArgumentList[0].StartsWith("--user-data-dir=") ||
                !launch.ArgumentList[0].EndsWith(Path.Combine("browser-profiles", host.Runtime.ContextKey)))
                throw new InvalidOperationException("The Station tab did not use the fixed destination and active workspace.");
        }
        await Capture("shell-remote-desktop");
        await Click(".tab-pane.active .remote-desktop button", "Open Shuttles");
        await Wait("document.querySelector('.sidebar-tools button[aria-current=page]')?.textContent==='Shuttles' && !!document.querySelector('.tab-pane.active .shuttles-page') && !document.querySelector('.shuttle-android li button')", "Shuttles did not open independently.");
        await RejectRemote("desktop.shuttles", new { workspace = "other-workspace" }, "workspace changed");
        if (contractFixture)
        {
            var records = (await Rpc("desktop.shuttles", new { workspace = host.Runtime.ContextKey })).GetProperty("shuttles");
            if (records.GetArrayLength() != 2 || records[0].EnumerateObject().Count() != 3 ||
                records[0].GetProperty("platform").GetString() != "android" || records[1].GetProperty("lastUsedAt").ValueKind != JsonValueKind.Null ||
                records.GetRawText().Contains("private-fixture"))
                throw new InvalidOperationException("Station returned unexpected Shuttle account data.");
            await Wait("document.querySelectorAll('.shuttle-signins time').length===2 && document.querySelector('.shuttle-signins').textContent.includes('Shuttle for iOS') && !document.querySelector('.shuttle-signins li button')", "Read-only Shuttle sign-ins did not render.");
        }
        else await Wait("document.querySelector('.shuttle-signins button')?.textContent==='Sign in'", "Signed-out Shuttles did not offer sign-in.");
        await Click(".shuttle-android button", "Find phone");
        await Wait("!!document.querySelector('.shuttle-android li button')", "The isolated Android fixture was missing.");
        await RejectRemote("desktop.phone", new { workspace = host.Runtime.ContextKey, id = "fixture-device" }, "selection expired");
        await Capture("shell-shuttles");
        await Click(".shuttle-android li button", "Control phone");
        await Wait("document.querySelector('.shuttle-android [role=status]')?.textContent==='Connection cancelled.' && !document.querySelector('.shuttle-android li button')", "Device cancellation did not clear the selection.");
        await Click(".shuttle-android button", "Find phone");
        await Wait("!!document.querySelector('.shuttle-android li button')", "Discovery did not recover after cancellation.");
        await Click(".sidebar-tools button", "Remote desktop");
        await Wait("!document.querySelector('.shuttles-page')", "An inactive Shuttles tab retained device choices.");
        await Click(".sidebar-tools button", "Shuttles");
        await Wait("!!document.querySelector('.tab-pane.active .shuttles-page') && document.querySelectorAll('.tab-pane[aria-label=Shuttles]').length===1 && !document.querySelector('.shuttle-android li button')", "The sidebar did not reopen a fresh Shuttles tab.");
        await Script("window.station.closeCurrent()");
        host.TestBrowserClient = StationBrowser.Preview;
        await RejectRemote("desktop.access", new { workspace = host.Runtime.ContextKey, client = StationBrowser.Parallax }, "browser changed");
        await Click(".primary-nav button","HomeCtrl K");
        await Click(".sidebar-tools button","Remote desktop");
        await Wait("document.querySelector('.tab-pane.active .remote-browser h2')?.textContent==='Chromium preview'", "A preview was mislabeled as the Parallax browser.");
        await Click(".tab-pane.active .remote-desktop button","Open Google Remote Desktop");
        await Wait("!!document.querySelector('.tab-pane.active .remote-desktop button:enabled')", "Preview browser did not open.");
        if (host.TestBrowserLaunches.Count != 3 || !host.TestBrowserLaunches.Last().ArgumentList[0].EndsWith(Path.Combine("chromium-preview-profiles",host.Runtime.ContextKey)))
            throw new InvalidOperationException("Preview and release browser profiles must stay separate.");
        await Script("document.querySelector('.tab-pane.active .remote-browser input').click()");
        await Click(".tab-pane.active .remote-desktop button","Choose browser for support");
        await Wait("!!document.querySelector('.tab-pane.active .remote-desktop button:enabled')", "The selected external browser did not open.");
        if (host.ExternalNavigations.Count != remoteLinks + 4 || host.ExternalNavigations.Last().AbsoluteUri != destinations[1] || host.TestBrowserLaunches.Count != 3)
            throw new InvalidOperationException("The explicit external browser choice was ignored.");
        await Click(".sidebar-tools button","Infrastructure");
        await Wait("!!document.querySelector('.tab-pane.active progress')","Native telemetry did not render in React.");
        await Wait("document.querySelectorAll('.tab-pane.active [data-infrastructure]').length===2 && !document.querySelector('.home-apps [aria-label=\"Open NEBULA\"]') && !document.querySelector('.home-apps [aria-label=\"Open NUCLEUS\"]')","Infrastructure services were not grouped with hardware.");
        await Wait("!!document.querySelector('.tab-pane.active .nebula-membership [aria-busy=false]')","Local Nebula inventory did not finish.");
        var inventory = await Rpc("nebula.inventory");
        foreach (var service in inventory.GetProperty("services").EnumerateArray())
        {
            var profile = service.GetProperty("identity");
            if (profile.ValueKind != JsonValueKind.Object) continue;
            var node = JsonSerializer.Serialize(profile.GetProperty("node_id").GetString()![..12]);
            await Wait($"[...document.querySelectorAll('.tab-pane.active [data-meld-service]')].some(row => row.innerText.includes({node}))",
                "A local Meld node was missing before opening the default pairing controls.");
        }
        await Capture("shell-machine");
        File.Copy(Path.Combine(AppContext.BaseDirectory,"Assets","Shell","assets","quark-102.png"),Path.Combine(output,"fixture","favicon.png"),true);
        File.WriteAllText(Path.Combine(output,"fixture","station-test.html"),"<!doctype html><title>Station isolated browser proof</title><link rel=icon type=image/png href=/favicon.png><h1>Separate app surface</h1><div style='position:fixed;left:20%;top:20%;height:10%;width:10%;background:#206ac3'></div>");
        int environmentAttempts=0;
        host.TestEnvironmentFactory=profile=>++environmentAttempts==1
            ? Task.FromCanceled<CoreWebView2Environment>(new CancellationToken(true))
            : CoreWebView2Environment.CreateAsync(null,profile);
        await Script("window.station.openBrowser('https://station-check.invalid/station-test.html','Browser proof')");
        await Wait("!!document.querySelector('.tab-pane.active .browser-region')","Browser did not open in a React tab.");
        string browserId = host.BrowserPageIds.Single();
        if(host.PageCore(browserId).Settings.IsStatusBarEnabled)throw new InvalidOperationException("An embedded app still exposes the browser link-status footer.");
        if(environmentAttempts!=2)throw new InvalidOperationException("Canceled app environment initialization was cached or not retried exactly once.");
        host.TestEnvironmentFactory=null;
        await Task.Delay(700);
        using(var overlapTimeout=new CancellationTokenSource(TimeSpan.FromSeconds(10)))
        {
            string target="https://station-check.invalid/station-test.html?overlap-proof=1";
            var appCore=host.PageCore(browserId);
            if(!await StationWebHost.NavigateAndWait(appCore,target,()=>{appCore.Navigate("about:blank");appCore.Navigate(target);},overlapTimeout.Token) || appCore.Source!=target)
                throw new InvalidOperationException("An obsolete navigation completion canceled the requested app navigation.");
        }
        // Navigation completes before WebView2 has necessarily presented the next
        // frame. Check the test page's blue square on the real composited surface.
        static bool HasMarker(System.Windows.Media.Imaging.BitmapSource bitmap, int x, int y)
        {
            var bgra = new byte[4];
            bitmap.CopyPixels(new System.Windows.Int32Rect(x, y, 1, 1), bgra, 4, 0);
            return bgra[0] > 150 && bgra[1] is > 65 and < 145 && bgra[2] < 80 && bgra[3] > 230;
        }
        var density=System.Windows.Media.VisualTreeHelper.GetDpi(host);
        var composite=new System.Windows.Media.Imaging.RenderTargetBitmap((int)Math.Round(host.ActualWidth*density.DpiScaleX),(int)Math.Round(host.ActualHeight*density.DpiScaleY),96*density.DpiScaleX,96*density.DpiScaleY,System.Windows.Media.PixelFormats.Pbgra32);
        var region = host.PageBounds(browserId);
        var painting = Stopwatch.StartNew();
        bool visible = false;
        while (!visible && painting.Elapsed < TimeSpan.FromSeconds(5))
        {
            await Task.Delay(80);
            region = host.PageBounds(browserId);
            if (!host.IsPageVisible(browserId) || region.Width < 1 || region.Height < 1) continue;
            composite.Clear();
            composite.Render(host);
            visible = HasMarker(composite, (int)((region.X + region.Width / 4) * density.DpiScaleX),
                (int)((region.Y + region.Height / 4) * density.DpiScaleY));
        }
        var encoder=new System.Windows.Media.Imaging.PngBitmapEncoder();encoder.Frames.Add(System.Windows.Media.Imaging.BitmapFrame.Create(composite));
        using(var painted=File.Create(Path.Combine(output,"shell-browser-composited.png")))encoder.Save(painted);
        if (!visible) throw new InvalidOperationException("The test page never appeared above the shell.");
        var pixel = new byte[4];
        var origin=host.PointToScreen(region.TopLeft);
        if(Math.Abs(origin.X-Math.Round(origin.X))>0.01 || Math.Abs(origin.Y-Math.Round(origin.Y))>0.01 || Math.Abs(region.Width*density.DpiScaleX-Math.Round(region.Width*density.DpiScaleX))>0.01 || Math.Abs(region.Height*density.DpiScaleY-Math.Round(region.Height*density.DpiScaleY))>0.01)
            throw new InvalidOperationException("The browser surface requires fractional-pixel image scaling.");
        composite.CopyPixels(new System.Windows.Int32Rect((int)((region.X+region.Width/2)*density.DpiScaleX),(int)((region.Y+region.Height/2)*density.DpiScaleY),1,1),pixel,4,0);
        if(pixel[0]<230 || pixel[1]<230 || pixel[2]<230 || pixel[3]<230)throw new InvalidOperationException("The loaded app pixels were covered by the shell browser surface.");
        // Exercise the screenshot operation used by Ask Parallax, including its
        // visibility checks and the data URL passed back through the native bridge.
        const string png = "data:image/png;base64,";
        var captured = (await Rpc("browser.capture", new { id = browserId })).GetProperty("image").GetString();
        if (captured == null || !captured.StartsWith(png, StringComparison.Ordinal))
            throw new InvalidOperationException("The screenshot was not a PNG data URL.");
        using(var rendered = new MemoryStream(Convert.FromBase64String(captured[png.Length..])))
        {
            var frame = System.Windows.Media.Imaging.BitmapFrame.Create(rendered,
                System.Windows.Media.Imaging.BitmapCreateOptions.None, System.Windows.Media.Imaging.BitmapCacheOption.OnLoad);
            var image = new System.Windows.Media.Imaging.FormatConvertedBitmap(frame, System.Windows.Media.PixelFormats.Bgra32, null, 0);
            if (!HasMarker(image, image.PixelWidth / 4, image.PixelHeight / 4))
                throw new InvalidOperationException("The screenshot did not contain the visible page.");
            string pageDensity=await host.PageCore(browserId).ExecuteScriptAsync("({width:innerWidth,height:innerHeight,dpr:devicePixelRatio})");
            File.WriteAllText(Path.Combine(output,"browser-pixel-density.json"),JsonSerializer.Serialize(new { captureWidth=image.PixelWidth,captureHeight=image.PixelHeight,surfaceWidth=region.Width,surfaceHeight=region.Height,dpiX=density.DpiScaleX,dpiY=density.DpiScaleY,pageDensity,
                frame=host.PageFrameMetrics(browserId) },new JsonSerializerOptions{WriteIndented=true}));
            if(Math.Abs(image.PixelWidth-Math.Round(region.Width*density.DpiScaleX))>1 || Math.Abs(image.PixelHeight-Math.Round(region.Height*density.DpiScaleY))>1)
                throw new InvalidOperationException($"Browser capture {image.PixelWidth}x{image.PixelHeight}; surface {region.Width}x{region.Height} DIP; DPI {density.DpiScaleX}x{density.DpiScaleY}; expected {Math.Round(region.Width*density.DpiScaleX)}x{Math.Round(region.Height*density.DpiScaleY)} physical pixels.");
        }
        await DpiChecks.Run(window,host,browserId,output);
        if (host.HandleShortcut(Key.Tab,ModifierKeys.None,remote:true) || !host.HandleShortcut(Key.Tab,ModifierKeys.Control,remote:true))
            throw new InvalidOperationException("Remote shortcut handler must pass through plain Tab and handle Ctrl+Tab.");
        await Wait("!!document.querySelector('.tab-pane.active .home-page')","Native Ctrl+Tab did not leave the embedded browser.");
        if (!host.HandleShortcut(Key.Tab,ModifierKeys.Control | ModifierKeys.Shift,remote:false))
            throw new InvalidOperationException("Native Ctrl+Shift+Tab was ignored.");
        await Wait("!!document.querySelector('.tab-pane.active .browser-region')","Native reverse cycling did not restore the browser.");
        for(int i=0;i<100 && !host.IsPageVisible(browserId);i++)await Task.Delay(20);
        if (!host.IsPageVisible(browserId)) throw new InvalidOperationException("Tab cycling lost the embedded page.");
        await Script("document.querySelector('.station-brand-launcher .parallax-launcher-trigger').click()");
        await Wait("!!document.querySelector('[role=dialog] .parallax-launcher-search input')","The app switcher did not open above an app surface.");
        for(int i=0;i<100 && host.IsPageVisible(browserId);i++)await Task.Delay(20);
        if(host.IsPageVisible(browserId))throw new InvalidOperationException("The embedded app obscured the shared switcher.");
        try
        {
            await Rpc("browser.capture", new { id = browserId });
            throw new InvalidOperationException("The screenshot command captured a hidden tab.");
        }
        catch (InvalidOperationException error) when (error.Message.Contains("Select a loaded browser tab")) { }
        await Capture("shell-header-switcher");
        await host.Browser.CoreWebView2.CallDevToolsProtocolMethodAsync("Input.dispatchKeyEvent","{\"type\":\"keyDown\",\"key\":\"Escape\",\"code\":\"Escape\",\"windowsVirtualKeyCode\":27}");
        await Wait("!document.querySelector('[role=dialog]')","Escape did not close the shared switcher.");
        for(int i=0;i<100 && !host.IsPageVisible(browserId);i++)await Task.Delay(20);
        if(!host.IsPageVisible(browserId))throw new InvalidOperationException("Closing the switcher did not restore the app surface.");
        await Wait("document.querySelector('.station-tab.selected .tab-favicon')?.src.startsWith('data:image/png;base64,') && document.querySelector('.station-tab.selected .tab-favicon')?.naturalWidth>0","The native page favicon did not appear on its tab.");
        await Wait("(()=>{const icon=document.querySelector('.station-tab.selected .tab-favicon').getBoundingClientRect(),strip=document.querySelector('.station-tabstrip').getBoundingClientRect();return icon.left>=strip.left && icon.right<=strip.right})()","The selected favicon was outside the visible tab strip.");
        await Capture("shell-tab-favicon");
        int terminalCount = (await Rpc("terminal.list")).GetArrayLength();
        int kontaktRequests = host.KontaktRequests;
        const string start = "chrome.webview.postMessage({id:'untrusted',method:'kontakt.start',params:{}})";
        await host.PageCore(browserId).ExecuteScriptAsync(start);
        await Script("(()=>{const frame=document.createElement('iframe');document.body.append(frame);try{frame.contentWindow." + start + "}finally{frame.remove()}})()");
        await Task.Delay(150);
        if (host.KontaktRequests != kontaktRequests)
            throw new InvalidOperationException("A remote page or child frame reached Kontakt controls.");
        int desktopHandoffs = host.ExternalNavigations.Count;
        var request = new { id = "foreign-desktop", method = "desktop.access", @params = new { workspace = host.Runtime.ContextKey, client = StationBrowser.Preview } };
        await host.PageCore(browserId).ExecuteScriptAsync($"chrome.webview.postMessage({JsonSerializer.Serialize(request)})");
        await host.PageCore(browserId).ExecuteScriptAsync("chrome.webview.postMessage({id:'foreign',method:'terminal.create',params:{shell:'cmd'}})"); await Task.Delay(100);
        if (host.ExternalNavigations.Count != desktopHandoffs || host.TestBrowserLaunches.Count != 3) throw new InvalidOperationException("A remote app launched remote desktop.");
        if ((await Rpc("terminal.list")).GetArrayLength() != terminalCount) throw new InvalidOperationException("A remote app accessed the shell bridge.");
        using (var file = File.Create(Path.Combine(output,"shell-browser-content.png"))) await host.PageCore(browserId).CapturePreviewAsync(CoreWebView2CapturePreviewImageFormat.Png,file).WaitAsync(TimeSpan.FromSeconds(10));
        await host.PageCore(browserId).ExecuteScriptAsync("window.open('about:blank','_blank')");
        for (int attempt = 0; attempt < 100 && host.BrowserPageCount != 2; attempt++) await Task.Delay(100);
        if (host.BrowserPageCount != 2) throw new InvalidOperationException("Browser popup was not retained as an isolated child surface.");
        int beforeAuth = host.BrowserPageCount, beforeExternal=host.ExternalNavigations.Count;
        var external = await Rpc("browser.open",new { url="https://station-check.invalid/login" });
        if (!external.GetProperty("external").GetBoolean() || host.BrowserPageCount != beforeAuth || host.ExternalNavigations.Count != beforeExternal+1) throw new InvalidOperationException("A direct login URL opened inside Station.");
        string popupProof = host.BrowserPageIds.Single(id => id != browserId);
        host.PageCore(popupProof).Navigate("https://station-check.invalid/login?return_to=project");
        await Wait("!!document.querySelector('.tab-pane.active .browser-auth-pending')","Redirected sign-in did not show the browser handoff state.");
        for(int i=0;i<100 && host.ExternalNavigations.Count<beforeExternal+2;i++) await Task.Delay(20);
        string authDocument=await host.PageCore(popupProof).ExecuteScriptAsync("location.href");
        if (host.ExternalNavigations.Count != beforeExternal+2 || authDocument.Contains("/login")) throw new InvalidOperationException($"A redirected login screen loaded inside Station (external={host.ExternalNavigations.Count}, expected={beforeExternal+2}, document={authDocument}).");
        File.WriteAllText(Path.Combine(output,"fixture","credentials.html"),"<!doctype html><title>Credential form fixture</title><form><input type=password></form>");
        await Rpc("browser.navigate",new { id=popupProof,url="https://station-check.invalid/credentials.html" });
        for(int i=0;i<100 && host.ExternalNavigations.Count!=beforeExternal+3;i++) await Task.Delay(50);
        if(host.ExternalNavigations.Count!=beforeExternal+3) throw new InvalidOperationException("A credential form was not routed to the default browser.");
        await Wait("!!document.querySelector('.tab-pane.active .browser-auth-pending')","A credential form remained visible in Station.");
        await Click(".station-tab [role=tab]","Terminal");
        await Wait("(()=>{const tab=document.querySelector('[aria-label=\"Move Terminal to new window\"]').closest('.station-tab').getBoundingClientRect(),strip=document.querySelector('.station-tabstrip').getBoundingClientRect();return tab.left+35>=strip.left && tab.left+35<strip.right})()","The terminal tab’s drag target did not scroll into view.");
        // Drive actual Chromium pointer input, including pointer capture.
        var dragBox = JsonDocument.Parse(await Script("(()=>{const r=document.querySelector('[aria-label=\"Move Terminal to new window\"]').closest('.station-tab').getBoundingClientRect();return {x:r.left+35,y:r.top+r.height/2}})()")).RootElement;
        double dragX=dragBox.GetProperty("x").GetDouble(), dragY=dragBox.GetProperty("y").GetDouble();
        await host.Browser.CoreWebView2.CallDevToolsProtocolMethodAsync("Input.dispatchMouseEvent",JsonSerializer.Serialize(new { type="mousePressed",x=dragX,y=dragY,button="left",clickCount=1 }));
        await host.Browser.CoreWebView2.CallDevToolsProtocolMethodAsync("Input.dispatchMouseEvent",JsonSerializer.Serialize(new { type="mouseMoved",x=600,y=350,button="left",buttons=1 }));
        await host.Browser.CoreWebView2.CallDevToolsProtocolMethodAsync("Input.dispatchMouseEvent",JsonSerializer.Serialize(new { type="mouseReleased",x=600,y=350,button="left",clickCount=1 }));
        for (int i=0;i<300 && host.LastDetachedWindow is null;i++) await Task.Delay(100);
        var detached = host.LastDetachedWindow ?? throw new InvalidOperationException("Moving a terminal tab did not create a window.");
        try
        {
            var child = detached.WebHost;
            for (int i=0;i<100 && await child.Browser.ExecuteScriptAsync("window.station.readTerminal('" + first + "').includes('WEB_CWD_PRESERVED')") != "true";i++) await Task.Delay(100);
            if (await child.Browser.ExecuteScriptAsync("window.station.readTerminal('" + first + "').includes('WEB_CWD_PRESERVED')") != "true") throw new InvalidOperationException("Moving the terminal lost its screen.");
            var movedSessions = JsonSerializer.SerializeToElement(await child.Runtime.Call("terminal.list",JsonSerializer.SerializeToElement(new { })));
            var left = await Rpc("terminal.list");
            if (movedSessions.GetArrayLength()!=2 || movedSessions[0].GetProperty("processId").GetInt32()!=process || left.GetArrayLength()!=1 || left[0].GetProperty("id").GetString()!=independentId)
                throw new InvalidOperationException("Moving a terminal tab changed a sibling tab or restarted a process.");
            if (movedSessions.EnumerateArray().Single(session => session.GetProperty("shell").GetString()=="powershell").GetProperty("processId").GetInt32()!=powerShellProcess) throw new InvalidOperationException("Moving the PowerShell terminal restarted its process.");
            for (int i=0;i<100 && await child.Browser.ExecuteScriptAsync("window.station.readTerminal('" + powerShellSession + "').includes('WEB_PS_STATE_42')") != "true";i++) await Task.Delay(100);
            if (await child.Browser.ExecuteScriptAsync("document.querySelector('[aria-label=\"Terminal shell profile\"]').value==='powershell' && window.station.readTerminal('" + powerShellSession + "').includes('WEB_PS_STATE_42')") != "true") throw new InvalidOperationException("PowerShell profile selection or screen did not survive moving its tab.");
            await child.Runtime.Call("terminal.input",JsonSerializer.SerializeToElement(new { id=powerShellSession,data="Write-Output ('WEB_PS_MOVED_' + $StationProof)\r" }));
            for (int i=0;i<100 && await child.Browser.ExecuteScriptAsync("window.station.readTerminal('" + powerShellSession + "').includes('WEB_PS_MOVED_41')") != "true";i++) await Task.Delay(100);
            if (await child.Browser.ExecuteScriptAsync("window.station.readTerminal('" + powerShellSession + "').includes('WEB_PS_MOVED_41')") != "true") throw new InvalidOperationException("Moved PowerShell lost its interactive session state.");
            await child.Runtime.Call("terminal.input",JsonSerializer.SerializeToElement(new { id=first,data="printf 'WEB_MOVED_%s\\n' OK\r" }));
            for (int i=0;i<100 && await child.Browser.ExecuteScriptAsync("window.station.readTerminal('" + first + "').includes('WEB_MOVED_OK')") != "true";i++) await Task.Delay(100);
            if (await child.Browser.ExecuteScriptAsync("window.station.readTerminal('" + first + "').includes('WEB_MOVED_OK')") != "true") throw new InvalidOperationException("Moved terminal cannot execute commands.");
            await child.Browser.ExecuteScriptAsync("document.querySelector('.station-tab.selected').dispatchEvent(new MouseEvent('auxclick',{button:1,bubbles:true,cancelable:true}))");
            for (int i=0;i<100;i++) { var list=JsonSerializer.SerializeToElement(await child.Runtime.Call("terminal.list",JsonSerializer.SerializeToElement(new { }))); if(list.GetArrayLength()==0)break; await Task.Delay(50); }
            var remaining=JsonSerializer.SerializeToElement(await child.Runtime.Call("terminal.list",JsonSerializer.SerializeToElement(new { })));
            if(remaining.GetArrayLength()!=0) throw new InvalidOperationException("Middle-click did not close the terminal tab and its process.");
        }
        finally { detached.Close(); }
        await Input("Write-Output ('WEB_RETAINED_' + (3+4))\r",independentId);
        await Screen("WEB_RETAINED_7",independentId);
        await Script("document.querySelector('[aria-label=\"Close Terminal 2\"]').click()");
        if ((await Rpc("terminal.list")).GetArrayLength()!=0) throw new InvalidOperationException("Terminal tab did not release its own process.");
        try { using var stopped = Process.GetProcessById(process); if (!stopped.WaitForExit(5000)) throw new InvalidOperationException("Native terminal process survived closing its React tab."); } catch (ArgumentException) { }
        try { using var stopped = Process.GetProcessById(powerShellProcess); if (!stopped.WaitForExit(5000)) throw new InvalidOperationException("Native PowerShell process survived closing its React tab."); } catch (ArgumentException) { }
        var browserCore = host.PageCore(browserId);
        await browserCore.ExecuteScriptAsync("window.__moveProof='unsaved-page-state'");
        await Script("document.querySelector('[data-tab-id=\"browser:" + browserId + "\"] .tab-detach').click()");
        for (int i=0;i<200 && ReferenceEquals(host.LastDetachedWindow,detached);i++) await Task.Delay(100);
        var browserWindow = host.LastDetachedWindow;
        if (browserWindow is null || ReferenceEquals(browserWindow,detached)) throw new InvalidOperationException("Browser popout did not open.");
        try
        {
            if (!ReferenceEquals(browserWindow.WebHost.PageCore(browserId),browserCore) || await browserCore.ExecuteScriptAsync("window.__moveProof") != "\"unsaved-page-state\"") throw new InvalidOperationException("Moving a browser tab reloaded its page.");
            await browserCore.ExecuteScriptAsync("chrome.webview.postMessage({id:'foreign-moved',method:'terminal.create',params:{shell:'cmd'}})");
            await Task.Delay(100);
            var count=JsonSerializer.SerializeToElement(await browserWindow.WebHost.Runtime.Call("terminal.list",JsonSerializer.SerializeToElement(new { })));
            if(count.GetArrayLength()!=0) throw new InvalidOperationException("A moved remote app accessed the native bridge.");
        }
        finally { browserWindow.Close(); }
        await Click(".sidebar-tools button","Settings");
        await Script("document.querySelector('.windows-default').scrollIntoView({block:'center'})");
        await Capture("shell-browser-settings");
        await Click(".tab-pane.active .windows-default button","Use Station as default browser");
        await Wait("document.querySelector('.windows-default [role=status]')?.textContent.includes('select Parallax Station')","Registration incorrectly claimed to have changed Windows defaults.");
        await Rpc("browser.preferences.save",new { linkMode="external" });
        int beforeWeb = host.ExternalNavigations.Count;
        string proof = "https://station-check.invalid/station-test.html?source=desktop#hello";
        var initialIds = host.BrowserPageIds;
        await host.OpenWebLink(new Uri(proof));
        var webId = host.BrowserPageIds.Except(initialIds).Single();
        var web = host.PageCore(webId);
        await Wait("document.querySelector('.tab-pane.active .browser-toolbar input')?.value==='" + proof + "'","Windows links did not open an active Station tab.");
        for (int i=0; i<120 && !host.IsPageVisible(webId); i++) await Task.Delay(50);
        if (!host.IsPageVisible(webId) || web.Source != proof || web.Settings.IsWebMessageEnabled || web.Settings.AreHostObjectsAllowed ||
            web.Environment.UserDataFolder == host.PageCore(popupProof).Environment.UserDataFolder || host.ExternalNavigations.Count != beforeWeb)
            throw new InvalidOperationException("Windows web links must use an isolated browser profile even with external links enabled.");
        await Rpc("browser.navigate",new { id=webId, url="http://station-check.invalid/station-test.html" });
        await Wait("!!document.querySelector('.tab-pane.active .browser-insecure')","An HTTP page lacked a visible warning.");
        await host.OpenWebLink(new Uri("https://station-check.invalid/authorize"));
        await host.OpenWebLink(new Uri("https://remotedesktop.google.com/access"));
        if (host.BrowserPageCount!=initialIds.Length+1 || host.ExternalNavigations.Count!=beforeWeb+2)
            throw new InvalidOperationException("Sign-in or Remote Desktop opened inside an embedded web profile.");
        await Rpc("browser.preferences.save",new { linkMode="station" });
        // Exercise the real shell actions against local, account-free documents.
        host.TestAccountPages = true;
        async Task CheckAccountPage(string expected)
        {
            await Wait("document.querySelector('.tab-pane.active .browser-toolbar input')?.value==='" + expected + "'", "The account page did not stay in Station.");
            var id = host.BrowserPageIds.Except(initialIds).Single(i => i != webId);
            var accountPage = host.PageCore(id);
            for (int i=0; i<160 && !host.IsPageVisible(id); i++) await Task.Delay(50);
            if (!host.IsPageVisible(id) || accountPage.Source != expected || accountPage.Settings.AreHostObjectsAllowed ||
                accountPage.Settings.IsWebMessageEnabled || host.ExternalNavigations.Count != beforeWeb+2 || host.TestBrowserLaunches.Count != 3 ||
                await accountPage.ExecuteScriptAsync("document.body.dataset.fixture") != "\"account\"")
                throw new InvalidOperationException("The account page changed browser or exposed a native bridge.");
            await Script("window.station.closeCurrent()");
            for (int i=0; i<100 && host.BrowserPageCount != initialIds.Length+1; i++) await Task.Delay(50);
        }
        await Rpc("browser.preferences.save",new { linkMode="external" });
        await Click(".sidebar-tools button","Remote desktop");
        await Click(".tab-pane.active .remote-desktop button","View computers");
        await CheckAccountPage(StationWebHost.ComputersAddress);
        await Click(".primary-nav button","HomeCtrl K");
        await Wait("!!document.querySelector('.home-apps [data-product=plexus]')", "Plexus was not on Home.");
        await Script("document.querySelector('.home-apps [data-product=plexus]').click()");
        await CheckAccountPage(StationWebHost.PlexusSignIn);
        await Click(".primary-nav button","HomeCtrl K");
        await Wait("!!document.querySelector('.home-apps [data-product=positronic]')", "Positronic was not on Home.");
        await Script("document.querySelector('.home-apps [data-product=positronic]').click()");
        await CheckAccountPage(StationWebHost.PositronicDashboard);
        host.TestAccountPages = false;
        await Rpc("browser.preferences.save",new { linkMode="station" });
        // Preserve the existing independent-process journal acceptance gate.
        var identity = new WorkspaceIdentity("https://station-contract.invalid",41,11,"Test organization A"); var store = new WorkspaceStore(Path.Combine(output,"context-contract"));
        store.State.SelectedWorkspace = identity.Key; var visit = store.Visit(new(identity,"slipstream","workstream",73),"Persistence test workstream"); visit.Pinned = true; visit.SeenEvent = 108; store.Save();
        File.WriteAllText(Path.Combine(output,"acceptance.json"),JsonSerializer.Serialize(new { kind = "react-station-native-host", nativeWindows = true, webShell = true, runtime = Environment.Version.ToString(), checks = new { agentSyncReceipts = true, agentPresence = true, parachuteExport = true, integratedTitleBar = true, terminalLastRow = true, independentTerminalTabs = true, tabCycling = true, helmFrame = true, coreGrid = true, homeApps = true, integrationsPage = true, windowsWebLinks = true, isolatedWebProfiles = true, persistentTabs = true, nativePty = true, terminalSharingConsentAndBinding = true, wslDefault = true, wslToggleAndWindowsProfile = true, powerShellNativeProfile = true, powerShellProcessAndStateSurvivePopout = true, ubuntuProfileArtworkAndTheme = true, commandExecution = true, secretNoEcho = true, ctrlC = true, resize = true, independentSessions = true, workingDirectory = true, cleanup = true, nativeTelemetry = true, shuttlesPage = true, shuttleSignIns = contractFixture, remoteBridgeIsolation = true, popupSurfaces = true, terminalPopoutPreservesProcessAndScreen = true, middleClickClosesTab = true, browserPopoutPreservesPageAndIsolation = true, projectAndWorkstreamContract = contractFixture, expandProjectLoadsTasks = contractFixture, legacyProjectTaskRead = contractFixture, startupTlsRecovery = contractFixture, sharedSignInRequiresAdvertisedCapability = true, canceledAppInitializationRecovery = true, overlappingAppNavigationRecovery = true, appPixelsCompositedAboveShell = true, visibleTabScreenshot = true, hiddenTabCaptureRejected = true, sharedHeaderAppSwitcher = true, appSwitcherRestoresBrowser = true, browserSurfacesPixelAligned = true, perMonitorPixelDensity = true, noBrowserLinkStatusFooter = true, pageFaviconsOnTabs = true, infrastructureServiceGrouping = true, loginsOpenInDefaultBrowser = true, browserPreference = true, browserActivationAndPkce = true, slipstreamUsesExistingConnection = contractFixture, nexusOptIn = contractFixture, unravelAppEntry = true, noStandaloneFiles = true } },new JsonSerializerOptions { WriteIndented = true }));
        File.WriteAllText(Path.Combine(output,"terminal-powershell.json"),JsonSerializer.Serialize(new { profile = powerShellName, processId = powerShellProcess, sessionId = powerShellSession, nativeProcess = powerShellName == "PowerShell 7" ? "pwsh" : "powershell", history = "SaveNothing", processAndVariablePreservedAfterPopout = true, closedWithTab = true },new JsonSerializerOptions { WriteIndented = true }));
        string failure = Path.Combine(output,"failure.txt"); if (File.Exists(failure)) { Directory.CreateDirectory(Path.Combine(output,"history")); File.Move(failure,Path.Combine(output,"history","failure-" + DateTime.UtcNow.ToString("yyyyMMdd-HHmmss") + ".txt"),true); }
    }
    private sealed class FixtureApi : HttpMessageHandler
    {
        private readonly string project,work;
        private readonly long userId,teamId;
        private readonly bool legacyProject;
        private readonly int startupFailures;
        private int meCalls;
        public FixtureApi(string output,bool legacyProject = false,int startupFailures = 0)
        {
            this.legacyProject = legacyProject; this.startupFailures=startupFailures;
            project = File.ReadAllText(Path.Combine(output,"project-hierarchy-contract.json")); using var parsed = JsonDocument.Parse(project);
            userId = parsed.RootElement.GetProperty("project").GetProperty("user_id").GetInt64(); teamId = parsed.RootElement.GetProperty("project").GetProperty("team_id").GetInt64();
            var data = JsonNode.Parse(File.ReadAllText(Path.Combine(output,"slipstream-api-contract.json")))!; data["workstream"]!["team_id"] = teamId; data["workstream"]!["user_id"] = userId; work = data.ToJsonString();
        }
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request,CancellationToken cancellationToken)
        {
            string path = request.RequestUri!.PathAndQuery; string response;
            using var parsed = JsonDocument.Parse(project); var record = parsed.RootElement.GetProperty("project");
            if(path=="/api/v1/me" && Interlocked.Increment(ref meCalls)<=startupFailures) throw new HttpRequestException(HttpRequestError.SecureConnectionError,"Synthetic SSL startup failure.",new System.Security.Authentication.AuthenticationException("Synthetic TLS handshake unavailable."));
            if (path == "/api/v1/me") response = JsonSerializer.Serialize(new { user = new { id = userId,name = "Station contract fixture",initials = "ST" }, teams = new[] { new { id = teamId,name = "Hierarchy contract fixture",personal_team = false } } });
            else if (path == "/api/v1/station/shuttles")
            {
                if (request.Method != HttpMethod.Get || request.Headers.Contains("X-Slipstream-Team") || request.Headers.Authorization?.Scheme != "Bearer")
                    throw new InvalidOperationException("Shuttle sign-ins must use an authenticated, account-wide read.");
                response = """
                    {"shuttles":[
                        {"platform":"android","last_used_at":"2027-01-02T15:25:00.000000Z","signed_in_at":"2027-01-01T10:00:00Z","id":"private-fixture"},
                        {"platform":"ios","last_used_at":null,"signed_in_at":"2027-01-01T16:05:00Z"},
                        {"platform":"unknown","id":"private-fixture"}
                    ]}
                    """;
            }
            else if (path == "/api/v1/projects?navigation=1") response = JsonSerializer.Serialize(new { projects = new[] { record } });
            else if (path == "/api/v1/projects" && legacyProject)
            {
                var node = JsonNode.Parse(record.GetRawText())!; var lane = JsonNode.Parse(work)!["workstream"]!; lane["project_id"] = record.GetProperty("id").GetInt64();
                node["workstreams"] = new JsonArray(lane.DeepClone()); response = new JsonObject { ["projects"] = new JsonArray(node) }.ToJsonString();
            }
            else if (path.StartsWith("/api/v1/projects/"))
            { if (legacyProject) return Task.FromResult(new HttpResponseMessage(HttpStatusCode.NotFound)); response = project; }
            else if (path == "/api/v1/workstreams") { using var payload = JsonDocument.Parse(work); response = JsonSerializer.Serialize(new { workstreams = new[] { payload.RootElement.GetProperty("workstream") } }); }
            else if (path == "/api/v1/dashboard") response = "{\"attention\":[],\"workstreams\":[],\"deck\":{},\"fleet\":{}}";
            else if (path.StartsWith("/api/v1/workstreams/")) response = work;
            else return Task.FromResult(new HttpResponseMessage(HttpStatusCode.NotFound));
            return Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK) { Content = new StringContent(response,Encoding.UTF8,"application/json") });
        }
    }
}

public sealed partial class StationWebHost
{
    private static void InterceptAccountPages(Microsoft.Web.WebView2.Core.CoreWebView2 core)
    {
        core.AddWebResourceRequestedFilter("*", Microsoft.Web.WebView2.Core.CoreWebView2WebResourceContext.All);
        core.WebResourceRequested += (_, e) => {
            string? html = e.Request.Uri switch {
                PlexusSignIn => "<body data-fixture='account'><form><input type=password></form>",
                PositronicDashboard => "<body data-fixture='account'><h1>Positronic</h1>",
                ComputersAddress => "<body data-fixture='account'><h1>Your computers</h1>",
                _ => null,
            };
            e.Response = core.Environment.CreateWebResourceResponse(
                new MemoryStream(System.Text.Encoding.UTF8.GetBytes(html ?? "")), html == null ? 404 : 200,
                html == null ? "Not Found" : "OK", "Content-Type: text/html\r\nCache-Control: no-store");
        };
    }
}
