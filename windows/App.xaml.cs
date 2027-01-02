using System.IO;
using System.Windows;
using System.Text.Json;

namespace Parallax.Station;

public partial class App : Application
{
    private readonly CancellationTokenSource activation = new();
    protected override void OnExit(ExitEventArgs e) { AgentMonitor.Stop(); activation.Cancel(); base.OnExit(e); }
    private async void OnStartup(object sender, StartupEventArgs e)
    {
        // Resolve this mode before creating any Station runtime or handling links.
        if (e.Args.FirstOrDefault() is "--router-debug" or "--check-router-debug")
        {
            bool check = e.Args[0] == "--check-router-debug";
            if (e.Args.Length != (check ? 2 : 1)) { Shutdown(2); return; }
            try
            {
                var debug = new RouterDebugWindow();
                MainWindow = debug;
                debug.Show();
                await debug.StartAsync(check ? Path.GetFullPath(e.Args[1]) : null);
                if (check) Shutdown(0);
            }
            catch (Exception error)
            {
                if (check)
                {
                    Directory.CreateDirectory(e.Args[1]);
                    File.WriteAllText(Path.Combine(e.Args[1], "failure.txt"), error.ToString());
                }
                else if (MainWindow?.IsVisible == true)
                    MessageBox.Show(error.Message, "Parallax Router Debug", MessageBoxButton.OK, MessageBoxImage.Error);
                Shutdown(1);
            }
            return;
        }
        if (e.Args.Length == 2 && e.Args[0] is "--check-computers" or "--check-positronic" or "--check-plexus" or "--check-unravel")
        {
            try { await LiveSignInChecks.CheckAccount(e.Args[1], e.Args[0][8..]); Shutdown(0); }
            catch (Exception error)
            {
                File.WriteAllText(Path.Combine(e.Args[1], "failure.txt"), error.GetType().Name);
                Shutdown(1);
            }
            return;
        }
        if (e.Args.Length == 2 && e.Args[0] == "--check-shared-sign-in")
        {
            try { await LiveSignInChecks.Run(e.Args[1]); Shutdown(0); }
            catch(Exception error) { Directory.CreateDirectory(e.Args[1]); File.WriteAllText(Path.Combine(e.Args[1],"failure.txt"),error.ToString()); Shutdown(1); }
            return;
        }
        if (e.Args.Length == 2 && e.Args[0] == "--verify-context")
        {
            try { StationContextChecks.VerifyRestart(e.Args[1]); Shutdown(0); }
            catch (Exception error) { File.WriteAllText(Path.Combine(e.Args[1],"context-restart-failure.txt"),error.ToString()); Shutdown(1); }
            return;
        }
        bool checkStartup = e.Args.Length == 2 && e.Args[0] == "--check-ask-startup";
        bool checkAsk = e.Args.Length == 2 && e.Args[0] == "--check-live-ask";
        string? output = e.Args.Length == 2 && (checkStartup || checkAsk || e.Args[0] == "--smoke-test") ? Path.GetFullPath(e.Args[1]) : null;
        try
        {
            if (output is not null)
            {
                Directory.CreateDirectory(Path.Combine(output,"fixture"));
                File.WriteAllText(Path.Combine(output,"fixture","station-proof.txt"),"An isolated terminal working-directory fixture.");
            }
            bool web = e.Args.FirstOrDefault() == "--browser-url";
            Uri? target = StationLinks.Activation(e.Args);
            if(target is not null && await StationLinks.Forward(target,web:web)) { Shutdown(0); return; }
            var window = new MainWindow(output); MainWindow = window; window.Show();
            if (output is null)
            {
                if (e.Args.Length == 0 || target is not null)
                {
                    Kontakt = new KontaktWorker(Path.Combine(StationServices.StateDirectory, "Kontakt"),
                        KontaktInstallation.Default, KontaktInstallation.Inventory);
                    _ = Kontakt.Act(target is null ? "startup" : "check");
                }
                async Task Open(Uri uri,bool browsing)
                {
                    var selected=Windows.OfType<MainWindow>().FirstOrDefault(w=>w.IsActive) ?? Windows.OfType<MainWindow>().LastOrDefault() ?? window;
                    if(selected.WindowState==WindowState.Minimized)selected.WindowState=WindowState.Normal;
                    selected.Activate();
                    await selected.WebHost.Ready;
                    for(int attempt=0;attempt<400;attempt++)
                    {
                        if(await selected.WebHost.Browser.ExecuteScriptAsync("window.station.bootstrapped===true")=="true")break;
                        await Task.Delay(100);
                    }
                    selected.Activate();
                    if (browsing) { await selected.WebHost.OpenWebLink(uri); return; }
                    await selected.WebHost.Browser.ExecuteScriptAsync("window.station.openBrowser("+JsonSerializer.Serialize(uri.AbsoluteUri)+",'Browser',{forceInside:true})");
                }
                async Task Receive(Uri uri, bool browsing)
                {
                    try { await Dispatcher.InvokeAsync(()=>Open(uri,browsing)).Task.Unwrap(); }
                    catch (Exception) when (activation.IsCancellationRequested) { }
                    catch (Exception) { MessageBox.Show("Station could not open this link. Try again in an active window.", "Parallax Station"); }
                }
                _ = StationLinks.Listen(uri=>Receive(uri,false),activation.Token);
                _ = StationLinks.Listen(uri=>Receive(uri,true),activation.Token,web:true);
                if(target is not null)await Open(target,web);
                return;
            }
            if (checkStartup) await StationAskStartupChecks.Run(window.WebHost,output);
            else if (checkAsk) await StationAskChecks.Run(window.WebHost,output);
            else await WebShellChecks.Run(window,output);
            Shutdown(0);
        }
        catch (Exception error)
        {
            if (output is not null) { Directory.CreateDirectory(output); File.WriteAllText(Path.Combine(output,"failure.txt"),error.ToString()); }
            else MessageBox.Show(error.Message,"Parallax Station",MessageBoxButton.OK,MessageBoxImage.Error);
            Shutdown(1);
        }
    }
}
