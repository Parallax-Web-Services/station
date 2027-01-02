import { execFile, spawn } from 'node:child_process';
import { promisify, stripVTControlCharacters } from 'node:util';

// https://code.claude.com/docs/en/agent-view#list-sessions-as-json
// Claude calls the background job's short ID "id". Its full conversation UUID
// ("sessionId") is for --resume, which can create a separate process.
const execute = promisify(execFile);
const shortId = id => typeof id === 'string' && /^[0-9a-f]{8}$/.test(id);
const states = new Set(['working', 'blocked', 'done', 'failed', 'stopped']);
const live = row => Number.isSafeInteger(row?.pid) && row.pid > 0 &&
  ['busy', 'waiting', 'idle'].includes(row.status) && !['failed', 'stopped'].includes(row.state);

function requireId(id) {
  if (!shortId(id)) throw Error('Select an eight-character Claude Code background ID.');
}

async function query(run, args, signal) {
  try {
    if (!signal?.aborted) {
      const { stdout } = await run('claude', args, {
        encoding: 'utf8', signal, timeout: 10000, maxBuffer: 2 * 1024 * 1024, shell: false, windowsHide: true,
      });
      if (!signal?.aborted && typeof stdout === 'string') return stdout;
    }
  } catch { /* CLI failures can contain output, account details and local paths. */ }
  if (signal?.aborted) throw Error('Claude Code reader closed.');
  throw Error('Claude Code could not read the selected session.');
}

async function jobs(run, signal, all = false) {
  const output = await query(run, all ? ['agents', '--json', '--all'] : ['agents', '--json'], signal);
  let rows;
  try { rows = JSON.parse(output); } catch { /* Never include unparsed CLI output in an error. */ }
  if (!Array.isArray(rows)) throw Error('Claude Code returned an invalid session list.');
  return rows.filter(row => row?.kind === 'background' && shortId(row.id));
}

function selected(rows, id) {
  const matches = rows.filter(row => row.id === id);
  return matches.length === 1 ? matches[0] : undefined;
}

function plain(text) {
  return stripVTControlCharacters(text).replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g, '');
}

// Only the local CLI should invoke this picker. No previews, paths, PID or
// interactive sessions leave this function.
export async function listClaude({ run = execute, includeConversationId = false } = {}) {
  const rows = await jobs(run);
  return rows.filter(row => live(row) && selected(rows, row.id)).map(row => ({
    id: row.id,
    ...(includeConversationId && typeof row.sessionId === 'string' && /^[a-f0-9-]{36}$/i.test(row.sessionId)
      ? { conversationId:row.sessionId.toLowerCase() } : {}),
    title: typeof row.name === 'string' ? plain(row.name).replace(/\s+/g, ' ').trim().slice(0, 120).toWellFormed() || 'Claude Code' : 'Claude Code',
  }));
}

export function claudeAdapter({ sessionId, run = execute }) {
  requireId(sessionId);
  const controller = new AbortController();
  const { signal } = controller;
  let identity;
  async function find() {
    const row = selected(await jobs(run, signal, true), sessionId);
    if (!row) return undefined;
    // Reject a different job reusing the selected short ID. The conversation
    // UUID can first appear after the initial prompt.
    if (identity && (identity.startedAt !== row.startedAt || (identity.uuid && identity.uuid !== row.sessionId))) return undefined;
    identity = { startedAt: row.startedAt, uuid: row.sessionId };
    return row;
  }
  return {
    async status() {
      const row = await find();
      if (states.has(row?.state)) return { state: row.state };
      return { state: live(row) ? row.status : 'unavailable' };
    },
    async read({ limit = 12 } = {}) {
      if (!Number.isSafeInteger(limit) || limit < 1 || limit > 50) throw Error('Choose between 1 and 50 terminal lines.');
      if (!await find()) throw Error('The selected Claude Code background session is unavailable.');
      const output = await query(run, ['logs', sessionId], signal);
      // Logs are terminal output, with no reliable speaker labels. Bound both
      // the line count and text returned without storing any transcripts.
      const lines = plain(output).trimEnd().slice(-16000).toWellFormed().split(/\r\n?|\n/);
      return { messages: lines.filter(text => text.trim()).slice(-limit).map(text => ({ role: 'terminal', text })) };
    },
    close() { controller.abort(); },
  };
}

// Explicit local CLI action only. Do not expose this method on the adapter.
// An inherited TTY lets Claude own the interaction and handle its own detach.
export async function attachClaude({ sessionId, run = execute, launch = spawn, terminal = process }) {
  requireId(sessionId);
  if (!terminal.stdin.isTTY || !terminal.stdout.isTTY) throw Error('Attach from an interactive local terminal.');
  if (!live(selected(await jobs(run), sessionId))) throw Error('Select a running Claude Code background session.');
  return new Promise((resolve, reject) => {
    const fail = () => reject(Error('Claude Code could not attach to this session.'));
    try {
      const child = launch('claude', ['attach', sessionId], { shell: false, stdio: 'inherit' });
      child.once('error', fail);
      child.once('close', code => code === 0 ? resolve() : fail());
    } catch { fail(); }
  });
}
