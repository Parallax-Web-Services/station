# Use an existing agent session

Station translates supported local sessions into a common set of actions. The Windows build runs its adapters inside the default WSL distribution under your user. Install Node.js 22 or later there and make the provider CLI available on PATH or in `~/.local/bin`. The packaged launcher also checks the default nvm installation. Build the adapters with `npm run build:shell` before publishing the Windows application.

## Live activity and conversation sync

Open **Agents** or enter `/agents`. **Live** checks this PC and lists the Stations sharing activity with your account. Green means the app is running in your Windows session or WSL, or an adapter can reach a live session. An idle open app can be green. **Inactive** means the last scan found neither. Only the local Codex server and Claude Code background jobs currently supply individual live sessions. Cursor, Antigravity, Gemini and Copilot report process presence.

Select the Claude or Codex tile to open that provider’s account history. Station filters by provider before it retrieves each page. The text box filters titles on the current page.

**Recent Claude Code sessions** shows up to twelve distinct conversations updated in the past day. Each row includes its last file update and the Windows or WSL source. Station matches an available Claude Desktop title by CLI session ID. It collapses mirrored files for this view and keeps their sync progress separate. A recent file does not establish that its job is live. Select the row to read its matching private history when available. If the source is still syncing, the page checks again automatically. Use **Terminal → Agent sessions** to interact with a reachable background job.

Under **Agents → Sync** each PC and account has two independent switches, both off initially. Turning either on requires confirmation in a Windows dialog. Station runs the enabled jobs while signed in and running, including when you change tabs. Closing Station stops the jobs. Opening a monitor never registers the computer or grants remote control.

- **Share activity** sends the computer name, app status, counts, opaque session identifiers and live titles to your own devices. Recent activity titles are shared with other devices only when conversation sync is also on. Titles can contain private text. Updates normally run every 20 seconds and expire after 75 seconds without a heartbeat.
- **Sync conversations** imports existing and new user and assistant text from Codex and Claude Code JSONL files. It looks in `~/.codex/sessions`, `~/.codex/archived_sessions` and `~/.claude/projects` under your Windows profile and default WSL home. WSL also honors `CODEX_HOME` and `CLAUDE_CONFIG_DIR`. The bundled reader requires Node.js 22 or newer in WSL. Normal scans resume 35 seconds after a pass, sooner during initial import.

**Conversations** shows private account history. Use **Export Parachute kits** to save a ZIP of ordered context kits. Treat the exported files as private. A message above the Parachute single-source limit can prevent export. In Shuttle use **Stations → Agents → History**. Sync never runs imported commands or grants access to a team.

The transcript reader excludes tools, attached binary data, system context and messages matching common credential patterns. This screening cannot catch every secret. Review which accounts and projects share this profile before enabling it. Malformed records are ignored, unfinished lines wait for completion and individual records above 32 MiB trigger a warning. Long messages may appear in consecutive pieces. Claude Desktop's private chat store is outside the Claude Code import.

Slipstream encrypts titles and messages at rest. Switching sync off preserves archived copies. The reader saves private, account-scoped progress under `~/.local/state/parallax-station/agent-sync` in WSL, advancing a cursor after the server acknowledges the exact chunk. Retries reuse the pending range.

## In Station and Shuttle

1. In Station, open **Terminal → Agent sessions**. Station queries the local Codex app server and Claude Code job list when you open this picker, every ten seconds while it stays open, and when you select **Refresh**. The list contains names and short IDs. Unavailable providers are shown separately.
2. Select a running session. **Open read-only** shows recent output and refreshes while the tab is open. Changing the selection resets the access choice.
3. For Codex, you can enable **Allow messages to be queued in this thread**. A submitted line queues a message. The running agent decides when to process it. Check the original session before retrying an uncertain delivery. Handle approval requests in the originating app.
4. For Claude Code, select **Attach interactively** to give Claude control of that terminal. Claude handles interaction and detach. This is available for running background sessions only.
5. To use that tab on a phone, select **Forward to Shuttle** and follow the [forwarding steps](REMOTE-DESKTOP.md#forward-a-terminal-to-shuttle). Opening a local session does not enable remote access.

| Source | Station uses | Scope |
| --- | --- | --- |
| Codex | [App Server](https://learn.chatgpt.com/docs/app-server) over the local Unix socket, plus the CLI queue command | One loaded thread on the current WSL user's running server. The adapter never resumes, forks or starts a thread. |
| Claude Code | [Background agents](https://code.claude.com/docs/en/agent-view), logs and explicit terminal attachment | One existing local background job. Log lines have no reliable speaker labels. |
| Other terminal applications | Windows ConPTY and the existing Shuttle data channel | An existing terminal created in Station. |
| Desktop clients with local MCP support | Station's stdio MCP server | One configured session per server. No raw provider commands or session list are available to clients. |

A normal Claude Desktop chat and a Claude Code background job are separate. This integration cannot take over a desktop conversation or discover an arbitrary terminal. A desktop Codex conversation is only available if the same local Codex app server exposes it. The app-server interface is experimental. These adapters do not open a network listener or enable a provider's remote-control service.

## Connect a desktop MCP client

Choose **Copy MCP setup** in the session picker. This copies a JSON object with a single entry in `mcpServers`, including the WSL command, package path, provider and selected session ID. Merge that entry into the local MCP client's configuration, preserving its other servers. Reload the client and review tool permissions. For Claude Desktop, see [local MCP setup](https://support.claude.com/en/articles/10949351-getting-started-with-local-mcp-servers-on-claude-desktop). The configuration depends on this package path. Copy a fresh entry after moving the package or changing sessions.

The template always enables only `station_status` and `station_read`. It contains no credentials. A client with read access can see recent messages and may send them to its provider. Review the content and approve only clients you trust. To opt into sending messages to Codex, append `--allow-send` to that server's `args` array. This adds `station_send`, which can cause real work. The flag is unavailable for Claude Code. Remove the entry and close or restart the MCP client to revoke access.

## Local command line

From a Station checkout with dependencies installed, run `npm run local -- help`. The `list` command shows running session IDs. For a selected target, use `status codex <thread-id>`, `console codex <thread-id>`, `console claude <job-id>` or `attach claude <job-id>`. For a stdio client point Node directly at `gateway/local/main.mjs` with `mcp`, provider and ID as separate arguments. Use a stable local account and keep personal session identifiers out of shared configuration files.

## Verification

`node --test tests/local-*.test.mjs` exercises Unix socket discovery, local job identity, access selection, terminal rendering and MCP requests using fixtures. Windows smoke checks validate the read-only template and reject malformed targets. The real provider integration check used the current Codex thread for status and a bounded read through the local server. No message, approval or session attachment was sent to a live provider. The desktop clients themselves and a physical phone still need end-to-end checks.
