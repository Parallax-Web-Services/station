using System.IO;
using System.Runtime.InteropServices;
using System.Text.Json;
using System.Windows;
using System.Windows.Interop;
using System.Windows.Media;
using System.Windows.Media.Imaging;

namespace Parallax.Station;

internal static class TitleBarChecks
{
    [DllImport("user32.dll")] private static extern IntPtr SendMessage(IntPtr hwnd, int message, IntPtr wParam, IntPtr lParam);

    internal static async Task Run(MainWindow window, string output)
    {
        var host = window.WebHost;
        var handle = new WindowInteropHelper(window).Handle;
        int Hit(double x, double y)
        {
            var point = host.PointToScreen(new Point(x, y));
            var position = ((int)point.Y << 16) | ((int)point.X & 0xffff);
            return (int)SendMessage(handle, 0x84 /* WM_NCHITTEST */, IntPtr.Zero, position);
        }
        async Task CheckFrame()
        {
            await Task.Delay(300);
            var layout = JsonSerializer.Deserialize<double[]>(await host.Browser.ExecuteScriptAsync("""
                ['.station-tab.selected', '.new-terminal-tab', '.titlebar-drag'].map(selector => {
                  const box = document.querySelector(selector).getBoundingClientRect();
                  return box.x + box.width/2;
                })
                """))!;
            var hits = layout.Select(x => Hit(x,22)).Append(Hit(host.ActualWidth-69,22)).ToArray();
            if (!hits.SequenceEqual(new[] { 1, 1, 2, 9 }))
                throw new InvalidOperationException($"Expected tab, plus, caption and maximize hit targets. Got {string.Join(",",hits)} at {string.Join(",",layout)}.");
            if (await host.Browser.ExecuteScriptAsync("""
                (() => {
                  const box = selector => document.querySelector(selector).getBoundingClientRect();
                  const viewport = box('.tab-pane.active .terminal-sessions'), screen = box('.terminal-view.active .xterm-screen');
                  const footer = box('.station-statusbar');
                  const label = document.querySelector('.station-tab.selected [role=tab] span');
                  return label.scrollWidth <= label.clientWidth && box('.station-titlebar').top === 0 && Math.abs(footer.bottom-innerHeight) <= 1 &&
                    screen.height > 0 && screen.bottom <= viewport.bottom - 7 && viewport.bottom <= footer.top + 1;
                })()
                """) != "true") throw new InvalidOperationException("The last terminal row or status bar is clipped.");
        }
        await CheckFrame();
        // A 1024 DIP window with the sidebar expanded to 560 leaves a 464 DIP terminal.
        if (await host.Browser.ExecuteScriptAsync("""
            (() => {
              const terminal = document.querySelector('.tab-pane.active .fluent-terminal');
              const width = terminal.style.width;
              try {
                terminal.style.width = '464px';
                const tabs = terminal.querySelector('.terminal-session-tabs');
                const controls = terminal.querySelector('.terminal-profile-controls');
                return tabs.clientWidth >= 130 && controls.scrollWidth <= controls.clientWidth + 1 &&
                  controls.getBoundingClientRect().right <= terminal.getBoundingClientRect().right;
              } finally { terminal.style.width = width; }
            })()
            """) != "true") throw new InvalidOperationException("A wide sidebar obscured the terminal sessions or shell controls.");
        if (Hit(300,1) != 12 /* HTTOP */) throw new InvalidOperationException("Top border cannot resize the window.");
        var dpi = VisualTreeHelper.GetDpi(window);
        var image = new RenderTargetBitmap((int)Math.Round(window.ActualWidth*dpi.DpiScaleX),(int)Math.Round(window.ActualHeight*dpi.DpiScaleY),
            dpi.PixelsPerInchX,dpi.PixelsPerInchY,PixelFormats.Pbgra32);
        image.Render(window);
        var encoder = new PngBitmapEncoder();
        encoder.Frames.Add(BitmapFrame.Create(image));
        using (var file = File.Create(Path.Combine(output,"station-titlebar.png"))) encoder.Save(file);
        SendMessage(handle, 0xA3 /* WM_NCLBUTTONDBLCLK */, 2 /* HTCAPTION */, IntPtr.Zero);
        if (window.WindowState != WindowState.Maximized) throw new InvalidOperationException("Double-clicking the caption did not maximize Station.");
        await CheckFrame();
        window.ToggleFullscreen();
        await Task.Delay(250);
        if (window.CaptionButtons.IsVisible || await host.Browser.ExecuteScriptAsync("document.documentElement.classList.contains('fullscreen')") != "true")
            throw new InvalidOperationException("Fullscreen did not hide the caption controls.");
        window.ToggleFullscreen();
        if (window.WindowState != WindowState.Maximized) throw new InvalidOperationException("Fullscreen lost the previous maximized state.");
        await CheckFrame();
        window.WindowState = WindowState.Normal;
        await CheckFrame();
    }
}
