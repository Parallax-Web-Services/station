using System.IO;
using System.Text.Json;

namespace Parallax.Station;

public sealed partial class StationWebHost
{
    private readonly Dictionary<string,(string Workspace,CancellationTokenSource Cancellation)> openingAsk = new();

    // The shell owns the initial composer. Only the exact Ask address
    // may reserve a shell-generated ID. Keep this controller hidden until
    // sign-in, navigation and the normal credential-form check all finish.
    private async Task<object> PrepareAsk(string id, Uri address, string workspace)
    {
        if (address.AbsoluteUri != AskAddress || !Guid.TryParseExact(id,"N",out _) || openingAsk.ContainsKey(id))
            throw new InvalidOperationException("Invalid Ask tab.");
        if (pages.TryGetValue(id,out var prior))
        {
            // A retry may only replace its own failed, hidden Ask connection.
            if (!prior.FailedAsk || prior.Workspace != workspace || prior == activePage)
                throw new InvalidOperationException("This Ask tab is already open.");
            RemovePage(id,prior);
        }
        using var opening = new CancellationTokenSource(TimeSpan.FromSeconds(55));
        openingAsk.Add(id,(workspace,opening));
        var token = opening.Token;
        void Check()
        {
            token.ThrowIfCancellationRequested();
            if (disposed || workspace != Runtime.ContextKey)
                throw new InvalidOperationException("Return to this workspace to continue.");
        }
        RemoteView? view = null;
        try
        {
            view = await CreatePage(id,workspace,token);
            Check();
            var core = view.Core;
            bool signedIn = await SharedSignIn(view,address,token);
            Check();
            if (!signedIn && Runtime.SharedSignInAvailable && !(isolated && !LiveSignInCheck))
                throw new IOException("Could not sign into this workspace. Try again.");
            if (!signedIn && !await NavigateAndWait(core,AskAddress,() => core.Navigate(AskAddress),token))
                throw new IOException("Parallax could not connect. Try again.");
            Check();
            // NavigationCompleted also runs the asynchronous page safety check.
            while (view.Checking && !view.AuthenticationRequired && core.Source == AskAddress)
            {
                await Task.Delay(20,token);
                Check();
            }
            if (view.AuthenticationRequired || core.Source != AskAddress || view.Checking ||
                await core.ExecuteScriptAsync("location.href === '" + AskAddress + "' && typeof document.getElementById('parallax-chat')?.compose === 'function'") != "true")
                throw new IOException("Parallax is unavailable. Check the connection or sign in and try again.");
            Check();
            return new { id, workspace, url = AskAddress };
        }
        catch
        {
            if (view != null) view.FailedAsk = true;
            throw;
        }
        finally { openingAsk.Remove(id); }
    }

    private void RemovePage(string id, RemoteView page)
    {
        page.AuthCancellation?.Cancel();
        Children.Remove(page.Control);
        page.WebView.Dispose();
        pages.Remove(id);
        if (activePage == page) activePage = null;
    }

    private static readonly Lazy<string> FirstAction = new(() => File.ReadAllText(
        Path.Combine(AppContext.BaseDirectory,"Assets","Shell","ask-handoff.js")));

    private async Task StartConversation(RemoteView page, string action, string draft, string ticket)
    {
        if (action is not ("compose" or "send" or "tools" or "history") || !Guid.TryParseExact(ticket,"D",out _))
            throw new InvalidOperationException("Unknown Ask action.");
        var core = page.Core;
        var navigation = page.NavigationId;
        bool Current() => !disposed && !page.WebLink && page.Owner == this && page.Workspace == Runtime.ContextKey &&
            page.NavigationId == navigation && !page.Checking && !page.AuthenticationRequired && core.Source == AskAddress;
        if (!Current()) throw new InvalidOperationException("The Ask session changed.");
        // The script stages the draft first. Image decoding is asynchronous, so
        // commit only after the exact attachment, text and privacy choice agree.
        var command = "(" + FirstAction.Value + "\n)(" + JsonSerializer.Serialize(ticket) + "," +
            JsonSerializer.Serialize(action) + "," + draft + ")";
        var result = await core.ExecuteScriptAsync(command);
        for (int i=0; result == "\"preparing\"" && i<400; ++i)
        {
            await Task.Delay(25);
            if (!Current()) throw new InvalidOperationException("The Ask session changed.");
            result = await core.ExecuteScriptAsync("location.href === '" + AskAddress +
                "' ? document.getElementById('parallax-chat')?.finishStationDraft?.('" + ticket + "') : null");
        }
        if (result != "\"\"")
            throw new InvalidOperationException("Parallax could not accept the draft. Check Recent before retrying.");
        page.FocusOnShow = true;
    }
}
