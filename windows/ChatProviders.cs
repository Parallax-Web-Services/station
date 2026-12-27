using System.IO;
using System.Net;
using System.Net.Http;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using System.Text.RegularExpressions;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;

namespace Parallax.Station;

// Only the packaged shell can invoke these operations. Neither the shell nor
// the hosted Ask page receives a stored credential or chooses a destination URL.
internal sealed record ChatProvider(string Id, string Name, string Endpoint)
{
    private static readonly Dictionary<string, Dictionary<string,string>> Catalog =
        JsonSerializer.Deserialize<Dictionary<string, Dictionary<string,string>>>(File.ReadAllText(
            Path.Combine(AppContext.BaseDirectory,"Assets","Shell","chat-models.json")))!;
    internal IEnumerable<string> Models => Catalog[Id].Keys;
    internal string DefaultModel => Models.First();
    internal bool Offers(string model) => Catalog[Id].ContainsKey(model);

    internal static ChatProvider Find(string? id) => id switch
    {
        "openai" => new("openai", "OpenAI", "https://api.openai.com/v1/responses"),
        "anthropic" => new("anthropic", "Anthropic", "https://api.anthropic.com/v1/messages"),
        _ => throw new InvalidOperationException("Choose OpenAI or Anthropic.")
    };

    internal bool IsValidModel(string model) =>
        Regex.IsMatch(model, Id == "openai" ? @"\A(?:gpt-|o[1-9])[a-zA-Z0-9._-]{1,95}\z" : @"\Aclaude-[a-zA-Z0-9._-]{1,95}\z");

    internal bool IsValidKey(string value) =>
        value.Length is >= 16 and <= 1000 && value.All(c => c > 32 && c < 127) &&
        (Id == "anthropic" ? value.StartsWith("sk-ant-", StringComparison.Ordinal)
            : value.StartsWith("sk-", StringComparison.Ordinal) && !value.StartsWith("sk-ant-", StringComparison.Ordinal));
}

internal sealed record ProviderLink(string Model, string Key);
internal sealed record ChatExchange(string Question, string Answer);
internal sealed record ProviderPrompt(string Question, ChatExchange[] History, string? Image);

internal sealed class ChatProviders(bool isolated)
{
    private static readonly HttpClient Client = new(new HttpClientHandler { AllowAutoRedirect = false, UseCookies = false })
        { Timeout = TimeSpan.FromSeconds(100), MaxResponseContentBufferSize = 4 * 1024 * 1024 };
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);

    private static string Target(string workspace, ChatProvider provider) => $"Chat/{workspace}/{provider.Id}";

    private ProviderLink? Read(string workspace, ChatProvider provider)
    {
        if (isolated) return null;
        var saved = DeviceCredential.Load(Target(workspace,provider));
        if (saved == null) return null;
        try { return JsonSerializer.Deserialize<ProviderLink>(saved); }
        catch (JsonException) { throw new InvalidOperationException("The saved provider settings could not be read."); }
    }

    internal object Status(string workspace, ChatProvider provider)
    {
        var link = Read(workspace,provider);
        return new { linked = link != null, model = link?.Model ?? provider.DefaultModel };
    }

    internal object Manage(Window owner, string workspace, ChatProvider provider, Func<bool> current, string? preferred = null)
    {
        if (isolated) throw new InvalidOperationException("Key management is unavailable in a test profile.");
        var saved = Read(workspace,provider);
        var window = new Window {
            Owner = owner, Title = provider.Name + " API key · Parallax Station", Width = 485,
            SizeToContent = SizeToContent.Height, ResizeMode = ResizeMode.NoResize,
            WindowStartupLocation = WindowStartupLocation.CenterOwner, ShowInTaskbar = false,
            Background = new SolidColorBrush(Color.FromRgb(32,23,44)), Foreground = Brushes.White
        };
        var panel = new StackPanel { Margin = new Thickness(24) };
        window.Content = panel;
        TextBlock Label(string text, double size = 14)
        {
            var block = new TextBlock { Text = text, FontSize = size, TextWrapping = TextWrapping.Wrap, Margin = new Thickness(0,0,0,8) };
            panel.Children.Add(block);
            return block;
        }
        Label(provider.Name,22);
        Label("Station stores this key in Windows Credential Manager for the current workspace. Requests go directly to " + provider.Name + " and may incur API charges.");
        Label(saved == null ? "API key" : "Replacement API key (leave blank to keep the saved key)");
        var key = new PasswordBox { MaxLength = 1001, Padding = new Thickness(7), Margin = new Thickness(0,0,0,14) };
        panel.Children.Add(key);
        Label("Default model ID (choose or type another ID)");
        var model = new ComboBox {
            IsEditable = true, IsTextSearchEnabled = false, ItemsSource = provider.Models,
            Text = saved?.Model ?? (preferred != null && provider.Offers(preferred) ? preferred : provider.DefaultModel),
            Padding = new Thickness(7), Margin = new Thickness(0,0,0,10)
        };
        panel.Children.Add(model);
        var error = Label("");
        error.Foreground = Brushes.PeachPuff;
        var buttons = new StackPanel { Orientation = Orientation.Horizontal, HorizontalAlignment = HorizontalAlignment.Right };
        panel.Children.Add(buttons);
        Button ActionButton(string label)
        {
            var button = new Button { Content = label, Padding = new Thickness(14,6,14,6), Margin = new Thickness(8,0,0,0) };
            buttons.Children.Add(button);
            return button;
        }
        if (saved != null) ActionButton("Remove key").Click += (_,_) =>
        {
            if (MessageBox.Show(window, "Remove the saved " + provider.Name + " key from this workspace?", "Remove key",
                MessageBoxButton.YesNo, MessageBoxImage.Question, MessageBoxResult.No) != MessageBoxResult.Yes) return;
            if (!current()) { window.Close(); return; }
            try { DeviceCredential.Delete(Target(workspace,provider)); window.DialogResult = true; }
            catch (System.ComponentModel.Win32Exception) { error.Text = "Windows could not remove this key."; }
        };
        ActionButton("Cancel").IsCancel = true;
        var save = ActionButton("Save");
        save.IsDefault = true;
        save.Click += (_,_) =>
        {
            if (!current()) { window.Close(); return; }
            var value = key.Password.Trim();
            if (value.Length == 0 && saved != null) value = saved.Key;
            if (!provider.IsValidKey(value)) { error.Text = "Enter a valid " + provider.Name + " API key."; return; }
            if (!provider.IsValidModel(model.Text.Trim())) { error.Text = "Enter a " + provider.Name + " chat model ID."; return; }
            try
            {
                DeviceCredential.Save(Target(workspace,provider), JsonSerializer.Serialize(new ProviderLink(model.Text.Trim(),value)));
                window.DialogResult = true;
            }
            catch (System.ComponentModel.Win32Exception) { error.Text = "Windows could not store this key."; }
        };
        window.Loaded += (_,_) => key.Focus();
        try { window.ShowDialog(); }
        finally { key.Clear(); }
        return Status(workspace,provider);
    }

    internal async Task<object> Send(string workspace, ChatProvider provider, string model, string json, string expectedDefault)
    {
        var link = Read(workspace,provider) ?? throw new InvalidOperationException("Link your " + provider.Name + " API key first.");
        if (expectedDefault != link.Model) throw new InvalidOperationException("The default model changed. Refresh the provider settings before sending.");
        if (model != link.Model && !provider.Offers(model))
            throw new InvalidOperationException("Select a supported model or save a custom model in provider settings.");
        var prompt = JsonSerializer.Deserialize<ProviderPrompt>(json, Json) ?? throw new InvalidOperationException("The message expired.");
        return new { model, text = await Complete(Client, provider, link with { Model = model }, prompt) };
    }

    internal static async Task<string> Complete(HttpClient client, ChatProvider provider, ProviderLink link, ProviderPrompt prompt)
    {
        if (!provider.IsValidKey(link.Key) || !provider.IsValidModel(link.Model))
            throw new InvalidOperationException("Check your key and model in provider settings.");
        if (string.IsNullOrWhiteSpace(prompt.Question) || prompt.Question.Length > 6000 || prompt.History == null || prompt.History.Length > 12 ||
            prompt.History.Any(pair => pair == null || string.IsNullOrEmpty(pair.Question) || string.IsNullOrEmpty(pair.Answer) ||
                pair.Question.Length > 6000 || pair.Answer.Length > 16000))
            throw new InvalidOperationException("The message or conversation exceeds the allowed size.");
        bool openAI = provider.Id == "openai";
        var messages = new List<object>();
        foreach (var pair in prompt.History)
        {
            messages.Add(new { role = "user", content = pair.Question });
            messages.Add(new { role = "assistant", content = pair.Answer });
        }
        var parts = new List<object>();
        if (!string.IsNullOrEmpty(prompt.Image))
        {
            var split = prompt.Image.IndexOf(',');
            if (split < 0 || split > 32 || prompt.Image.Length > 8388640)
                throw new InvalidOperationException("Invalid screenshot size.");
            var mime = prompt.Image[..split] switch {
                "data:image/png;base64" => "image/png", "data:image/jpeg;base64" => "image/jpeg",
                "data:image/webp;base64" => "image/webp", _ => throw new InvalidOperationException("Choose a PNG, JPEG or WebP image.")
            };
            var data = prompt.Image[(split + 1)..];
            if (data.Length == 0 || data.Length > 8388608 || !System.Buffers.Text.Base64.IsValid(data))
                throw new InvalidOperationException("Invalid screenshot data.");
            parts.Add(openAI ? new { type = "input_image", image_url = prompt.Image }
                : new { type = "image", source = new { type = "base64", media_type = mime, data } });
        }
        parts.Add(new { type = openAI ? "input_text" : "text", text = prompt.Question });
        messages.Add(new { role = "user", content = parts });
        using var request = new HttpRequestMessage(HttpMethod.Post,provider.Endpoint);
        if (openAI)
        {
            request.Headers.Authorization = new AuthenticationHeaderValue("Bearer",link.Key);
            request.Content = JsonContent.Create(new { model = link.Model, input = messages, store = false, max_output_tokens = 4096 });
        }
        else
        {
            request.Headers.Add("x-api-key",link.Key);
            request.Headers.Add("anthropic-version","2026-10-21");
            request.Content = JsonContent.Create(new { model = link.Model, messages, max_tokens = 4096 });
        }
        try
        {
            using var response = await client.SendAsync(request);
            if (!response.IsSuccessStatusCode) throw new InvalidOperationException(response.StatusCode switch {
                HttpStatusCode.Unauthorized or HttpStatusCode.Forbidden => provider.Name + " rejected the key or model access. Check your key and permissions.",
                HttpStatusCode.TooManyRequests => provider.Name + " reached a usage or rate limit. Check your API quota.",
                HttpStatusCode.BadRequest or HttpStatusCode.NotFound => provider.Name + " rejected this request. Check access to " + link.Model + ", image support and data retention settings.",
                _ => provider.Name + " did not complete the request (HTTP " + (int)response.StatusCode + ")."
            });
            using var document = JsonDocument.Parse(await response.Content.ReadAsStreamAsync());
            var body = document.RootElement;
            var output = new List<string>();
            void ReadParts(JsonElement item)
            {
                if (!item.TryGetProperty("content",out var content) || content.ValueKind != JsonValueKind.Array) return;
                foreach (var part in content.EnumerateArray())
                {
                    if (!part.TryGetProperty("type",out var type)) continue;
                    var kind = type.GetString();
                    if (kind == (openAI ? "output_text" : "text") && part.TryGetProperty("text",out var text) && text.ValueKind == JsonValueKind.String)
                        output.Add(text.GetString()!);
                    if (openAI && kind == "refusal" && part.TryGetProperty("refusal",out var refusal) && refusal.ValueKind == JsonValueKind.String)
                        output.Add(refusal.GetString()!);
                }
            }
            if (!openAI) ReadParts(body);
            else if (body.TryGetProperty("output",out var items) && items.ValueKind == JsonValueKind.Array)
                foreach (var item in items.EnumerateArray())
                    if (item.TryGetProperty("type",out var type) && type.GetString() == "message") ReadParts(item);
            var result = string.Join("\n", output).Trim();
            if (result.Length == 0) throw new InvalidOperationException(provider.Name + " returned no readable text.");
            return result;
        }
        catch (Exception e) when (e is TaskCanceledException or HttpRequestException or IOException or JsonException)
        {
            throw new InvalidOperationException("Could not confirm a reply from " + provider.Name + ". Check the connection before retrying.");
        }
    }
}
