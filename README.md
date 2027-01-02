# PARALLAX STATION

An open-source workspace client for **PARALLAX**, the Business Operations AI.

One workspace for organizations, projects, workstreams, applications and execution environments. A workstream has a durable service identity; a tab is its presentation surface.

The current implementation runs on **Windows**, using a native .NET/WPF host and a packaged React interface. WebView2 hosts the local shell and independently isolated application surfaces. Native ConPTY sessions provide WSL, PowerShell and Command Prompt terminals. This is an evolving operational client, not a completed cross-platform release.

## Build on Windows

Requirements: Node.js 22 or newer with npm, the .NET 8 Windows desktop SDK, and Microsoft Edge WebView2 Runtime. WSL is optional for everyday use, but required by the full native smoke suite.

```powershell
git clone git@github.com:Parallax-Web-Services/station.git
cd station
npm ci
npm run check:source
npm run build:shell
.\windows\build.ps1 -Run
```

The executable is written to `artifacts\app\Parallax.Station.exe`. Register the current user's Start menu shortcut with:

```powershell
.\windows\register-start-menu.ps1
```

The committed shell assets also allow a native-only build with `windows\build.ps1` when Node is unavailable. Rebuild the shell after changing React, shared UI sources, catalog or styling.

## Test routing without signing in

Launch [Router Debug](docs/slipstream-routing.md#router-debug) with `.\artifacts\app\Parallax.Station.exe --router-debug`. It previews Auto decisions locally without opening a workspace or contacting a provider. Public builds run the rules alone. Use `.\windows\register-start-menu.ps1 -RouterDebug` to add a separate Start menu shortcut.

## Connect

Use **Connect SLIPSTREAM** to open sign-in in an external browser. Paste the one-use device code into Station. Device credentials stay in Windows Credential Manager; remote pages receive no native terminal, credential or operating-system bridge.

The public source does not grant access to hosted PARALLAX services. Organizational access and execution permissions are enforced by the connected services. Shared app sign-in requires compatible NEXUS/SLIPSTREAM services; see [the sign-in contract](windows/SHARED-SIGN-IN.md).

## Available today

- Organization folders containing projects, tasks and subtasks exposed by the connected service.
- Real SLIPSTREAM workstreams, activity, attention items and approval flows.
- [Home → Apps](docs/kontakt/home.png) with quick launch and searchable tools.
- Context-isolated tabs, pop-out windows, favicons and [optional Windows default browser support](windows/README.md#browser-preferences-and-returning-pages).
- WSL by default, with Ubuntu presentation, PowerShell and independent terminal tabs.
- Infrastructure surface for local telemetry and NEBULA/NUCLEUS entry points.
- [Integrations → Kontakt](docs/kontakt/README.md) for connecting and managing the private Windows worker.
- Local pins, recency and review markers; encrypted device-local workstream drafts.
- Existing shared Core application grid and Helm shell, included as auditable source snapshots.

## Current limits

See the [Codex Desktop feature parity audit](docs/CODEX-DESKTOP-PARITY.md) for the capability matrix, missing workflows and acceptance criteria.

Windows is the only implemented desktop host. Mobile/web continuity, aggregated cloud resources, general CONTINUUM conversation, broad workspace search, provider/model integration, installer signing and automatic updates remain incomplete. Project task/subtask creation requires the corresponding service hierarchy API. Local terminals close with Station; cloud execution is owned by the execution service. Drafts do not sync between devices.

## Connected-host coding gateway

An optional [shared agent gateway](docs/AGENT-GATEWAY.md) exposes configured project roots, persisted runtime sessions, live replayable activity, steering, interruption, one-use decisions and read-only Git diffs. It uses a replaceable Codex App Server adapter; the existing SLIPSTREAM service remains the business workstream authority.

Run `npm run test:gateway` for isolated protocol/security checks. `node scripts/check-gateway-runtime.mjs` checks the installed host runtime without starting a model turn; add `--turn` only to explicitly run bounded provider-backed stream/restart/interrupt verification using the host's supported sign-in.

The gateway requires its own private bearer credential and a host-owner root allowlist. It is loopback-only without TLS; Android can use an explicitly configured ADB reverse tunnel. See the contract for setup and security boundaries. Running it independently keeps execution alive when a UI closes, but the host must stay awake. This is not proof that a local session continues after the host stops, or that a signed desktop/mobile release has shipped.

## Structure

| Path | Purpose |
| --- | --- |
| `windows/` | Native host, service adapter, packaged React shell, runtime assets and diagnostic checks |
| `shared/core/` | Extracted shared catalog, launcher and approved artwork |
| `shared/helm/` | Extracted Helm shell and design tokens |
| `shared/ecosystem/` | Packaged ecosystem reference surface |
| `scripts/` | Standalone frontend build and publication checks |
| `docs/` | Architecture and validation boundaries |

These shared sources are snapshots, not alternative workspace or execution backends. No sibling repository, private npm registry, production credential or local account state is needed to compile Station. [Source provenance](shared/PROVENANCE.json) records the extraction; rebuild provenance and dependency notices ship with the app.

## Validation

```powershell
npm run check:source
npm run build:shell
.\windows\build.ps1 -SmokeTest
```

The native suite uses isolated local state and synthetic contract data, exercises real Windows terminals and WebViews, and verifies restart persistence. Its evidence is generated under `artifacts\evidence` and excluded from Git. It is not proof of a live cloud executor or phone handoff. Production account diagnostics are opt-in and must never be attached publicly without review.

## License and contributions

Station-authored code is [MIT licensed](LICENSE). Included dependencies retain their licenses under `windows/ThirdParty`. Product artwork and trademarks have [separate branding terms](BRANDING.md). The extracted Core code files in this repository are released under MIT; this does not change licensing of the rest of the Core repository.

See [CONTRIBUTING.md](CONTRIBUTING.md) and [SECURITY.md](SECURITY.md). This is source availability for an actively developed client; no signed stable binary release is promised yet.

## Local agent sessions

Choose **Terminal → Agent sessions** to open a running Codex thread or Claude Code background job from WSL. Station starts read-only. Enable queued messages for Codex or interactive attachment for Claude Code if needed. **Copy MCP setup** prepares a read-only connection for a desktop client. See [local sessions and protocols](docs/LOCAL-SESSIONS.md).

## Terminal forwarding

In **Terminal**, select the running WSL, PowerShell or Command Prompt session and choose **Forward to Shuttle**. Open it from **Stations** in Shuttle. Sign in on both devices and approve the correct device on the PC. The phone can run commands in the selected shell. See [terminal forwarding and switching Stations](docs/REMOTE-DESKTOP.md#forward-a-terminal-to-shuttle).

## Remote desktop

Open **Remote desktop** to view a linked computer or enable primary screen sharing on Windows. Shuttle and the computers page can request viewing or control. Approve once or choose **Trust for viewing** or **Trust for control** to remember a signed-in device on this PC. Trusted devices can reconnect whenever you enable sharing. **Revoke trust** is available even while sharing is off. Google Remote Desktop and one-time support remain under **Other connections**. See [setup and disconnect instructions](docs/REMOTE-DESKTOP.md).

Open **Shuttles** in the sidebar or type `/shuttles` to review Android and iOS sign-ins for your Parallax account. **Find phone** is a separate, manual action for locally authorized Android phones. See [Shuttles in Station](docs/REMOTE-DESKTOP.md#shuttles-in-station).

## Optional desktop viewing prototype

The separate [Windows desktop view companion](docs/DESKTOP-VIEW-PROTOTYPE.md) provides authenticated, loopback-only selected-monitor JPEG frames. Native two-monitor capture and reconnect were verified. The accepted transport is view-only. A separate disabled-by-default control-lease prototype is documented, with inconsistent native input delivery still unresolved; unattended access and a second host remain unverified.
