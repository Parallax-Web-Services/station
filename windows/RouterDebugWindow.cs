using System.IO;
using System.Windows;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.Wpf;

namespace Parallax.Station;

// A separate WebView with no Station runtime, account profile, bridge or send handler.
internal sealed class RouterDebugWindow : Window
{
    private const string Origin = "https://router-debug.invalid/";
    private static readonly string Shell = Path.Combine(AppContext.BaseDirectory, "Assets", "Shell");
    private readonly WebView2 browser = new() { DefaultBackgroundColor = System.Drawing.Color.FromArgb(16, 14, 24) };

    internal RouterDebugWindow()
    {
        Title = "Parallax Router Debug";
        Icon = BitmapFrame.Create(new Uri("pack://application:,,,/Assets/Parallax.ico"));
        Width = Math.Min(1160, SystemParameters.WorkArea.Width);
        Height = Math.Min(810, SystemParameters.WorkArea.Height);
        MinWidth = 600;
        MinHeight = 480;
        WindowStartupLocation = WindowStartupLocation.CenterScreen;
        Background = new SolidColorBrush(Color.FromRgb(16, 14, 24));
        Content = browser;
        Closed += (_, _) => browser.Dispose();
    }

    internal async Task StartAsync(string? output)
    {
        browser.CreationProperties = new CoreWebView2CreationProperties
        {
            UserDataFolder = Path.Combine(output ?? Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                "Parallax", "RouterDebug"),
            IsInPrivateModeEnabled = true,
            AdditionalBrowserArguments = "--disable-background-networking --disable-sync"
        };
        await browser.EnsureCoreWebView2Async();
        var core = browser.CoreWebView2;
        core.Settings.AreHostObjectsAllowed = false;
        core.Settings.IsWebMessageEnabled = false;
        core.Settings.IsGeneralAutofillEnabled = false;
        core.Settings.IsPasswordAutosaveEnabled = false;
        core.Settings.AreDefaultContextMenusEnabled = false;
        core.Settings.AreBrowserAcceleratorKeysEnabled = false;
        core.Settings.AreDevToolsEnabled = false;
        core.NewWindowRequested += (_, e) => e.Handled = true;
        core.LaunchingExternalUriScheme += (_, e) => e.Cancel = true;
        core.PermissionRequested += (_, e) => e.State = CoreWebView2PermissionState.Deny;
        core.DownloadStarting += (_, e) => e.Cancel = true;

        // Follow the same opt-in marker as Ask. Never load the shell itself.
        bool local = File.ReadAllText(Path.Combine(Shell, "index.html")).Contains("name=\"parallax-router\"");
        string page = Origin + "router-debug.html" + (local ? "?local=1" : "");
        core.NavigationStarting += (_, e) => e.Cancel = e.Uri != page;
        core.AddWebResourceRequestedFilter("*", CoreWebView2WebResourceContext.All, CoreWebView2WebResourceRequestSourceKinds.All);
        core.WebResourceRequested += (_, e) =>
        {
            var uri = e.Request.Uri;
            string? name = uri == page ? "router-debug.html" :
                uri.StartsWith(Origin, StringComparison.Ordinal) ? uri[Origin.Length..] : null;
            string? type = name switch
            {
                "router-debug.html" => "text/html; charset=utf-8",
                "router-debug.css" => "text/css",
                "router-debug.mjs" or "router-probe.mjs" or "slipstream-v1.mjs" or "route-observations.mjs" => "text/javascript",
                "chat-models.json" => "application/json",
                "assets/parallax-mark.svg" => "image/svg+xml",
                "fonts/inter.woff2" => "font/woff2",
                "favicon.ico" => "image/x-icon",
                "parallax-router/worker.js" or "parallax-router/rank.js" when local => "text/javascript",
                "parallax-router/tokenizer.json" when local => "application/json",
                "parallax-router/runtime.wasm" when local => "application/wasm",
                "parallax-router/slipstream.onnx" when local => "application/octet-stream",
                _ => null
            };
            if (type != null && e.Request.Method == "GET")
            {
                try
                {
                    var stream = File.OpenRead(Path.Combine(Shell, name!));
                    e.Response = core.Environment.CreateWebResourceResponse(stream, 200, "OK",
                        $"Content-Type: {type}\r\nCache-Control: no-store\r\nX-Content-Type-Options: nosniff\r\n" +
                        "Content-Security-Policy: default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; " +
                        "style-src 'self'; font-src 'self'; img-src 'self'; connect-src 'self'; worker-src 'self'; " +
                        "base-uri 'none'; form-action 'none'; frame-ancestors 'none'");
                    return;
                }
                catch (IOException) { }
                catch (UnauthorizedAccessException) { }
            }
            e.Response = core.Environment.CreateWebResourceResponse(null, 404, "Not Found", "");
        };
        browser.Focus();
        core.Navigate(page);
        if (output != null) await RouterDebugChecks.Run(core, local, output);
    }
}
