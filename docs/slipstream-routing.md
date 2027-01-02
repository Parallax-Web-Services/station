# Slipstream v1.0 decisions in Ask Parallax

In Ask Parallax, [Station's local policy](../windows/Assets/Shell/slipstream-v1.mjs) decides which model to suggest in Auto. Parallax Router is an optional on-device component. Slipstream v1.0 is a task classification model it can run. Station owns the decision to send.

The policy returns `capability`, `action`, `reason`, `evidence` and, for a delegation, `specialist`. Chat capabilities use the `chat.` prefix. The specialist is a model ID or `parallax` for private routing. Station adds display metadata for the picker. A `report_gap` decision has no destination and disables Send.

## Product suggestions in Auto

With a compatible internal Router package, Auto can also suggest the Parallax product suited to the requested work. **Open** launches a product from Station’s existing catalog and leaves the draft in Ask. Sending the chat still uses the model shown in the separate model preview. A product suggestion conveys no tool access or permission to forward the draft. Private requests, attachments and recognized continuations skip product suggestions.

In Router Debug, choose **Campaign → Request help as Pulsar → Music** to preview a request from Pulsar to Unravel. Choose **Start fresh** to clear the path. The **Available specialists** checkboxes simulate which products can participate. A repeated or unavailable specialist produces a reason for declining the referral. These choices stay in the debugger.

The debug report stores product advice in `assignment`. The existing `auto.specialist` field retains its model ID. Batch labels score the classifier only. The public build and older Router packages keep the original model preview without product suggestions.

## Decision order

The public build runs independently with local rules. An internal build may include an on-device Parallax Router worker. A short, clear command can use the immediate rule result. More complex drafts, task keywords in supplied text and multiple requests can benefit from the worker. Only the current text reaches it. Private-only requests, attachments, recognized follow-ups and explicit task choices bypass it.

1. Limit cloud candidates to linked providers the user allowed in this tab and the models enabled in **Routing options → Models in Auto**. A private restriction takes precedence over every model and task choice.
2. Apply the one-message model override. Otherwise, route recognized OCR and simple image edits to private tools. Keep a recognized follow-up with the previous model unless the user chooses a different task.
3. Use **Task for this message** if set. Otherwise, follow the recommendation for the current draft. An uncertain, mixed or overlong classification goes to the selected **Generalist**, as does ordinary chat. The generalist defaults to a saved general-chat choice or private Parallax. An explicit model choice stays available while a draft is being checked.
4. Apply a saved workspace preference for the task. A disabled or missing selection, saved model or follow-up destination blocks sending until the user resolves it. **Reset this choice** removes a saved model.
5. Rank eligible specialists using the task and priority. Relative cost bands use the [OpenAI](https://developers.openai.com/api/docs/models) and [Anthropic](https://platform.claude.com/docs/en/about-claude/models/overview) catalogs. When no matching specialist is enabled, use the generalist.
6. Present the destination. Only Send or Enter submits a request. Missing worker assets or a timeout leave the local rules in control. A provider failure preserves the draft for manual retry.

Short continuations such as “keep iterating” and “try another approach” keep the previous model and its conversation. With no earlier exchange, Auto uses the generalist. A request with a new subject gets a fresh decision. A screenshot normally triggers a new image decision. A direct follow-up to a private-only reply stays private even when it includes a screenshot.

**Use response times** lets Station compare successful Auto exchanges for the same task and model. Station uses at most 24 timings per pair, grouped by attachment presence and approximate input and output sizes. A comparison requires three measurements on each side for the same size group. Median times and typical variation reduce the effect of outliers.

Internal builds with **Use ratings and speed** can also consider task effort and the last eight **Good fit** or **Poor fit** ratings per task and model. Click the active rating again to undo it. A model exclusion or priority limit still applies. Turning the option off clears feedback and timing in this chat. **New chat** clears these observations and the transcript. Tab permissions and deliberate workspace preferences have separate lifetimes.

| Typical task | First choice with both providers enabled under Task fit |
| --- | --- |
| General or uncertain request | Selected generalist |
| Explicit private request | Parallax private resources |
| Quick translation or extraction | Claude Haiku 5.5 |
| Draft or rewrite | Claude Sonnet 5.6 |
| Code or debugging | GPT-6.3 Astra |
| Screenshot analysis | GPT-6.1 Terra |
| Planning or comparison | Claude Opus 5.6 |
| Complex reasoning | Claude Fable 5.2 |

Only explicit category-to-model preferences persist in the local shell under a workspace-specific key. Ratings and timing summaries stay in memory. It creates no prompt, screenshot or response log. Private requests retain normal Parallax history. Provider-specific account and retention terms apply to cloud messages. The native host holds the API keys, validates the selected ID against [the shared model catalog](../windows/Assets/Shell/chat-models.json) or the saved custom ID, and sends to fixed endpoints.

## Router Debug

After building Station, run `.\artifacts\app\Parallax.Station.exe --router-debug` from the repository root. To launch it directly from Windows, run `.\windows\register-start-menu.ps1 -RouterDebug` once, then open **Parallax Router Debug** from Start. This leaves the regular Station shortcut alone.

The debugger opens a dedicated InPrivate WebView with packaged files only. It has no Station workspace, native messaging bridge or provider client. It never links accounts, sends prompts to providers or stores a prompt history. **Reset** clears the inputs, context and results and unloads the worker. **Decision JSON** omits the prompts. Copying a report is an explicit action and puts that data on your clipboard.

- **Single** accepts a multiline prompt. Press Enter to run or Shift + Enter for a new line. Click an example to run it.
- **Run all 8** exercises all six text categories and two deferrals. **Batch** accepts up to 100 nonblank lines. Press Ctrl + Enter to run. Click a row to inspect the result. To copy every result, expand **Decision JSON** and check **Entire batch**.
- **Auto simulation** starts with the built-in OpenAI and Anthropic catalogs enabled and Parallax as generalist. Change providers, individual models, priority, generalist or one-message overrides to see the policy recalculate on the same measurement. A change that requires a different classifier path clears the result until you run again. **Image attached** supplies only a flag. **Use this result for follow-ups** supplies the task and model of a previous turn. There are no saved preferences, response times or ratings from real chats.

In a build with the optional local classifier, the default test runs the text through the worker even if Auto would bypass it. The Auto preview independently follows Ask’s eligibility rules, so a skipped prediction cannot affect the destination. Uncheck **Test text even when Auto skips the classifier** to run just the normal Auto path. **Rules alone** shows how the same settings would route without the classifier and optional ranker. Public builds label this mode **Rules only**. A missing or failed worker in a build expecting one shows **Classifier unavailable** and stops the batch.

Batch lines may start with a label in brackets. Expectations check the raw classifier. A confident general-chat match and an abstention are distinct outcomes. The labels are `code`, `writing`, `quick`, `analysis`, `reasoning`, `general` and `abstain`. Cases without a prediction are left unchecked.

```text
[code] The invoice screen crashes whenever I choose a different currency.
[general] Why do leaves change color in the fall?
[abstain] Handle the other thing.
```

Timing starts when the probe requests classification and ends when the worker replies. The first run includes loading the model. The median and 95th percentile cover successful warm classifications only. **Unload worker** lets you repeat a cold run. Similarity measures category fit, and margin is the gap between the leading scores. Neither is a probability. A dash means the classifier returned no score.

Run `node --test tests/router-debug.test.mjs` for the probe tests. The Windows check exercises a real WebView with synthetic examples and writes a diagnostic report and screenshots to an isolated directory.

```powershell
$exe = '.\artifacts\app\Parallax.Station.exe'
$check = Start-Process $exe -ArgumentList '--check-router-debug artifacts\router-check' -PassThru -Wait
if ($check.ExitCode -ne 0) { throw 'Router Debug check failed' }
```

## Verification

Run `node --test tests/slipstream-routing.test.mjs tests/provider-context.test.mjs` after editing the policy, then rebuild with `npm run build:shell`. The Windows smoke check uses simulated HTTP for every model and disposable Windows credentials. The separate `--check-live-ask` test uses synthetic input in an isolated profile and exercises a real private Auto turn alongside the normal Gemma chat.
