using System.ComponentModel;
using System.Diagnostics;
using System.Text.Json;
using System.Windows;
using Microsoft.Win32;

namespace Parallax.Station;

public partial class App
{
    internal KontaktWorker? Kontakt { get; private set; }
    private bool awaitingWorker, readyToClose;

    internal static MessageBoxResult FinishRender(Window window) => MessageBox.Show(window,
        "Kontakt is rendering. Choose Yes to finish the current render first. Choose No to interrupt it and risk losing the render.",
        "Wait for Kontakt?", MessageBoxButton.YesNoCancel, MessageBoxImage.Warning, MessageBoxResult.Yes);

    internal async void ClosingStation(object? sender, CancelEventArgs e)
    {
        if (readyToClose || Kontakt == null || sender is not MainWindow window ||
            Windows.OfType<MainWindow>().Any(other => other != window && other.IsVisible)) return;
        e.Cancel = true;
        if (awaitingWorker) return;
        awaitingWorker = true;
        try
        {
            await Task.Yield();
            var status = await Task.Run(Kontakt.Status);
            var choice = status.Rendering && status.State == "rendering" ? FinishRender(window) : MessageBoxResult.Yes;
            if (choice == MessageBoxResult.Cancel) return;
            await Kontakt.CloseAsync(choice == MessageBoxResult.No);
            readyToClose = true;
            window.Close();
        }
        catch { MessageBox.Show(window, "Station could not request a safe stop. Check local permissions and try again.", "Kontakt"); }
        finally { awaitingWorker = false; }
    }
}

public sealed partial class StationWebHost
{
    private const string Release = "cc892f8e6006ee5cbbfda1d7e0df1a9d3a4bffdd";
    private const string Project = "https://gitlab.com/ThetaLabs/unravel/-/";
    internal int KontaktRequests { get; private set; }

    private async Task<object?> KontaktAction(string method, JsonElement parameters)
    {
        // This handler is only attached to CoreWebView2.WebMessageReceived (top level).
        // No frame handler or RemoteView forwards requests here.
        KontaktRequests++;
        if (method == "kontakt.status" && (isolated || Application.Current is not App { Kontakt: not null })) return null;
        if (isolated || Application.Current is not App { Kontakt: { } worker } ||
            parameters.ValueKind != JsonValueKind.Object || parameters.EnumerateObject().Any())
            throw new InvalidOperationException("Kontakt controls are unavailable.");
        await Task.Yield(); // Leave WebView2's callback before entering a native dialog.
        var owner = Window.GetWindow(this);
        if (disposed || owner == null || Browser.CoreWebView2.Source != Address)
            throw new InvalidOperationException("Open the local Station window.");
        try
        {
            var status = await Task.Run(worker.Status);
            switch (method)
            {
                case "kontakt.status": return status;
                case "kontakt.check": return await worker.Act("check");
                case "kontakt.start": return await worker.Act("start");
                case "kontakt.enable": return await worker.Act("enable");
                case "kontakt.disable": return await worker.Act("disable");
                case "kontakt.stop":
                case "kontakt.restart":
                    bool restart = method == "kontakt.restart";
                    var choice = status.Rendering ? App.FinishRender(owner) : MessageBoxResult.Yes;
                    if (choice == MessageBoxResult.Cancel) return status;
                    if (choice == MessageBoxResult.No) return await worker.Act(restart ? "interruptRestart" : "interrupt");
                    return await worker.Act(restart ? "restart" : "stop");
                case "kontakt.locate" when !status.Owned:
                    var picker = new OpenFolderDialog { Title = "Select your installed Unravel InstrumentWorker folder" };
                    if (picker.ShowDialog(owner) != true || MessageBox.Show(owner,
                        $"Station will run the installed Python environment and worker code in this folder as you. Only trust a private Unravel installation you recognize.\n\n{picker.FolderName}",
                        "Trust this Kontakt installation?", MessageBoxButton.YesNo, MessageBoxImage.Warning, MessageBoxResult.No)
                        != MessageBoxResult.Yes) return status;
                    return await worker.Act("locate", picker.FolderName);
                case "kontakt.setup":
                    string address = Project + "blob/" + Release + "/docs/private-instrument-worker.md";
                    Process.Start(new ProcessStartInfo(address) { UseShellExecute = true });
                    return status;
                case "kontakt.update" when !status.Owned:
                    return await worker.Act("update", confirmLegacy: () => Dispatcher.Invoke(() =>
                        !disposed && owner.IsVisible && Browser.CoreWebView2.Source == Address &&
                        MessageBox.Show(owner,
                            "The updater found an empty legacy lock directory and no running worker. Remove just this directory and finish the update? Your enrollment, presets and render history will stay in place.",
                            "Recover Kontakt worker", MessageBoxButton.YesNo, MessageBoxImage.Question, MessageBoxResult.No)
                        == MessageBoxResult.Yes));
            }
        }
        catch { throw new InvalidOperationException("Station could not complete the Kontakt action. Check local access and try again."); }
        throw new InvalidOperationException("This Kontakt action is unavailable.");
    }
}
