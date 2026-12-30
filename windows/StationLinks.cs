using System.Diagnostics;
using System.IO;
using System.IO.Pipes;
using System.Security.Principal;
using System.Text;
using Microsoft.Win32;

namespace Parallax.Station;

// User-chosen web navigation only. An activation cannot carry credentials,
// execute a command, change workspace permissions, or reach the native bridge.
internal static class StationLinks
{
    private static string PipeName => "Parallax.Station.Links." + WindowsIdentity.GetCurrent().User!.Value + "." + Process.GetCurrentProcess().SessionId;
    private static string Channel(bool web) => web ? PipeName + ".Web" : PipeName;
    internal static string Create(Uri target) => "parallax-station://open?url=" + Uri.EscapeDataString(StationServices.ValidateWebAddress(target.AbsoluteUri).AbsoluteUri);
    internal static Uri Parse(string address)
    {
        if (address.Length>8192 || !Uri.TryCreate(address,UriKind.Absolute,out var uri) || uri.Scheme!="parallax-station" || uri.Host!="open" || uri.AbsolutePath is not ("" or "/") || uri.UserInfo!="" || !uri.IsDefaultPort || uri.Fragment!="" || !uri.Query.StartsWith("?url=",StringComparison.Ordinal) || uri.Query.Contains('&')) throw new ArgumentException("Use a Station link containing one HTTPS address.");
        return StationServices.ValidateWebAddress(Uri.UnescapeDataString(uri.Query[5..]));
    }
    // Windows web links use their own pipe and profile. The original bookmark
    // handler and all workspace/service URL validation remain HTTPS-only.
    internal static Uri WebAddress(string address)
    {
        if (address.Length > 8192 || address.Any(c => char.IsControl(c) || c is '"' or '\\') ||
            !(address.StartsWith("https://",StringComparison.OrdinalIgnoreCase) || address.StartsWith("http://",StringComparison.OrdinalIgnoreCase)) ||
            !Uri.TryCreate(address,UriKind.Absolute,out var uri) || uri.Host.Length == 0 || uri.UserInfo.Length != 0 ||
            uri.AbsoluteUri.Length > 8192)
            throw new ArgumentException("Choose an HTTP or HTTPS address without credentials.");
        return uri;
    }

    internal static Uri? Activation(string[] args)
    {
        if (args.Length == 0 || args[0] is not ("--browser-url" or "--open-url")) return null;
        if (args.Length != 2) throw new ArgumentException("Open one address at a time.");
        return args[0] == "--browser-url" ? WebAddress(args[1]) : Parse(args[1]);
    }

    internal static void Register()
    {
        string executable = Environment.ProcessPath ?? throw new InvalidOperationException("Station executable is unavailable.");
        if (!executable.EndsWith("Parallax.Station.exe",StringComparison.OrdinalIgnoreCase)) throw new InvalidOperationException("Register links from the installed Station executable.");
        using var root = Registry.CurrentUser.CreateSubKey(@"Software\Classes\parallax-station");
        root.SetValue("","URL:Parallax Station"); root.SetValue("URL Protocol","");
        using var icon = root.CreateSubKey("DefaultIcon"); icon.SetValue("",'"'+executable+'"'+",0");
        using var command = root.CreateSubKey(@"shell\open\command"); command.SetValue("",'"'+executable+"\" --open-url \"%1\"");
    }
    internal static async Task<bool> Forward(Uri target,string? channel = null,bool web = false)
    {
        try
        {
            using var pipe = new NamedPipeClientStream(".",channel ?? Channel(web),PipeDirection.Out,PipeOptions.Asynchronous);
            using var timeout = new CancellationTokenSource(TimeSpan.FromMilliseconds(400));
            await pipe.ConnectAsync(timeout.Token); byte[] message = Encoding.UTF8.GetBytes(target.AbsoluteUri + "\n");
            await pipe.WriteAsync(message,timeout.Token); await pipe.FlushAsync(timeout.Token); return true;
        }
        catch (Exception error) when (error is IOException or TimeoutException or OperationCanceledException) { return false; }
    }
    internal static async Task Listen(Func<Uri,Task> receive,CancellationToken cancellation,string? channel = null,bool web = false)
    {
        while (!cancellation.IsCancellationRequested)
        {
            try
            {
                using var pipe = new NamedPipeServerStream(channel ?? Channel(web),PipeDirection.In,1,PipeTransmissionMode.Byte,PipeOptions.Asynchronous|PipeOptions.CurrentUserOnly);
                await pipe.WaitForConnectionAsync(cancellation);
                using var timeout = CancellationTokenSource.CreateLinkedTokenSource(cancellation); timeout.CancelAfter(TimeSpan.FromSeconds(5));
                var bytes = new List<byte>(); var buffer = new byte[1];
                while (bytes.Count<=8192 && await pipe.ReadAsync(buffer,timeout.Token)==1 && buffer[0]!='\n') bytes.Add(buffer[0]);
                if (bytes.Count>8192) continue;
                var address = new UTF8Encoding(false,true).GetString(bytes.ToArray());
                var target = web ? WebAddress(address) : StationServices.ValidateWebAddress(address);
                await receive(target);
            }
            catch (OperationCanceledException) { if(cancellation.IsCancellationRequested)return; }
            catch (Exception error) when (error is IOException or UnauthorizedAccessException) { return; }
            catch (Exception error) when (error is ArgumentException or DecoderFallbackException) { }
        }
    }
}
