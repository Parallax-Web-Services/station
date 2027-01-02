# Parallax Station for Windows

Station is a native Windows host with a **locally rendered React interface**. Helm supplies the application frame and design tokens; Core supplies the persistent app grid, catalog and product artwork. The visible navigation tree, tabs, Home, forms, project/task details, workstream conversation, approvals, machine view and terminal chrome are web-rendered. WPF supplies the window and WebView2 hosting, with the existing native backend underneath. No Electron runtime or external browser is needed for the shell.

## Agents

Open **Agents → Live** to see running apps and reachable sessions. **Agents → Sync** provides separate opt-ins for activity and private conversation history. See [local sessions and Parachute exports](../docs/LOCAL-SESSIONS.md) for supported sources, privacy and setup.

The Windows build also needs Go 1.23 or newer on PATH to cross-compile the pinned Nucleus client for Linux amd64 and arm64. CI uses Go 1.25.

## Open and connect

Open `artifacts\app\Parallax.Station.exe`. Use **Connect** and **Open sign-in in browser** to complete the existing Nexus-backed Slipstream device flow in an external browser. Paste the 60-second one-use code into Station. Native code exchanges it and stores the device token in Windows Credential Manager. Tokens and browser cookies are never exposed to the React application or remote product pages.

Authorized organizations appear as business folders in the sidebar. Expand them to see projects, tasks and nested subtasks. Organization names are displayed without repeating the service address. Project/task details open in tabs; workstreams retain stable server identity independent of those tabs. **Home → Apps** launches your apps. Choose **Browse tools** to search the catalog. The Station header also opens the app switcher from any tab. **Integrations** contains [Kontakt on this PC](../docs/kontakt/README.md). There is no standalone Files feature.

Home consumes real Slipstream workstreams, attention items and execution state. Empty/disconnected states contain no simulated operational activity. Search filters permitted workstreams; commands include `/terminal`, `/machine`, `/connect`, and `/workstream <id>`. Continuum conversation is not connected yet.

Pins, recency, reviewed-event markers and organization selection use the existing native workspace journal at `%LOCALAPPDATA%\Parallax\Station\workspace-context.json`. Expanded tree preferences are stored in the local shell profile. Operational records remain authoritative in Slipstream. Local preferences are not a shared cross-device database.

## Ask Parallax

Open **Ask Parallax** or press **Ctrl+J** to start a personal chat. You can also type a question into Home and press Enter to move it into the composer. Home still filters workstreams while you type. HTTPS addresses and slash commands keep their existing behavior.

Station opens the first composer locally. Start typing, paste a screenshot or choose a provider while the workspace connects. Opening Ask never submits a draft. If you press **Send** before the connection is ready, **Cancel** or switch tabs to stop the pending send and keep the draft. Station asks before discarding a draft when you close the tab.

Paste a screenshot with **Ctrl+V** on Home or in chat, drag an image onto chat, or choose **Attach image**. The camera in a browser tab captures only its visible page. Review the preview, then press **Enter** to send or **Shift+Enter** for another line. Each message accepts one PNG, JPEG or WebP up to 32 MB. Station resizes large images to fit 3200 pixels and 6 MB.

### Choose where to send a message

New Ask tabs start on **Parallax · Gemma**, which uses the Parallax router. To use a personal API key, choose **OpenAI** or **Anthropic**, then **Link API key**. Use the model picker in chat to switch models for that tab. In **Settings → Personal API keys**, add, replace or remove a key, or choose a default model. You can also type another supported model ID. Existing saved defaults are preserved. Your provider bills API usage directly.

| Provider | Default for new keys | Other choices |
| --- | --- | --- |
| [OpenAI](https://developers.openai.com/api/docs/models) | GPT-6.3 Astra | GPT-6.2 Sol, GPT-6.1 Terra, GPT-6 Luna |
| [Anthropic](https://platform.claude.com/docs/en/models/overview) | Claude Opus 5.6 | Claude Fable 5.2, Claude Sonnet 5.6, Claude Haiku 5.5 |

Model availability depends on the provider account. Review [Anthropic's data retention requirements](https://platform.claude.com/docs/en/manage-claude/api-and-data-retention) before using Opus or Fable.

The Windows dialog saves keys in Windows Credential Manager for the current Windows user and Station workspace. Local mode has its own scope. The desktop app sends requests directly to the chosen provider. The hosted page and the React shell never receive the key. Linking a key or switching providers sends no request to the provider. If a request fails, Station keeps the draft for manual retry.

OpenAI and Anthropic have separate conversations in the current tab. Closing or moving the tab clears both. The composer can copy an unsent Parallax draft and screenshot for review. A draft marked **Private resources only** stays in Parallax. Each cloud request includes up to six recent text exchanges with the selected provider. To add context from another chat, open **Include earlier messages from other chats**, review the text and select up to six exchanges for that send. Earlier attachments and private-only Parallax exchanges are excluded. A reply may contain information from shared text and is part of the selected provider's conversation.

### Auto with Slipstream v1.0

Choose **Auto** and enable the linked providers you want to allow in this tab. Linking a key leaves cloud routing off. In **Routing options → Models in Auto**, uncheck any model you want to exclude. These limits apply to Auto in this tab, including manual picks and saved preferences. The direct provider tabs have their own controls.

- **Task fit**, **Lower cost** and **Higher capability** change how eligible models are ranked. The composer shows the task, reason, model and destination before you send. Availability and billing depend on your provider account.
- **Generalist** chooses where ordinary questions, uncertain tasks and requests without a matching specialist go. It defaults to your saved general-chat choice or private Parallax.
- **Task for this message** corrects the category once. **Model for this message** overrides the recommendation. **Remember for coding**, for example, saves your model choice for this workspace. **Reset this choice** removes it. If a selected model is unavailable, allow it or choose another. Station never resubmits to a different provider on failure.
- **Private only in Auto** keeps Auto on private Parallax for the tab. Auto also honors the Parallax chat's **Private resources only** setting and recognizes some explicit privacy instructions. Use the checkbox to set a firm limit. Private turns appear in **Recent** and stay out of cloud context sharing.
- **Use response times** lets comparable successful replies influence suggestions within the current Auto chat. Internal builds also offer **Good fit** and **Poor fit** ratings. Click a rating again to undo it. Turning off **Use ratings and speed** or starting a new Auto chat clears those observations.

Station applies local English-language rules. Some builds also include an optional on-device classifier. It receives the current text when a task needs review. Image pixels, credentials and prior exchanges stay outside classification. Each destination receives its own recent context unless you explicitly share eligible exchanges.

See [Slipstream routing decisions](../docs/slipstream-routing.md) for the implementation, decision order and tests.

### Parallax history and tools

**Recent** reopens personal messages. **New chat** clears the active context. Guest results expire after 24 hours. **Tools & account** opens the photo editor, Business workspace and account controls. **Private resources only** restricts routing. The routing details show which resources processed the request. Screenshot questions use extracted text unless the router has a configured vision resource.

When you send to Parallax, open **Recent** or **Tools & account**, or move the chat into a new window, Station transfers your draft and privacy choice to the isolated Ask page. Only **Send** submits a message. If a transfer fails, the local draft remains available. Check **Recent** before retrying an unconfirmed delivery.

The packaged chat client runs in the isolated Ask page at `https://my.parallax.link/station/ask` with its existing session. Older deployments receive up to four recent exchanges within the 6000-character request limit. With server-side threads, the client sends a parent message ID and the router supplies up to six recent exchanges. Reopening a message can show up to 24 earlier turns. Prior images are not reattached automatically.

Run `Parallax.Station.exe --check-ask-startup <empty-evidence-directory>` for an offline check. It holds the workspace connection open while the editor accepts keyboard input and a synthetic PNG. It tests cancellation, private delivery exactly once to a local fixture and moving the conversation to another window. `ask-startup.json` records time to focus, animation frames and first confirmed input in milliseconds. No provider keys are needed.

The opt-in `--check-live-ask <evidence-directory>` check uses an isolated guest profile. It submits the built-in photo sample, a synthetic screenshot and a follow-up to the live router. It requires a working private text resource and OCR. It also checks provider selection and private draft isolation without sending cloud requests. The Windows smoke test uses simulated provider responses and removes its temporary synthetic credentials.

## Terminal and native services

The terminal uses the existing Windows **ConPTY** backend with local xterm rendering inside React. Its compact session tabs and neutral dark chrome follow Microsoft Terminal's visual language. Cascadia Mono is used when installed, with Consolas as fallback.

**WSL is the default.** The profile selector offers Ubuntu (WSL), PowerShell and Command Prompt. PowerShell uses the installed stable PowerShell 7 when available, falling back to Windows PowerShell. The visible WSL toggle switches between the existing WSL session and the last selected Windows profile, creating a session if necessary. It preserves each session's process, working directory and output. **New terminal** creates another independent session using the selected profile. The profile selector and WSL toggle describe the selected session. The WSL profile uses the Ubuntu logo, aubergine background and Tango-style ANSI colors; Windows retains its separate dark profile. `Ctrl+Shift+T` creates a terminal; `Ctrl+Shift+W` closes the selected session. `Ctrl+Shift+C/V` copy/paste. Ordinary Ctrl+C still interrupts the foreground process when no text is selected. Restart explicitly starts a fresh shell in that session.

Normal WSL sessions use the default distribution and shell, starting at home. The WSL test shell runs clean Bash without writing user history; isolated PowerShell checks skip user profiles and disable PSReadLine history persistence. Normal PowerShell sessions retain the user’s own profile and preferences. Closing a terminal ends only its ConPTY process group; closing Station ends its local terminals. It never calls `wsl --shutdown`. Local terminals do not represent cloud execution.

Machine displays real Windows CPU/memory and device identity. Credential storage, shell processes, clipboard access and OS integration remain native. No remote execution target is inferred from a project or repository.

## Shared app switcher

Click the Parallax logo in the sidebar header to open the same Core app switcher used on the web. Visible sidebar app shortcuts remain available. The shared switcher supports search and keyboard dismissal; selecting a capability opens its Station surface or follows the configured browser preference. Nexus stays opt-in.

The Core component's optional `onOpenChange` callback lets Station temporarily hide embedded browser surfaces while the dialog is open and restore the active surface when it closes. No remote app gains a native bridge. Sidebar shortcuts do not use native title tooltips for executive roles.

## Browser and security boundaries

Remote product pages use **separate WebView2 controls**, positioned beneath React's browser toolbar and within its tab content region. Profiles are isolated by service/account/organization identity. Back/forward/reload/address controls are React; native code performs navigation. Popups receive a child surface in the same browser environment and are routed into Station tabs.

Only the packaged local shell at `https://station-shell.invalid/index.html` receives the native RPC bridge. Remote pages have no terminal, credential or OS bridge. The shell's CSP prohibits network connections, remote scripts, frames and objects; its assets, fonts and terminal renderer ship locally. Native RPC exposes specific methods, not an arbitrary API proxy or command launcher. Resource methods check the active organization, and the service still enforces account/team/resource permissions. Browser and terminal resources retain their context when hidden.

Task decisions require a React confirmation backed by a short-lived, one-use native decision challenge. Elevated task approval is delegated to Slipstream's existing review flow. Approval may execute a configured cloud action immediately; writes are not retried automatically.

`Ctrl+K` focuses workspace search; Ctrl+W closes a surface outside terminal input. F11 toggles the native window's fullscreen mode. Terminal Ctrl+W remains terminal input.

## Build and validation

```bash
npm run build:shell
```

Run `npm ci` at the repository root. The standalone build uses locked public npm dependencies and the shared Core/Helm source snapshots in this repository. It bundles **one React runtime**, the actual Helm frame, Core's inline grid, original artwork and terminal assets. Source hashes are recorded in `Assets/Shell/provenance.json`; bundled dependency versions/licenses are under `ThirdParty/Shell`.

Stage this directory on Windows, then run:

```powershell
& '.\build.ps1' -Restart -SmokeTest -Run
```

The development build uses .NET 8 Windows desktop targeting Windows 10 version 2004 (build 19041) or newer, Evergreen WebView2 and the pinned WebView2 SDK. The shell and general browser tabs use WebView2CompositionControl. Ask opens a windowed WebView2 in its own region to avoid setting up another composition surface while the user types. It is a framework-dependent executable, not yet an installer. Production runtime support, signing, updates and installation remain release work.

Smoke mode exercises the **actual React UI and native RPC bridge**: Core grid/search/tab preservation; real WSL/CMD execution; explicit WSL toggle; independent sessions; working-directory retention; no-echo input; Ctrl+C; resize; cleanup; project/subtask/workstream API response rendering; human decision dialog; telemetry; browser popup routing; and denial of remote-page access to the shell bridge. A second process checks journal persistence. Evidence is written to `artifacts\evidence` with isolated profiles and synthetic contract data; fixtures never appear in normal operation.

The shared Slipstream suite separately tests real controllers/domain services with isolated SQLite. Its prepared project/subtask migration and API changes must be deployed before live hierarchy creation is available. The full real-account/cloud-executor/phone demonstration remains a live acceptance step, not a claim made by local UI tests.

## App packaging and artwork

Per-app local PHP application-server packaging is the intended next integration layer; this UI change does not claim those servers are installed. Existing authoritative service contracts remain in use.

Station and the desktop host use the supplied `Assets/Parallax.ico` for their executables and windows. Its 17 frames cover 16–256 px. Below 32 px, the X has more space inside the ring. The shell favicon uses the simplified mark. Inside Station, the sidebar, Home, app switcher and Ask Parallax use the original orbital mark from `shared/core/assets/parallax-mark.svg`. See `Assets/taskbar-provenance.json` for the source files and hashes.


Project expansion now fetches tasks independently of the selected details tab or organization. Restored open folders also load their data. Failed loads show an inline error and Retry rather than an instruction to open the project. Older Slipstream deployments without the project-details endpoint use their authorized project/workstream APIs to expose existing tasks read-only. This compatibility path does not invent subtask links or enable task creation; those operations still require the deployed hierarchy API. The native bridge exposes a separate authorized read operation for tree expansion, while mutations retain active-organization checks.

## Title bar and terminal tabs

The workspace tabs share the Windows title bar. Drag the empty space to move the window, double-click it to maximize or restore, or right-click it for the system menu.

| Shortcut or control | Action |
| --- | --- |
| `Ctrl+Tab` / `Ctrl+Shift+Tab` | Cycle forward or backward through the visible workspace tabs, wrapping at either end. This also works from terminal input and embedded apps. |
| Title-bar **+**, `Ctrl+T`, **Terminal** in the sidebar, or `/terminal` | Open a separate terminal tab. It uses the selected shell when opened from a terminal and defaults to WSL elsewhere. |
| **New terminal** or `Ctrl+Shift+T` inside a terminal tab | Add a session to the current tab. |
| `Ctrl+Shift+W` inside a terminal tab | Close the selected session. |

Each terminal tab owns its own sessions. Closing or moving one tab leaves the other tabs and their processes running. When the tabs overflow, use the mouse wheel over the title-bar tabs to scroll.

Drag a tab out of the tab strip to open it in its own Station window, or use its move-to-window button. Terminal processes, screen history and working directories move with their tab. Browser tabs move their actual WebView, retaining page state. The destination owns moved resources, so closing the original window does not dispose them. Middle-click closes a tab and cleans up its owned resources; Home remains available.

The top navigation shows the active app's registered icon and name. Shared sign-in implementation and deployment requirements are documented in [SHARED-SIGN-IN.md](SHARED-SIGN-IN.md).


## Login routing and optional administration

Login, registration and authorization routes open outside the embedded workspace. Redirected login pages are cancelled before display, and unauthorized responses or credential forms keep the embedded surface hidden while handing off to the browser. The tab offers Open in browser and an explicit retry. This does not copy a browser session back into Station; shared sessions still require the server integration described above.

Nexus is hidden from Apps by default. Connected users managing their own SaaS can enable **Settings → Show Nexus**. This is an account-scoped presentation preference; it grants no permissions. Other windows receive the updated preference.

Unravel is registered at `https://unravel.tools/dashboard` with its existing signal-and-strands mark. Its project URLs use the normal isolated browser tab lifecycle and app identity. See [UNRAVEL.md](UNRAVEL.md) for the limits of this integration.


## Browser preferences and returning pages

To open web links from other Windows applications in Station, run the copy of Station you plan to keep. In [Settings → Browser behavior](../docs/windows-browser.png), select **Use Station as default browser**. This registers the current executable for the current Windows user and opens [Windows Default apps](https://learn.microsoft.com/en-us/windows/apps/develop/launch/launch-default-apps-settings). Choose **Parallax Station** for **HTTP** and **HTTPS**. If the general settings page opens, search for Parallax Station. Windows controls the final choice. You can change either protocol there at any time. Station leaves local files, PDFs and other protocols alone.

Windows web links open in regular Station tabs, even when outgoing links are set to open externally. These tabs use a separate browser profile per workspace. They have no workspace cookies, shared sign-in, team URL rewriting, Ask scripts or native bridge. HTTP pages show **Not secure**. The app catalog, workspace addresses and bookmark handler still require HTTPS. Link activation does not auto-start the Kontakt worker.

These actions stay in the current workspace even when outgoing links open in another browser.

- **Home → Positronic** opens the dashboard through your Parallax account. Station uses the existing Nexus session or takes you to Connect if the workspace needs a new grant.
- **Home → Plexus** opens the Plexus sign-in form. It submits directly to Plexus. The page has no access to Station’s native bridge.
- **Remote desktop → View computers** uses your Parallax account. You can still choose Google separately for one-time support.

**Open web links from Station in** controls outbound links separately. Most sign-ins, external toolbar actions and the Chrome Remote Desktop fallback use your existing default browser. When Station itself handles the protocol, choose another browser in the Windows picker. The [packaged Parallax Chromium browser](../docs/REMOTE-DESKTOP.md#package-the-full-browser-on-windows) takes priority for Remote desktop. Select **Use another browser** on that page to choose the external session instead.

Users can explicitly enable the per-user `parallax-station://open?url=...` handler under **Settings → Browser behavior → Send pages from another browser**, then copy the Send to Station bookmark into their browser. It sends only the encoded HTTPS page address. The handler rejects credentials, other schemes, extra actions and oversized payloads. A same-user/session named pipe forwards the address to an existing Station process and waits for its workspace bootstrap before opening a tab. Registration is user-triggered; smoke tests do not modify the user's Windows registry.

Slipstream's primary app entry now opens its API-backed workstream surface using the existing Station connection, not another embedded dashboard login. Its full website and other web-only resources keep their own session requirements.

## App-specific browser sign-in

The native Unravel adapter prepares a non-login page in the target WebView, validates same-origin metadata, opens authorization externally, receives one state-bound callback on a random loopback port, and redeems the code plus S256 verifier and ordinary CSRF token inside the same WebView. It preserves the requested app path. The verifier never enters a URL or page bridge. Closing a tab/window cancels the listener; unsupported or disabled server contracts retain a truthful pending tab and ordinary external login.

The adapter uses the server's explicitly supported `/station/callback` compatibility path; `/station/auth/callback` is the server's canonical alternative. Native accepts exactly its own generated callback address. The matching Unravel contract is documented in `unravel/docs/station-auth.md`; those server changes remain undeployed/disabled until approved. No Nexus trust is added for Unravel. This is separate from the pending Nexus/Slipstream shared-auth rollout.

Checks exercise real same-user pipe transport, actual loopback HTTP callbacks, PKCE/state/host validation, browser preferences, direct/redirected credential screens, connected Slipstream, PowerShell state/popout, and context restart. Live Unravel sign-in acceptance requires the matching server endpoint to be enabled.


## Start menu and startup recovery

`register-start-menu.ps1` creates/verifies the current user's Programs → Parallax → Parallax Station shortcut, pointing at the built executable and its Parallax icon. No administrator permission or machine-wide shortcut is needed.

Startup retries the read-only identity lookup once after a transport failure. If it still fails, the shell keeps the saved device credential and offers an offline state plus Retry connection; local tools remain available. Authentication/permission errors remain distinct. Writes are never automatically retried. Transport messages include the service host and bounded inner diagnostic context, with URI credentials redacted. Certificate validation stays at the platform default.

Native smoke checks simulate two TLS startup failures followed by recovery through the existing credential, and separately verify that a failed write is attempted only once. A Windows/.NET diagnostic also verified valid certificates and a successful authenticated read through the actual saved Slipstream client; the initially reported TLS failure was not reproducible at that check.

## Display scaling

The executable declares Per-Monitor V2 DPI awareness. Its WPF window and browser surfaces use layout rounding, and embedded browser bounds snap to physical pixel edges. This keeps WebView2's captured frame at the displayed resolution when moving between screens. The rendering checks compare both the Chromium capture and the actual composition frame with display dimensions at each available monitor's scale; the current Windows environment passes at 100% and 125%.

WebView2's built-in link status bar is disabled in the packaged shell and embedded app controls, so hovering switcher links does not draw browser URL chrome over Station.

## Infrastructure and tab identity

Open **Infrastructure** with `/infrastructure` or `/machine`. **Local Nebula fabrics** checks the default WSL distribution on open and on **Refresh**. Expand a node to see its fabric ID and device fingerprint. **Join Nebula** pairs the default Nucleus profile. Managed Meld services have separate, read-only entries and need no new invitation.

Station reads literal `NUCLEUS_HOME` declarations from user systemd units for Meld gateways and Nucleus workers that require or want Meld runtimes. It uses the bundled Nucleus `identity` command to validate each profile. The badge reports local service state, which can differ from cluster connectivity. **Meld Operations** opens the administrator view of connected workers and jobs. Run `node --test tests/nebula-inventory.test.mjs` in Linux or WSL for isolated discovery checks.

Local hardware, terminal access and the Nebula and Nucleus management links are also available here. Remote inventory remains in the respective services. The native `machine` telemetry contract stays compatible.

Browser tabs receive real favicon changes from WebView2. The native host obtains the browser-cached favicon as PNG, bounds it to 64 KiB, and sends an image data URI to the shell. It does not forward a remote favicon URL or device credentials into the shell. Stale results are discarded after navigation or tab close; updates follow the tab’s native owner when it moves to another window. Approved product artwork is the fallback for integrated apps; local tools retain their own icons. Active tabs scroll into view as their title changes.
