using System.Diagnostics;
using System.IO;
using System.Text;
using System.Text.Json;
using Microsoft.Web.WebView2.Core;

namespace Parallax.Station;

// Cold-start diagnostic. The workspace environment is deliberately held back
// until the local editor has accepted real keyboard input and an attachment.
internal static class StationAskStartupChecks
{
    private const string Fixture = """
        <!DOCTYPE html><meta charset="UTF-8">
        <meta name="orbit-tasks" data-nexus-tasks data-chat-threads>
        <meta name="csrf-token" content="isolated">
        <div class="app-shell"><div class="masthead"></div></div>
        <script>
        window.submissions = [];
        window.fetch = async (url, {body}) => {
          if (url !== '/tasks') throw Error('Unexpected request');
          submissions.push({question:body.get('objective'),private:body.get('private_only'),
                            image:body.get('image')?.type});
          return Response.json({task:{id:1,status:'completed',result:'Local test reply.'}});
        };
        </script>
        """;

    internal static void Intercept(CoreWebView2 core)
    {
        core.AddWebResourceRequestedFilter("*",CoreWebView2WebResourceContext.All);
        core.WebResourceRequested += (_,e) => {
            var html = e.Request.Uri == "https://my.parallax.link/station/ask" ? Fixture : "";
            e.Response = core.Environment.CreateWebResourceResponse(new MemoryStream(Encoding.UTF8.GetBytes(html)),
                200,"OK","Content-Type: text/html; charset=utf-8\r\nCache-Control: no-store\r\n");
        };
    }

    internal static async Task Run(StationWebHost host, string output)
    {
        var gate = new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);
        host.TestAskStartup = true;
        host.TestEnvironmentFactory = async profile => {
            await gate.Task;
            return await CoreWebView2Environment.CreateAsync(null,profile);
        };
        await host.Ready.WaitAsync(TimeSpan.FromSeconds(40));
        var shell = host.Browser.CoreWebView2;
        async Task Wait(string condition, string message, int seconds = 10)
        {
            var watch = Stopwatch.StartNew();
            while (watch.Elapsed < TimeSpan.FromSeconds(seconds))
            {
                if (await shell.ExecuteScriptAsync(condition) == "true") return;
                await Task.Delay(15);
            }
            var state = await shell.ExecuteScriptAsync("document.querySelector('.ask-composer')?.shadowRoot?.querySelector('#notice')?.textContent");
            throw new TimeoutException(message + " " + state);
        }
        await Wait("window.station?.bootstrapped === true","Station did not start.");
        // Start with a painted Home button, as a click from the user would.
        await shell.ExecuteScriptAsync("requestAnimationFrame(()=>requestAnimationFrame(()=>window.homePainted=true))");
        await Wait("window.homePainted && document.querySelector('.home-ask-button').clientWidth>0","Home was not visible.");
        host.Browser.Focus();
        var point = JsonSerializer.Deserialize<JsonElement>(await shell.ExecuteScriptAsync("""
            (() => {
              const button = document.querySelector('.home-ask-button');
              const box = button.getBoundingClientRect();
              button.addEventListener('click',() => window.launchTime=performance.now(),{capture:true,once:true});
              return {x:box.x+box.width/2,y:box.y+box.height/2};
            })()
            """));
        var x = point.GetProperty("x").GetDouble();
        var y = point.GetProperty("y").GetDouble();
        async Task Mouse(string type, string button, int buttons) =>
            await shell.CallDevToolsProtocolMethodAsync("Input.dispatchMouseEvent",
                JsonSerializer.Serialize(new { type, button, buttons, x, y, clickCount=1 }));
        await Mouse("mouseMoved","none",0);
        await Mouse("mousePressed","left",1);
        await shell.ExecuteScriptAsync("""
            // Focus and paint are different events. Insert text the moment
            // the editor accepts it, including before the next compositor tick.
            const observer = new MutationObserver(() => {
              const root = document.querySelector('.tab-pane.active .ask-composer')?.shadowRoot;
              const text = root?.querySelector('textarea:enabled');
              if (!text || root.activeElement !== text || text.getBoundingClientRect().width < 150) return;
              observer.disconnect();
              window.askEditor = root;
              window.focusMs = performance.now()-launchTime;
              requestAnimationFrame(() => {
                window.firstFrameMs = performance.now()-launchTime;
                requestAnimationFrame(() => window.frameMs = performance.now()-launchTime);
              });
            });
            observer.observe(document.body,{subtree:true,childList:true});
            """);
        var elapsed = Stopwatch.StartNew();
        await Mouse("mouseReleased","left",0);
        await Wait("Number.isFinite(window.focusMs)","The editor waited for the remote session.");
        await shell.CallDevToolsProtocolMethodAsync("Input.insertText","{\"text\":\"Test my first draft\"}");
        await Wait("askEditor.querySelector('textarea').value === 'Test my first draft'","The first keystrokes were lost.");
        long inputMs = elapsed.ElapsedMilliseconds;
        await Wait("Number.isFinite(window.frameMs)","The editor did not render.");
        await shell.ExecuteScriptAsync("""
            askEditor.querySelector('#private').click();
            const canvas = document.createElement('canvas');
            canvas.width=150; canvas.height=90;
            canvas.getContext('2d').fillText('Isolated screenshot',10,20);
            canvas.toBlob(blob => {
              const clipboardData = new DataTransfer();
              clipboardData.items.add(new File([blob],'test.png',{type:'image/png'}));
              askEditor.querySelector('textarea').dispatchEvent(
                new ClipboardEvent('paste',{bubbles:true,composed:true,cancelable:true,clipboardData}));
            });
            """);
        await Wait("askEditor.querySelector('#zoom img').naturalWidth === 150 && !askEditor.querySelector('#send').disabled",
            "Pasting before the connection was ready failed.");
        using (var image = File.Create(Path.Combine(output,"ask-first-frame.png")))
            await shell.CapturePreviewAsync(CoreWebView2CapturePreviewImageFormat.Png,image);
        await shell.ExecuteScriptAsync("askEditor.querySelector('#send').click()");
        await Wait("!!askEditor.querySelector('#notice button')","The pending action had no cancellation control.");
        await shell.ExecuteScriptAsync("askEditor.querySelector('#notice button').click()");
        await Wait("!askEditor.querySelector('#send').disabled && askEditor.querySelector('textarea').value === 'Test my first draft'",
            "Canceling lost the message.");
        if (host.BrowserPageCount != 1) throw new InvalidOperationException("Expected one background view.");
        var id = host.BrowserPageIds.Single();
        if (host.IsPageVisible(id)) throw new InvalidOperationException("The unfinished browser covered the local composer.");
        var timing = await shell.ExecuteScriptAsync("({focusMs,firstFrameMs,frameMs,inputMs:" + inputMs + "})");
        File.WriteAllText(Path.Combine(output,"latency.txt"),timing);
        await shell.ExecuteScriptAsync("askEditor.querySelector('#send').click();askEditor.querySelector('#send').click()");
        gate.SetResult(true);
        await Wait("!!document.querySelector('.tab-pane.active .station-ask-page .browser-region')",
            "The hosted conversation did not open.",45);
        for(int i=0;i<300 && !host.IsPageVisible(id);i++) await Task.Delay(20);
        if (!host.IsPageVisible(id)) throw new InvalidOperationException("The active conversation is hidden.");
        var page = host.PageCore(id);
        var verified = await page.ExecuteScriptAsync("""
            submissions.length === 1 && submissions[0].question === 'Test my first draft' &&
            submissions[0].private === '1' && submissions[0].image === 'image/png' &&
            document.querySelector('#parallax-chat').shadowRoot.querySelector('article').textContent.includes('Local test reply.')
            """);
        if (verified != "true") throw new InvalidOperationException("Draft, screenshot, consent or single submission verification failed.");
        using (var screenshot = File.Create(Path.Combine(output,"ask-transferred.png")))
            await page.CapturePreviewAsync(CoreWebView2CapturePreviewImageFormat.Png,screenshot);
        await shell.ExecuteScriptAsync("document.querySelector('.station-tab.selected .tab-detach').click()");
        for (int i=0;i<300 && host.LastDetachedWindow is null;i++) await Task.Delay(100);
        var detached = host.LastDetachedWindow ?? throw new InvalidOperationException("Moving Ask did not create a window.");
        try
        {
            for (int i=0;i<300 && !detached.WebHost.IsPageVisible(id);i++) await Task.Delay(20);
            if (!detached.WebHost.IsPageVisible(id) || !ReferenceEquals(page,detached.WebHost.PageCore(id)) ||
                await page.ExecuteScriptAsync("submissions.length === 1 && !!document.querySelector('#parallax-chat')?.shadowRoot.querySelector('article')") != "true")
                throw new InvalidOperationException("Moving the chat lost the conversation or sent it again.");
        }
        finally { detached.Close(); }
        File.WriteAllText(Path.Combine(output,"ask-startup.json"),JsonSerializer.Serialize(new {
            timing = JsonSerializer.Deserialize<JsonElement>(timing), keyboard=true, screenshot=true,
            cancel=true, privacy=true, singleSubmission=true, popout=true
        }));
    }
}
