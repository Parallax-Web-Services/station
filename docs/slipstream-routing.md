# Slipstream v1.0 decisions in Ask Parallax

In Ask Parallax, [Station's local policy](../windows/Assets/Shell/slipstream-v1.mjs) decides which model to suggest in Auto. Parallax Router is an optional on-device component. Slipstream v1.0 is a task classification model it can run. Station owns the decision to send.

The policy returns `capability`, `action`, `reason`, `evidence` and, for a delegation, `specialist`. Chat capabilities use the `chat.` prefix. The specialist is a model ID or `parallax` for private routing. Station adds display metadata for the picker. A `report_gap` decision has no destination and disables Send.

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

## Verification

Run `node --test tests/slipstream-routing.test.mjs tests/provider-context.test.mjs` after editing the policy, then rebuild with `npm run build:shell`. The Windows smoke check uses simulated HTTP for every model and disposable Windows credentials. The separate `--check-live-ask` test uses synthetic input in an isolated profile and exercises a real private Auto turn alongside the normal Gemma chat.
