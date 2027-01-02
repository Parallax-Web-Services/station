using System.Runtime.InteropServices;
using System.Windows;
using System.Windows.Automation;
using System.Windows.Controls;
using System.Windows.Interop;
using System.Windows.Input;
using System.Windows.Media;
using System.Windows.Shell;

namespace Parallax.Station;

public sealed partial class MainWindow : Window
{
    internal StationWebHost WebHost { get; }
    private readonly WindowChrome chrome;
    private WindowState? beforeFullscreen;
    private double dragStart;
    private const int WM_NCHITTEST = 0x84, WM_NCMOUSEMOVE = 0xA0, WM_NCMOUSELEAVE = 0x2A2;
    private const int HTCAPTION = 2, HTMAXBUTTON = 9;

    public MainWindow(string? testDirectory = null) : this(testDirectory,null) { }
    internal MainWindow(string? testDirectory,StationRuntime? runtime)
    {
        InitializeComponent();
        chrome = WindowChrome.GetWindowChrome(this);
        WebHost = new StationWebHost(testDirectory,runtime);
        Frame.Children.Insert(0,WebHost);
        CaptionButtons.PreviewKeyDown += (_, e) =>
        {
            if (WebHost.HandleShortcut(e.Key,Keyboard.Modifiers,remote:false)) e.Handled = true;
        };
        SourceInitialized += (_, _) => ((HwndSource)PresentationSource.FromVisual(this)).AddHook(HitTestCaption);
        StateChanged += (_, _) => UpdateFrame();
        DpiChanged += (_, _) => UpdateFrame();
        if (testDirectory == null && Application.Current is App app) Closing += app.ClosingStation;
        Closed += (_, _) => WebHost.Dispose();
    }

    private void Minimize(object sender, RoutedEventArgs e) => SystemCommands.MinimizeWindow(this);
    private void CloseWindow(object sender, RoutedEventArgs e) => SystemCommands.CloseWindow(this);
    private void ToggleMaximize(object sender, RoutedEventArgs e)
    {
        if (WindowState == WindowState.Maximized) SystemCommands.RestoreWindow(this);
        else SystemCommands.MaximizeWindow(this);
    }

    // The shell reports the right edge of the tabs and + button in CSS pixels.
    // Only the remaining space is a Windows caption, including in pop-out windows.
    internal void SetDragStart(double x) => dragStart = Math.Max(0,x);

    private IntPtr HitTestCaption(IntPtr hwnd, int message, IntPtr wParam, IntPtr lParam, ref bool handled)
    {
        if (beforeFullscreen.HasValue) return IntPtr.Zero;
        if (message == WM_NCMOUSEMOVE && wParam == HTMAXBUTTON)
            MaximizeButton.Background = (Brush)CaptionButtons.FindResource("CaptionHover");
        else if (message == WM_NCMOUSELEAVE || message == WM_NCMOUSEMOVE)
            MaximizeButton.ClearValue(Control.BackgroundProperty);

        if (message != WM_NCHITTEST) return IntPtr.Zero;
        var screen = new Point((short)lParam.ToInt64(), (short)(lParam.ToInt64() >> 16));
        var p = Frame.PointFromScreen(screen);
        if (p.Y < 0 || p.Y >= CaptionButtons.ActualHeight) return IntPtr.Zero;
        if (new Rect(MaximizeButton.RenderSize).Contains(MaximizeButton.PointFromScreen(screen)))
        {
            handled = true;
            return HTMAXBUTTON; // Windows 11 Snap Layouts and native maximize/restore.
        }
        if (p.X >= dragStart && p.X < Frame.ActualWidth - CaptionButtons.ActualWidth &&
            (WindowState == WindowState.Maximized || (p.Y >= chrome.ResizeBorderThickness.Top && p.X >= chrome.ResizeBorderThickness.Left)))
        {
            handled = true;
            return HTCAPTION;
        }
        return IntPtr.Zero;
    }

    // Maximized windows extend the invisible resize frame outside the work area.
    [DllImport("user32.dll")] private static extern int GetSystemMetricsForDpi(int index, uint dpi);
    private void UpdateFrame()
    {
        bool maximized = WindowState == WindowState.Maximized;
        bool fullscreen = beforeFullscreen.HasValue;
        double scale = VisualTreeHelper.GetDpi(this).DpiScaleX;
        uint dpi = (uint)Math.Round(scale * 96);
        const int SM_CXSIZEFRAME = 32, SM_CXPADDEDBORDER = 92;
        Frame.Margin = maximized && !fullscreen
            ? new Thickness((GetSystemMetricsForDpi(SM_CXSIZEFRAME,dpi) + GetSystemMetricsForDpi(SM_CXPADDEDBORDER,dpi)) / scale)
            : new Thickness(0);
        MaximizeButton.Content = maximized ? "\uE923" : "\uE922";
        MaximizeButton.ToolTip = maximized ? "Restore" : "Maximize";
        AutomationProperties.SetName(MaximizeButton, (string)MaximizeButton.ToolTip);
        CaptionButtons.Visibility = fullscreen ? Visibility.Collapsed : Visibility.Visible;
        WebHost.ReportFrame(fullscreen, maximized);
    }

    internal void ToggleFullscreen()
    {
        var source = (HwndSource)PresentationSource.FromVisual(this);
        if (beforeFullscreen is WindowState previous)
        {
            WindowState = WindowState.Normal;
            WindowStyle = WindowStyle.SingleBorderWindow;
            ResizeMode = ResizeMode.CanResize;
            WindowChrome.SetWindowChrome(this,chrome);
            source.AddHook(HitTestCaption);
            beforeFullscreen = null;
            WindowState = previous;
        }
        else
        {
            beforeFullscreen = WindowState;
            source.RemoveHook(HitTestCaption);
            WindowState = WindowState.Normal;
            WindowChrome.SetWindowChrome(this,null);
            ResizeMode = ResizeMode.NoResize;
            WindowStyle = WindowStyle.None;
            WindowState = WindowState.Maximized;
        }
        UpdateFrame();
    }
}
