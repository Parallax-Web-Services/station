using System.Net;
using System.Net.Http;
using System.Text.Json;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Threading;

namespace Parallax.Station;

// Run as part of --smoke-test. No provider connection or existing credentials are used.
internal static class ChatProviderChecks
{
    internal static async Task Run(Window owner)
    {
        foreach (string id in new[] { "openai", "anthropic" })
        {
            var provider = ChatProvider.Find(id);
            bool openAI = id == "openai";
            var link = new ProviderLink(provider.DefaultModel, openAI ? "sk-proj-test-only-123" : "sk-ant-test-only-123");
            if (provider.DefaultModel != (openAI ? "gpt-6.3-astra" : "claude-opus-5-6") ||
                provider.Models.Any(model => !provider.IsValidModel(model)))
                throw new InvalidOperationException("Incorrect chat model catalog.");
            var prompt = new ProviderPrompt("Read this", [new ChatExchange("First", "Answer")], "data:image/png;base64,AQID");
            var handler = new Fixture(provider,link);
            using var client = new HttpClient(handler);
            if (await ChatProviders.Complete(client,provider,link,prompt) != "Correct")
                throw new InvalidOperationException("The provider returned the wrong content.");
            foreach (var model in provider.Models.Skip(1))
            {
                var choice = link with { Model = model };
                using var simulation = new HttpClient(new Fixture(provider,choice));
                await ChatProviders.Complete(simulation,provider,choice,prompt);
            }
            await Reject(() => ChatProviders.Complete(client,provider,link,prompt with { Image = "https://example.com/" }), "screenshot");
            await Reject(() => ChatProviders.Complete(client,provider,link,prompt with { Image = "data:image/png;base64,!" }), "screenshot");
            await Reject(() => ChatProviders.Complete(client,provider,link,prompt with { Question = "" }), "message");
            await Reject(() => ChatProviders.Complete(client,provider,link with { Key = openAI ? "sk-ant-test-only-123" : "sk-proj-test-only-123" },prompt), "key");
            if (handler.Calls != 1) throw new InvalidOperationException("Invalid chat input was sent.");
            handler.Status = HttpStatusCode.Unauthorized;
            await Reject(() => ChatProviders.Complete(client,provider,link,prompt),"key");
            handler.Status = HttpStatusCode.TooManyRequests;
            await Reject(() => ChatProviders.Complete(client,provider,link,prompt),"quota");
            if (handler.Calls != 3) throw new InvalidOperationException("A provider request was retried.");
            // Use a random test-only credential scope. Check only public status metadata.
            string workspace = "test-" + Guid.NewGuid().ToString("N");
            string scope = $"Chat/{workspace}/{id}";
            var vault = new ChatProviders(false);
            var other = ChatProvider.Find(openAI ? "anthropic" : "openai");
            try
            {
                // Exercise the same password dialog a user opens in Settings.
                var fill = owner.Dispatcher.InvokeAsync(() =>
                {
                    var dialog = owner.OwnedWindows.Cast<Window>().Single(w => w.Title.StartsWith(provider.Name + " API key"));
                    try
                    {
                        var fields = ((StackPanel)dialog.Content).Children.Cast<UIElement>();
                        fields.OfType<PasswordBox>().Single().Password = link.Key;
                        var save = fields.OfType<StackPanel>().Single().Children.OfType<Button>().Single(button => button.IsDefault);
                        save.RaiseEvent(new RoutedEventArgs(Button.ClickEvent));
                    }
                    finally { if (dialog.IsVisible) dialog.Close(); }
                },DispatcherPriority.Loaded);
                vault.Manage(owner,workspace,provider,() => true);
                await fill.Task;
                var status = JsonSerializer.SerializeToElement(vault.Status(workspace,provider));
                if (!status.GetProperty("linked").GetBoolean() || status.GetProperty("model").GetString() != link.Model ||
                    status.EnumerateObject().Count() != 2 || JsonSerializer.SerializeToElement(vault.Status(workspace,other)).GetProperty("linked").GetBoolean() ||
                    JsonSerializer.SerializeToElement(new ChatProviders(true).Status(workspace,provider)).GetProperty("linked").GetBoolean())
                    throw new InvalidOperationException("Provider credentials were not isolated.");
                await Reject(() => vault.Send(workspace,provider,link.Model,"{}","stale-model"),"model");
                await Reject(() => vault.Send(workspace,provider,other.DefaultModel,"{}",link.Model),"model");
            }
            finally { DeviceCredential.Delete(scope); }
            await Reject(() => vault.Send(workspace,provider,link.Model,"{}",link.Model),"Link");
        }
    }

    private static async Task Reject(Func<Task> request, string expected)
    {
        try { await request(); }
        catch (InvalidOperationException error) when (error.Message.Contains(expected) && !error.Message.Contains("fixture-secret")) { return; }
        throw new InvalidOperationException("A provider rejection did not match the expected error.");
    }

    private sealed class Fixture(ChatProvider provider,ProviderLink link) : HttpMessageHandler
    {
        public int Calls;
        public HttpStatusCode Status = HttpStatusCode.OK;
        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request,CancellationToken cancellationToken)
        {
            Calls++;
            var openAI = provider.Id == "openai";
            string endpoint = openAI ? "https://api.openai.com/v1/responses" : "https://api.anthropic.com/v1/messages";
            bool authorized = openAI
                ? request.Headers.Authorization?.ToString() == "Bearer " + link.Key && !request.Headers.Contains("x-api-key")
                : request.Headers.Authorization == null && request.Headers.GetValues("x-api-key").Single() == link.Key &&
                    request.Headers.GetValues("anthropic-version").Single() == "2026-10-21";
            string json = await request.Content!.ReadAsStringAsync(cancellationToken);
            if (!authorized || request.Method != HttpMethod.Post || request.RequestUri?.AbsoluteUri != endpoint || json.Contains(link.Key))
                throw new InvalidOperationException("Incorrect provider authentication or address.");
            using var body = JsonDocument.Parse(json);
            var root = body.RootElement;
            var messages = root.GetProperty(openAI ? "input" : "messages");
            var content = messages[2].GetProperty("content");
            var image = content[0];
            if (root.GetProperty("model").GetString() != link.Model || messages.GetArrayLength() != 3 ||
                messages[0].GetProperty("role").GetString() != "user" || messages[0].GetProperty("content").GetString() != "First" ||
                messages[1].GetProperty("role").GetString() != "assistant" || messages[1].GetProperty("content").GetString() != "Answer" ||
                messages[2].GetProperty("role").GetString() != "user" || content[1].GetProperty("text").GetString() != "Read this" ||
                content[1].GetProperty("type").GetString() != (openAI ? "input_text" : "text") ||
                image.GetProperty("type").GetString() != (openAI ? "input_image" : "image") ||
                (openAI ? root.GetProperty("store").GetBoolean() || image.GetProperty("image_url").GetString() != "data:image/png;base64,AQID"
                    : image.GetProperty("source").GetProperty("data").GetString() != "AQID" || image.GetProperty("source").GetProperty("media_type").GetString() != "image/png"))
                throw new InvalidOperationException("Incorrect provider conversation or screenshot.");
            string reply = openAI
                ? """{"output":[{"type":"reasoning","content":[{"type":"output_text","text":"ignore"}]},{"type":"message","content":[{"type":"output_text","text":"Correct"}]}]}"""
                : """{"content":[{"type":"thinking","text":"ignore"},{"type":"text","text":"Correct"}]}""";
            return new HttpResponseMessage(Status) { Content = new StringContent(Status == HttpStatusCode.OK ? reply : "fixture-secret") };
        }
    }
}
