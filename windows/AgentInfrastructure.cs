using System.Net.Http;
using System.Net.Http.Headers;
using System.Text.Json;
using System.Windows;
using System.Windows.Controls;

namespace Parallax.Station;

// This credential authorizes a summary for one user/team pair. It never goes to the web shell.
internal static class AgentInfrastructure
{
    private const string Endpoint = "https://pulsar.parallax.link/api/v1/station/infrastructure";
    private static readonly HttpClient Http = new(new HttpClientHandler { AllowAutoRedirect = false, UseCookies = false })
    {
        Timeout = TimeSpan.FromSeconds(28), MaxResponseContentBufferSize = 65536
    };
    private static string Scope(WorkspaceIdentity workspace) => "Agents/" + workspace.Key;

    internal static object Manage(Window owner, WorkspaceIdentity workspace, Func<bool> current)
    {
        var panel = new StackPanel { Margin = new Thickness(20) };
        var dialog = new Window {
            Owner = owner, Content = panel, Title = "Station · Agent access", Width = 445,
            SizeToContent = SizeToContent.Height, ResizeMode = ResizeMode.NoResize,
            WindowStartupLocation = WindowStartupLocation.CenterOwner, ShowInTaskbar = false
        };
        panel.Children.Add(new TextBlock {
            Text = $"Pulsar read token for {workspace.Name}\nAccount {workspace.UserId} · Team {workspace.TeamId}\n{workspace.Origin}\n\nStored in Windows Credential Manager. Only sent to pulsar.parallax.link.",
            TextWrapping = TextWrapping.Wrap
        });
        var input = new PasswordBox { Margin = new Thickness(0,16,0,14), MaxLength = 512, Padding = new Thickness(5) };
        var error = new TextBlock { TextWrapping = TextWrapping.Wrap };
        var actions = new StackPanel { Orientation = Orientation.Horizontal, HorizontalAlignment = HorizontalAlignment.Right };
        panel.Children.Add(input);
        panel.Children.Add(error);
        panel.Children.Add(actions);
        var remove = new Button { Content = "Disconnect", Padding = new Thickness(10,5,10,5), Margin = new Thickness(0,0,10,0) };
        var save = new Button { Content = "Save token", IsDefault = true, Padding = new Thickness(10,5,10,5) };
        actions.Children.Add(remove);
        actions.Children.Add(save);
        bool disconnect = false;
        remove.Click += (_, _) => { disconnect = true; dialog.DialogResult = true; };
        save.Click += (_, _) => {
            if (input.Password.Trim().Length < 32 || input.Password.Trim().Any(char.IsWhiteSpace)) {
                error.Text = "Enter the dedicated Station read token.";
                return;
            }
            dialog.DialogResult = true;
        };
        if (dialog.ShowDialog() != true || !current()) return new { changed = false };
        if (disconnect) DeviceCredential.Delete(Scope(workspace));
        else DeviceCredential.Save(Scope(workspace),input.Password.Trim());
        input.Clear();
        return new { changed = true };
    }

    internal static async Task<object> Read(WorkspaceIdentity workspace)
    {
        var token = DeviceCredential.Load(Scope(workspace));
        if (string.IsNullOrWhiteSpace(token)) return new { connected = false };
        using var request = new HttpRequestMessage(HttpMethod.Get, Endpoint);
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
        request.Headers.Accept.Add(new MediaTypeWithQualityHeaderValue("application/json"));
        request.Headers.Add("X-Station-User", workspace.UserId.ToString(System.Globalization.CultureInfo.InvariantCulture));
        request.Headers.Add("X-Station-Team", workspace.TeamId.ToString(System.Globalization.CultureInfo.InvariantCulture));
        using var response = await Http.SendAsync(request);
        if (response.StatusCode == System.Net.HttpStatusCode.PreconditionFailed)
            return new { connected = false, refresh_membership = true };
        if (!response.IsSuccessStatusCode) throw new InvalidOperationException("Pulsar could not confirm infrastructure access.");
        using var document = JsonDocument.Parse(await response.Content.ReadAsByteArrayAsync());
        var root = document.RootElement;
        if (root.GetProperty("schema").GetString() != "station.infrastructure/v1"
            || root.GetProperty("user_id").GetString() != workspace.UserId.ToString(System.Globalization.CultureInfo.InvariantCulture)
            || root.GetProperty("team_id").GetString() != workspace.TeamId.ToString(System.Globalization.CultureInfo.InvariantCulture)
            || !root.GetProperty("observed_at").TryGetDateTimeOffset(out var time)
            || time < DateTimeOffset.UtcNow.AddSeconds(-30) || time > DateTimeOffset.UtcNow.AddSeconds(5))
            throw new InvalidOperationException("Pulsar returned a stale or mismatched workspace.");
        var rows = root.GetProperty("capabilities").EnumerateArray().Take(32).Select(row => new {
            agent = row.GetProperty("agent").GetString(), capability = row.GetProperty("capability").GetString(),
            state = row.GetProperty("state").GetString(), detail = row.GetProperty("detail").GetString(),
            dependency = row.GetProperty("dependency").GetString(),
            slots = row.TryGetProperty("slots",out var n) && n.ValueKind == JsonValueKind.Number ? n.GetInt32() : (int?)null,
            receipt = row.TryGetProperty("receipt",out var receipt) && receipt.ValueKind == JsonValueKind.String ? receipt.GetString() : null
        }).ToArray();
        return new { connected = true, observed_at = time, capabilities = rows };
    }
}
