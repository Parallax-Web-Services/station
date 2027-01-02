import { execFile } from 'node:child_process';
import { on, once } from 'node:events';
import { lstat, realpath } from 'node:fs/promises';
import { promisify } from 'node:util';
import WebSocket from 'ws';

const runCodex = promisify(execFile);
const isId = id => typeof id === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id);
class CodexError extends Error {}
const unloaded = () => new CodexError('This Codex thread is no longer loaded. Reopen it on the computer.');

// Use the current user's existing local daemon only. No daemon launch, remote
// address, shared runtime token or caller-provided app-server method is needed.
async function withDaemon(run, closed, callback) {
  const signal = AbortSignal.any([closed, AbortSignal.timeout(15000)]);
  const options = { signal, shell: false, maxBuffer: 64 * 1024, timeout: 10000 };
  let socket, messages;
  try {
    signal.throwIfAborted();
    const { stdout } = await run('codex', ['app-server', 'daemon', 'version'], options);
    const { socketPath: reported } = JSON.parse(stdout);
    if (typeof reported !== 'string' || !reported.startsWith('/') || reported.includes(':')) throw new Error();
    // Codex can use an owner-managed symlink to a versioned daemon socket.
    // Validate both endpoints and connect using only the canonical target.
    const uid = process.geteuid();
    if ((await lstat(reported)).uid !== uid) throw new Error();
    const socketPath = await realpath(reported);
    const info = await lstat(socketPath);
    if (!info.isSocket() || info.uid !== uid || socketPath.includes(':')) throw new Error();
    const url = new URL('ws+unix://' + socketPath + ':/');
    // A URL parser must never redirect a checked path to a different endpoint.
    if (url.host || url.pathname !== socketPath + ':/') throw new Error();
    signal.throwIfAborted();
    socket = new WebSocket(url, { perMessageDeflate: false, maxPayload: 8 * 1024 * 1024, handshakeTimeout: 4000 });
    socket.on('error', () => {}); // Suppress late transport errors on shutdown.
    await once(socket, 'open', { signal });
    messages = on(socket, 'message', { signal, close: ['close'] });
    let serial = 0;
    async function request(method, params) {
      signal.throwIfAborted();
      const id = ++serial;
      socket.send(JSON.stringify({ id, method, params }));
      for (;;) {
        const { done, value } = await messages.next();
        if (done || value[1]) throw new Error();
        const packet = JSON.parse(value[0].toString());
        // Server requests (including approvals) have their own ID space.
        // Never reply to them or mistake them for responses to our reads.
        if ('method' in packet || packet.id !== id) continue;
        if (packet.error || !packet.result) throw new Error();
        return packet.result;
      }
    }
    await request('initialize', { clientInfo: { name: 'parallax_station', version: '0.2.0' } });
    socket.send(JSON.stringify({ method: 'initialized', params: {} }));
    return await callback(request, options);
  } catch (error) {
    if (error instanceof CodexError) throw error;
    // CLI errors include argv, stdout and stderr. RPC errors can include local paths.
    throw new CodexError('Cannot reach the local Codex thread. Check the app server on this computer.');
  } finally {
    messages?.return();
    socket?.terminate();
  }
}

async function* loaded(request) {
  let cursor;
  do {
    const page = await request('thread/loaded/list', { limit: 100, cursor });
    if (!Array.isArray(page.data)) throw new Error();
    for (const id of page.data) if (isId(id)) yield id;
    cursor = page.nextCursor;
  } while (cursor);
}

async function metadata(request, threadId) {
  const { thread } = await request('thread/read', { threadId, includeTurns: false });
  if (thread?.id !== threadId || thread.status?.type === 'notLoaded') throw unloaded();
  return thread;
}

// Local picker only. Never use thread.list (which includes saved sessions),
// prompts, preview text, file paths or a different thread as a fallback.
export async function listCodex({ run = runCodex } = {}) {
  return withDaemon(run, new AbortController().signal, async request => {
    const result = [];
    for await (const threadId of loaded(request)) {
      const { name } = await metadata(request, threadId);
      const title = typeof name === 'string' && name.replace(/[\x00-\x1f\x7f-\x9f]/g, ' ').trim().slice(0, 160);
      result.push(title ? { threadId, title } : { threadId });
      if (result.length === 100) break;
    }
    return result;
  });
}

function message(item) {
  if (item?.type === 'agentMessage' && typeof item.text === 'string' && item.text.trim())
    return { role: 'assistant', text: item.text };
  if (item?.type !== 'userMessage' || !Array.isArray(item.content)) return;
  const text = item.content.filter(part => part?.type === 'text' && typeof part.text === 'string')
    .map(part => part.text).join('\n');
  if (text.trim()) return { role: 'user', text };
}

export function codexAdapter({ threadId, run = runCodex } = {}) {
  if (!isId(threadId)) throw new CodexError('Choose a Codex thread by UUID.');
  const closed = new AbortController();
  const scoped = callback => withDaemon(run, closed.signal, async (request, options) => {
    for await (const id of loaded(request)) {
      if (id === threadId) return callback(request, options);
    }
    throw unloaded();
  });
  return {
    async status() {
      return scoped(async request => {
        const { status } = await metadata(request, threadId);
        if (status.type === 'active') {
          for (const flag of ['waitingOnApproval', 'waitingOnUserInput'])
            if (status.activeFlags?.includes(flag)) return { state: flag };
        }
        if (!['active', 'idle', 'systemError'].includes(status.type)) throw new Error();
        return { state: status.type };
      });
    },
    async read({ limit = 12 } = {}) {
      if (!Number.isInteger(limit) || limit < 1 || limit > 50) throw new CodexError('Choose between 1 and 50 messages.');
      return scoped(async request => {
        const messages = [];
        let cursor;
        do {
          const page = await request('thread/items/list', { threadId, limit: 50, sortDirection: 'desc', cursor });
          for (const entry of page.data) {
            const visible = message(entry.item);
            if (visible) messages.push(visible);
            if (messages.length === limit) break;
          }
          cursor = page.nextCursor;
        } while (cursor && messages.length < limit);
        return { messages: messages.reverse() };
      });
    },
    async send({ text } = {}) {
      if (typeof text !== 'string' || !text.trim() || text.length > 32000 || text.includes('\0') || !text.isWellFormed())
        throw new CodexError('Enter a nonempty message of up to 32,000 characters.');
      return scoped(async (_, options) => {
        // Prevent leading dashes in prompts from becoming additional CLI flags.
        const args = text.startsWith('-') ? ['--message=' + text] : ['--message', text];
        try {
          options.signal.throwIfAborted();
          await run('codex', ['queue', '--thread', threadId, ...args], options);
          return { state: 'queued' };
        } catch {
          throw new CodexError('Queue delivery is unconfirmed. Check Codex before sending again.');
        }
      });
    },
    close() { closed.abort(); },
  };
}
