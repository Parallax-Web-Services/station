using System.Diagnostics;
using System.IO;
using System.Text;
using System.Text.Json;
using Microsoft.Win32;

namespace Parallax.Station;

internal static class NebulaMembership
{
    private const int MaxDocument = 1 << 20;
    private static ProcessStartInfo Command(string action)
    {
        var directory = Path.Combine(AppContext.BaseDirectory, "Nucleus");
        var wsl = Path.Combine(Environment.SystemDirectory, "wsl.exe");
        if (!File.Exists(wsl)) throw new IOException("Install WSL 2 and start a Linux distribution to use Nucleus.");
        if (!File.Exists(Path.Combine(directory, "member.sh"))) throw new IOException("The Nucleus bundle is missing from Station.");
        var command = new ProcessStartInfo(wsl);
        foreach (var argument in new[] { "--cd", directory, "--exec", "/bin/sh", "./member.sh", action })
            command.ArgumentList.Add(argument);
        return command;
    }

    private static async Task<string> Run(string action, byte[]? input = null)
    {
        var command = Command(action);
        command.UseShellExecute = false;
        command.CreateNoWindow = true;
        command.RedirectStandardInput = command.RedirectStandardOutput = command.RedirectStandardError = true;
        command.StandardOutputEncoding = command.StandardErrorEncoding = Encoding.UTF8;
        using var child = Process.Start(command) ?? throw new IOException("Could not start WSL.");
        var stdout = child.StandardOutput.ReadToEndAsync();
        var stderr = child.StandardError.ReadToEndAsync();
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(40));
        try
        {
            using (var stream = child.StandardInput.BaseStream)
                if (input != null) await stream.WriteAsync(input, timeout.Token);
            await child.WaitForExitAsync(timeout.Token);
            await Task.WhenAll(stdout, stderr).WaitAsync(timeout.Token);
        }
        catch (OperationCanceledException)
        {
            if (!child.HasExited) child.Kill(entireProcessTree: true);
            throw new IOException("Nucleus timed out. Check the WSL distribution and try again.");
        }
        if (child.ExitCode != 0)
        {
            var reason = (await stderr).Replace("\0", "").Trim();
            throw new IOException(reason.Length == 0 ? "Could not start Nucleus. Check that the default WSL distribution is installed and running." : reason);
        }
        return await stdout;
    }

    internal static async Task<JsonElement> Status()
        => JsonSerializer.Deserialize<JsonElement>(await Run("status"));

    internal static async Task<JsonElement> Inventory()
        => JsonSerializer.Deserialize<JsonElement>(await Run("inventory"));

    private static async Task<byte[]> ReadDocument(string path)
    {
        using var file = File.OpenRead(path);
        if (file.Length is < 1 or > MaxDocument) throw new IOException("Choose a pairing document of up to 1 MiB.");
        var bytes = new byte[(int)file.Length];
        await file.ReadExactlyAsync(bytes);
        return bytes;
    }

    internal static async Task<object> Import(bool invitation)
    {
        var picker = new OpenFileDialog { Title = invitation ? "Open the owner's invitation" : "Open the owner's signed grant",
            Filter = "Nucleus pairing document (*.json)|*.json|All files (*.*)|*.*" };
        if (picker.ShowDialog() != true) return new { canceled = true };
        var document = await ReadDocument(picker.FileName);
        if (!invitation) return JsonSerializer.Deserialize<JsonElement>(await Run("accept", document));

        var destination = new SaveFileDialog { Title = "Save the signed request for the fabric owner", FileName = "request.json",
            DefaultExt = ".json", Filter = "Nucleus join request (*.json)|*.json" };
        if (destination.ShowDialog() != true) return new { canceled = true };
        if (string.Equals(picker.FileName, destination.FileName, StringComparison.OrdinalIgnoreCase))
            throw new IOException("Save the request separately from the invitation.");
        var request = await Run("request", document);
        // A failed write leaves the previous destination intact. The invitation can be retried.
        var temp = Path.Combine(Path.GetDirectoryName(destination.FileName)!, Path.GetRandomFileName());
        try
        {
            using (var file = new FileStream(temp, FileMode.CreateNew, FileAccess.Write, FileShare.None))
                await file.WriteAsync(Encoding.UTF8.GetBytes(request));
            File.Move(temp, destination.FileName, overwrite: true);
        }
        finally { File.Delete(temp); }
        return await Status();
    }

    internal static object OpenConsole(string action)
    {
        if (action is not ("relay" or "direct" or "enroll")) throw new ArgumentException("Unknown Nucleus action.");
        var command = Command(action);
        command.UseShellExecute = true;
        using var child = Process.Start(command) ?? throw new IOException("Could not open the Nucleus terminal.");
        return new { opened = true };
    }
}
