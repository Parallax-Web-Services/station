using System.Diagnostics;
using System.IO;
using System.Text.Json;
using System.Windows.Media;
using System.Windows.Media.Imaging;

namespace Parallax.Station;

internal static class PackagedBrowserChecks
{
    internal static async Task Run(string output)
    {
        string client = StationBrowser.Detect();
        if (client == StationBrowser.External)
        {
            if (Directory.Exists(Path.GetDirectoryName(StationBrowser.Executable)))
                throw new InvalidOperationException("Station rejected the packaged browser. Verify its origin, version and runtime files.");
            return;
        }

        // Exercise the exact shipped binary and sandbox with a disposable
        // profile. No remote host, credentials, developer port or network test.
        var directory = Path.Combine(output,"browser-check",Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(directory);
        string marker = Path.Combine(directory,"marker.html");
        string screenshot = Path.Combine(directory,"marker.png");
        File.WriteAllText(marker,"<!doctype html><body style='background:#206ac3'>Station browser test</body>");
        var launch = StationBrowser.RemoteDesktop(directory,"local",client,"desktop.access");
        launch.ArgumentList.RemoveAt(launch.ArgumentList.Count - 1);
        foreach (var arg in new[] { "--headless", "--disable-background-networking", "--host-resolver-rules=MAP * ~NOTFOUND",
            "--window-size=640,480", "--screenshot=" + screenshot, new Uri(marker).AbsoluteUri })
            launch.ArgumentList.Add(arg);
        using var process = Process.Start(launch) ?? throw new InvalidOperationException("Could not start the packaged browser.");
        await process.WaitForExitAsync().WaitAsync(TimeSpan.FromSeconds(45));
        if (process.ExitCode != 0 || !File.Exists(screenshot))
            throw new InvalidOperationException($"The packaged browser could not render a local page (exit {process.ExitCode}).");
        using var stream = File.OpenRead(screenshot);
        var frame = BitmapFrame.Create(stream,BitmapCreateOptions.None,BitmapCacheOption.OnLoad);
        var image = new FormatConvertedBitmap(frame,PixelFormats.Bgra32,null,0);
        var pixel = new byte[4];
        image.CopyPixels(new System.Windows.Int32Rect(image.PixelWidth/2,image.PixelHeight/2,1,1),pixel,4,0);
        if (pixel[0] < 160 || pixel[1] is < 75 or > 135 || pixel[2] > 65)
            throw new InvalidOperationException("Chromium did not display the test page.");
        File.WriteAllText(Path.Combine(output,"packaged-browser.json"),JsonSerializer.Serialize(new {
            client, version = FileVersionInfo.GetVersionInfo(launch.FileName).ProductVersion,
            renderedLocalPage = true, remoteSessionTested = false
        }));
    }
}
