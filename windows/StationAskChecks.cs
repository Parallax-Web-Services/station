using System.IO;
using System.Text.Json;
using Microsoft.Web.WebView2.Core;

namespace Parallax.Station;

// Explicit live check. The native host uses the supplied test directory and a guest WebView profile.
internal static class StationAskChecks
{
    internal static async Task Run(StationWebHost host,string output)
    {
        await host.Ready.WaitAsync(TimeSpan.FromSeconds(40));
        var shell = host.Browser.CoreWebView2;
        await Wait(shell,"window.station?.bootstrapped === true","Station Home did not open.");
        BrowserSettings.Save(host.Runtime,JsonSerializer.SerializeToElement(new { linkMode = "external" }));
        await shell.ExecuteScriptAsync("document.querySelector('.home-ask-button').click()");
        const string activeTab = "document.querySelector('.station-tab.selected')?.dataset.tabId";
        await Wait(shell,"!!document.querySelector('.tab-pane.active .station-ask-page')","Home did not open Ask inside Station.");
        string tab = JsonSerializer.Deserialize<string>(await shell.ExecuteScriptAsync(activeTab))!;
        string pageId = tab["browser:".Length..];
        await Wait(shell,"!!document.querySelector('.tab-pane.active .ask-composer')?.shadowRoot.querySelector('textarea:enabled')","The local composer did not open.");
        await shell.ExecuteScriptAsync("document.querySelector('.tab-pane.active .ask-composer').shadowRoot.querySelector('#tools').click()");
        await Wait(shell,"!!document.querySelector('.tab-pane.active .station-ask-page .browser-region')","Could not open Tools & account.");
        var page = host.PageCore(pageId);
        await Wait(page,"document.querySelector('#parallax-chat')?.hidden === true","The Tools action was lost during startup.");
        await shell.ExecuteScriptAsync("window.station.openAsk()");
        await Wait(page,"document.querySelector('#parallax-chat')?.hidden === false","The hosted chat did not resume.");
        await Wait(page,"!!document.querySelector('#parallax-chat')?.shadowRoot.querySelector('textarea') && document.fonts.status === 'loaded' && innerWidth > 400 && innerHeight > 300 && !!document.documentElement.style.getPropertyValue('--workspace-width')","The chat composer did not open.");
        await page.ExecuteScriptAsync("""
            const chat = document.querySelector('#parallax-chat').shadowRoot;
            const text = chat.querySelector('textarea');
            text.value = 'What does this screenshot say?';
            text.dispatchEvent(new Event('input', {bubbles:true}));
            const canvas = document.createElement('canvas');
            canvas.getContext('2d').fillText('Station test',10,50);
            canvas.toBlob(blob => {
                const clipboardData = new DataTransfer();
                clipboardData.items.add(new File([blob],'clipboard.png',{type:'image/png'}));
                text.dispatchEvent(new ClipboardEvent('paste',{clipboardData,bubbles:true,composed:true,cancelable:true}));
            });
            """);
        await Wait(page,"chat.querySelector('#zoom img').naturalWidth===300 && text.value.startsWith('What does') && !chat.querySelector('#send').disabled","Pasting a screenshot did not preserve the message.");
        using (var capture = File.Create(Path.Combine(output,"ask-chat.png")))
            await page.CapturePreviewAsync(CoreWebView2CapturePreviewImageFormat.Png,capture);
        await page.ExecuteScriptAsync("chat.querySelector('#remove').click();chat.querySelector('#tools').click()");
        await Wait(page,"chat.querySelector('.file').hidden && !!document.querySelector('body.station-ask #center.ask-home textarea') && !document.querySelector('.app-shell').inert","The original tools did not open.");
        await page.ExecuteScriptAsync("""
            const circle = document.querySelector('#center');
            const summary = circle.querySelector('.ask-options summary');
            const originalDiameter = circle.getBoundingClientRect().width;
            const draft = circle.querySelector('textarea');
            draft.value = 'Station draft'; draft.dispatchEvent(new Event('input',{bubbles:true}));
            summary.click();
            """);
        await Wait(page,"circle.getBoundingClientRect().width > originalDiameter","Options did not enlarge the circle.");
        await Wait(page,"""
        (() => {
            const r = circle.getBoundingClientRect(), radius = r.width / 2;
            const panel = circle.querySelector('.orbit-ask');
            return r.width === r.height && panel.scrollHeight <= panel.clientHeight + 1 &&
                [...circle.querySelectorAll('.ask-options summary,.ask-options label,.ask-options p')].every(el => {
                    const b = el.getBoundingClientRect();
                    const x = Math.max(Math.abs(b.left-r.left-radius),Math.abs(b.right-r.left-radius));
                    const y = Math.max(Math.abs(b.top-r.top-radius),Math.abs(b.bottom-r.top-radius));
                    return Math.hypot(x,y) < radius;
                });
        })()
        ""","The settings did not fit within the circular edge.");
        await page.ExecuteScriptAsync("circle.querySelector('[name=private]').click()");
        using (var capture = File.Create(Path.Combine(output,"ask-options.png")))
            await page.CapturePreviewAsync(CoreWebView2CapturePreviewImageFormat.Png,capture);
        await shell.ExecuteScriptAsync("document.querySelector('.primary-nav button').click()");
        await Wait(shell,activeTab + " === 'home'","Home did not resume.");
        await shell.ExecuteScriptAsync("[...document.querySelectorAll('.primary-nav button')].find(b=>b.textContent.startsWith('Ask Parallax')).click()");
        await Wait(shell,activeTab + " === " + JsonSerializer.Serialize(tab),"The sidebar opened a second Ask tab.");
        await shell.ExecuteScriptAsync("window.station.openAsk()");
        await Task.Delay(250);
        if (!host.IsPageVisible(pageId)) throw new InvalidOperationException("Selecting the open Ask tab hid its contents.");
        await Wait(page,"!chat.host.hidden && text.value.startsWith('What does')","Returning to Ask lost the chat draft.");
        await page.ExecuteScriptAsync("chat.querySelector('#tools').click()");
        if (host.BrowserPageCount != 1 || await page.ExecuteScriptAsync("draft.value==='Station draft' && circle.querySelector('[name=private]').checked") != "true")
            throw new InvalidOperationException("Returning to Ask lost the draft or the privacy choice.");
        await page.ExecuteScriptAsync("summary.click()");
        await Wait(page,"Math.abs(circle.getBoundingClientRect().width-originalDiameter)<1","The circle did not return to its original size. Initially " + await page.ExecuteScriptAsync("originalDiameter") + "px at current viewport " + await page.ExecuteScriptAsync("[innerWidth,innerHeight]"));
        await page.ExecuteScriptAsync("circle.querySelector('[data-sample]').click()");
        await Wait(page,"!!document.querySelector('#center.ask-workspace .ask-frame img[src]')?.naturalWidth","The sample photo did not open.");
        await page.ExecuteScriptAsync("document.querySelector('#center [data-edit]').click()");
        await Wait(page,"!!document.querySelector('#center .ask-status[data-status=completed]') && document.querySelector('#center [data-save]')?.href && document.querySelector('#center .ask-comparison figure:last-child img')?.naturalWidth === 1024","The routed photo edit did not return the square image.");
        await page.ExecuteScriptAsync("text.value='';text.dispatchEvent(new Event('input',{bubbles:true}))");
        await shell.ExecuteScriptAsync("document.querySelector('.primary-nav button').click()");
        await Wait(shell,activeTab + " === 'home'","Could not reach Home.");
        await shell.ExecuteScriptAsync("""
            const input = document.querySelector('.command-input input');
            Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'Which error code appears in this screenshot? Reply only with the digits.');
            input.dispatchEvent(new Event('input',{bubbles:true}));
            """);
        await shell.ExecuteScriptAsync("input.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}))");
        await Wait(page,"!chat.host.hidden && text.value.startsWith('Which error code')","Home did not transfer its prompt.");
        File.WriteAllText(Path.Combine(output,"fixture","screenshot.html"),"""
            <!doctype html><body style="margin:80px;font:42px Arial;background:white;color:black">Error code 57491</body>
            """);
        await shell.ExecuteScriptAsync("window.station.openBrowser('https://station-check.invalid/screenshot.html','Screenshot',{forceInside:true})");
        await Wait(shell,"!!document.querySelector('.tab-pane.active .browser-page:not(.station-ask-page) [aria-label=\"Add screenshot to Ask Parallax\"]:not(:disabled)')","The screenshot action did not appear.");
        var fixture = host.PageCore(host.BrowserPageIds.Single(id=>id!=pageId));
        await Wait(fixture,"document.body?.textContent.includes('57491') && innerWidth>400","The screenshot fixture did not load.");
        await shell.ExecuteScriptAsync("document.querySelector('.tab-pane.active [aria-label=\"Add screenshot to Ask Parallax\"]').click()");
        await Wait(page,"chat.querySelector('#zoom img').naturalWidth>400 && text.value.startsWith('Which error code') && !chat.querySelector('#send').disabled","The browser screenshot did not reach the existing draft.");
        if (await page.ExecuteScriptAsync("chat.querySelectorAll('article').length") != "0")
            throw new InvalidOperationException("The browser screenshot was sent without confirmation.");
        using (var capture = File.Create(Path.Combine(output,"ask-chat.png")))
            await page.CapturePreviewAsync(CoreWebView2CapturePreviewImageFormat.Png,capture);
        await shell.ExecuteScriptAsync("document.querySelector('[data-provider=openai]').click()");
        await Wait(shell,"document.querySelector('.provider-form textarea')?.value.startsWith('Which error code') && document.querySelector('.cloud-attachment img')?.naturalWidth>400 && document.querySelector('.provider-form [type=submit]').disabled && document.querySelector('.provider-heading select')?.value === 'gpt-6.3-astra' && !document.querySelector('.provider-heading select').disabled","OpenAI did not show the unsent screenshot with a disabled send button.");
        if (host.IsPageVisible(pageId)) throw new InvalidOperationException("The hosted page covered the local provider composer.");
        await shell.ExecuteScriptAsync("document.querySelector('[data-provider=parallax]').click()");
        await Wait(shell,"!!document.querySelector('.station-ask-page .browser-region')","The hosted chat did not resume.");
        await Wait(page,"chat.querySelector('#zoom img').naturalWidth>400 && !chat.querySelector('#send').disabled","Switching providers lost the original screenshot.");
        await page.ExecuteScriptAsync("chat.querySelector('#private').click(); chat.querySelector('#send').click()");
        await Wait(page,"chat.querySelector('article') && !chat.querySelector('.pending')","No reply to the screenshot.");
        File.WriteAllText(Path.Combine(output,"ask-response.txt"),await page.ExecuteScriptAsync("chat.querySelector('article').textContent"));
        await Wait(page,"chat.querySelector('article p')?.textContent.includes('57491') && !chat.querySelector('.warn')","The connected resource could not answer the screenshot question.");
        await page.ExecuteScriptAsync("""
            text.value='Repeat the error code from the previous message. Reply only with the digits.';
            text.dispatchEvent(new Event('input',{bubbles:true}));chat.querySelector('#send').click();
            """);
        await Wait(page,"chat.querySelectorAll('article').length===2 && !chat.querySelector('.pending')","No reply to the follow-up.");
        File.AppendAllText(Path.Combine(output,"ask-response.txt"),await page.ExecuteScriptAsync("chat.querySelectorAll('article')[1].textContent"));
        if (await page.ExecuteScriptAsync("chat.querySelectorAll('article')[1].querySelector('p')?.textContent.includes('57491') && !chat.querySelector('.warn')") != "true")
            throw new InvalidOperationException("The follow-up lost its context.");
        using (var capture = File.Create(Path.Combine(output,"ask-conversation.png")))
            await page.CapturePreviewAsync(CoreWebView2CapturePreviewImageFormat.Png,capture);
        await shell.ExecuteScriptAsync("window.station.focusSearch()");
        await Wait(shell,activeTab + " === 'home' && document.activeElement === input","Home search did not regain focus.");
        await shell.ExecuteScriptAsync("""
            const screenshot = document.createElement('canvas');
            screenshot.width=560;
            const drawing = screenshot.getContext('2d');
            drawing.fillStyle = 'white'; drawing.fillRect(0,0,560,150);
            drawing.fillStyle = '#26103a'; drawing.font = '34px Arial'; drawing.fillText('Station screenshot',30,85);
            screenshot.toBlob(blob => {
                const clipboardData = new DataTransfer();
                clipboardData.items.add(new File([blob],'home.png',{type:'image/png'}));
                input.dispatchEvent(new ClipboardEvent('paste',{clipboardData,bubbles:true,cancelable:true}));
            });
            """);
        await Wait(page,"chat.querySelector('#zoom img').naturalWidth === 560 && chat.querySelectorAll('article').length === 2","Home paste did not stage an unsent follow-up.");
        await Wait(shell,activeTab + " === " + JsonSerializer.Serialize(tab),"Home paste opened another chat.");
        await shell.ExecuteScriptAsync("document.querySelector('[data-provider=anthropic]').click()");
        await Wait(shell,"document.querySelector('.provider-heading select')?.value === 'claude-opus-5-6' && !document.querySelector('.provider-heading select').disabled && document.querySelector('.provider-intro').textContent.includes('private Parallax draft') && !document.querySelector('.provider-context,.cloud-attachment') && document.querySelector('.provider-form textarea').value === '' && document.querySelector('.provider-form [type=submit]').disabled","Private messages or the private attachment crossed into Anthropic.");
        await shell.ExecuteScriptAsync("""
            screenshot.toBlob(blob => {
                const clipboardData = new DataTransfer();
                clipboardData.items.add(new File([blob],'cloud.png',{type:'image/png'}));
                document.querySelector('.provider-form textarea').dispatchEvent(new ClipboardEvent('paste',{clipboardData,bubbles:true,cancelable:true}));
            });
            """);
        await Wait(shell,"document.querySelector('.cloud-attachment img')?.naturalWidth === 560","Pasting into Anthropic did not prepare a screenshot.");
        using (var capture = File.Create(Path.Combine(output,"provider-chat.png")))
            await shell.CapturePreviewAsync(CoreWebView2CapturePreviewImageFormat.Png,capture);
        await shell.ExecuteScriptAsync("""
            const models = document.querySelector('.provider-heading select');
            models.value = 'claude-fable-5-2'; models.dispatchEvent(new Event('change',{bubbles:true}));
            """);
        await Wait(shell,"document.querySelector('.provider-heading span')?.textContent === 'claude-fable-5-2' && !!document.querySelector('.model-notice')","The Anthropic model picker did not apply the selected model.");
        await shell.ExecuteScriptAsync("document.querySelector('.cloud-attachment [aria-label]').click();document.querySelector('[data-provider=auto]').click()");
        await Wait(shell,"document.querySelector('.route-preview select')?.disabled && document.querySelector('.route-preview').innerText.includes('Private resources only')","Auto did not honor the private conversation.");
        await shell.ExecuteScriptAsync("""
            const autoInput = document.querySelector('.provider-form textarea');
            Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(autoInput,'Repeat the number 36527. Reply only with digits.');
            autoInput.dispatchEvent(new Event('input',{bubbles:true}));
            """);
        await Wait(shell,"!document.querySelector('.provider-form [type=submit]').disabled && document.querySelector('.provider-form [type=submit]').textContent.includes('Parallax')","Auto could not use private resources.");
        await shell.ExecuteScriptAsync("document.querySelector('.provider-form [type=submit]').click()");
        await Wait(shell,"document.querySelector('.provider-log article > p')?.textContent.includes('36527')","Auto did not return a private reply.");
        await Wait(page,"chat.querySelector('#zoom img').naturalWidth === 560 && chat.querySelectorAll('article').length === 2","Auto overwrote the original Parallax draft.");
        using (var capture = File.Create(Path.Combine(output,"auto-chat.png")))
            await shell.CapturePreviewAsync(CoreWebView2CapturePreviewImageFormat.Png,capture);
        File.WriteAllText(Path.Combine(output,"ask-passed.txt"),"Chat, image paste, Home draft, tab capture, private screenshot question, follow-up, options, 1024px photo edit, model selection, private context isolation and Auto delegation passed.");
    }

    private static async Task Wait(CoreWebView2 page,string expression,string failure)
    {
        for (int attempt = 0; attempt < 240; attempt++)
        {
            if (await page.ExecuteScriptAsync(expression) == "true") return;
            await Task.Delay(200);
        }
        throw new TimeoutException(failure);
    }
}
