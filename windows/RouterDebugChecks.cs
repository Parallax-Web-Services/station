using System.Diagnostics;
using System.IO;
using System.Text.Json;
using Microsoft.Web.WebView2.Core;

namespace Parallax.Station;

// Exercise the real packaged UI, with synthetic prompts and a separate disposable profile.
internal static class RouterDebugChecks
{
    internal static async Task Run(CoreWebView2 core, bool local, string output)
    {
        var browser = core.Settings;
        if (!core.Profile.IsInPrivateModeEnabled || browser.IsWebMessageEnabled || browser.AreHostObjectsAllowed)
            throw new InvalidOperationException("Router Debug must use an isolated view without a native bridge.");

        async Task Wait(string condition, string message)
        {
            var timer = Stopwatch.StartNew();
            while (timer.Elapsed < TimeSpan.FromSeconds(15))
            {
                if (await core.ExecuteScriptAsync(condition) == "true") return;
                await Task.Delay(25);
            }
            throw new TimeoutException(message);
        }

        async Task<JsonElement> Decision()
        {
            await Wait("!el('result').hidden && !el('editor').disabled", "No routing result appeared.");
            return JsonSerializer.Deserialize<JsonElement>(await core.ExecuteScriptAsync("JSON.parse(el('json').textContent)"));
        }

        async Task Capture(string name)
        {
            await core.ExecuteScriptAsync("requestAnimationFrame(()=>requestAnimationFrame(()=>window.painted=true))");
            await Wait("window.painted===true", "The result did not paint.");
            await core.ExecuteScriptAsync("window.painted=false");
            using var image = File.Create(Path.Combine(output, name + ".png"));
            await core.CapturePreviewAsync(CoreWebView2CapturePreviewImageFormat.Png, image);
        }

        await Wait("document.querySelector('#prompt:enabled') != null", "Router Debug did not start.");
        await core.ExecuteScriptAsync("window.el = id => document.getElementById(id)");
        await Wait("!window.station && document.activeElement===el('prompt')", "The editor did not start independently.");
        await core.ExecuteScriptAsync("document.querySelector('[data-example=\"0\"]').click()");
        var first = await Decision();
        var classifier = first.GetProperty("classifier");
        if (first.ToString().Contains("invoice screen") ||
            (local ? classifier.GetProperty("status").GetString() != "ok" ||
                     !classifier.GetProperty("cold").GetBoolean() ||
                     first.GetProperty("actual").GetString() != "code" ||
                     !first.GetProperty("ranking").GetProperty("used").GetBoolean()
                   : classifier.GetProperty("status").GetString() != "absent"))
            throw new InvalidOperationException("The initial classifier or ranking did not match the package.");
        await Capture("router-debug");

        if (local)
        {
            await core.ExecuteScriptAsync("el('openai').click()");
            var alternate = await Decision();
            if (alternate.GetProperty("auto").GetProperty("model").GetProperty("provider").GetString() != "anthropic" ||
                alternate.GetProperty("classifier").GetProperty("ms").GetDouble() != classifier.GetProperty("ms").GetDouble())
                throw new InvalidOperationException("Provider changes must reuse the classifier measurement.");
            await core.ExecuteScriptAsync("el('openai').click()");
        }
        await core.ExecuteScriptAsync("el('suite').click()");
        await Decision();
        await Wait("el('rows').children.length===8", "Missing batch cases.");
        var summary = await core.ExecuteScriptAsync("el('stats').textContent");
        if (local && !summary.Contains("8/8")) throw new InvalidOperationException("Unexpected example results.");
        await core.ExecuteScriptAsync("el('rows').lastElementChild.click()");
        var mixed = await Decision();
        if (local && (!mixed.GetProperty("classifier").GetProperty("abstained").GetBoolean() ||
                      mixed.GetProperty("classifier").GetProperty("cold").GetBoolean() ||
                      mixed.GetProperty("auto").GetProperty("specialist").GetString() != "parallax"))
            throw new InvalidOperationException("Expected a warm deferral to the generalist.");
        await Capture("router-batch");
        await core.ExecuteScriptAsync("el('entire').click()");
        await Wait("JSON.parse(el('json').textContent).results.length===8 && !el('json').textContent.includes('invoice screen')",
            "The batch trace included test text or omitted a result.");

        await core.ExecuteScriptAsync("el('single').click(); el('private').click(); el('all').click(); el('run').click()");
        var restricted = await Decision();
        if (restricted.GetProperty("eligible").GetBoolean() ||
            (local && restricted.GetProperty("classifier").GetProperty("status").GetString() != "skipped") ||
            !restricted.GetProperty("auto").GetProperty("locked").GetBoolean())
            throw new InvalidOperationException("A private-only run must skip classification in Auto mode.");
        await core.ExecuteScriptAsync("el('reset').click(); el('batch').click()");
        await Wait("!el('prompt').value && el('result').hidden && !el('json').textContent && !el('rows').children.length",
            "Reset left a prompt or result visible.");
        var resources = JsonSerializer.Deserialize<string[]>(await core.ExecuteScriptAsync(
            "performance.getEntriesByType('resource').map(r=>r.name)"))!;
        if (resources.Any(url => !url.StartsWith("https://router-debug.invalid/", StringComparison.Ordinal) ||
            url.EndsWith("/shell.js") || url.EndsWith("/bridge.js") || (!local && url.Contains("/parallax-router/"))))
            throw new InvalidOperationException("Unexpected resource in Router Debug.");
        var report = new { local, first, mixed, restricted, batch = JsonSerializer.Deserialize<string>(summary), resources };
        File.WriteAllText(Path.Combine(output, "router-debug.json"),
            JsonSerializer.Serialize(report, new JsonSerializerOptions { WriteIndented = true }));
    }
}
