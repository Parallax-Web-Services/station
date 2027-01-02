import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { WebSocketServer } from 'ws';
import { codexAdapter, listCodex } from '../gateway/local/codex.mjs';

const id = '01234567-abcd-7890-8abc-0123456789ab';
const other = '12345678-abcd-7890-8abc-0123456789ab';
const unix = { skip: process.platform === 'win32' };
const hidden = 'fixture-private-output';
const metadata = (threadId, status = { type: 'idle' }) => ({
  thread: { id: threadId, status, preview: hidden, path: hidden, turns: [hidden] },
});

// Exercise the real WebSocket transport against an ephemeral Unix socket.
// Even CLI discovery is a fixture. No Codex installation or account is used.
async function fixture(t, respond) {
  const directory = await mkdtemp(join(tmpdir(), 'station-codex-'));
  const socketPath = join(directory, 'test.sock');
  const cli = [], requests = [];
  const server = createServer();
  const ws = new WebSocketServer({ server });
  ws.on('connection', socket => socket.on('message', bytes => {
    const message = JSON.parse(bytes.toString());
    const { method, params, id } = message;
    requests.push(message);
    if (method === 'initialized') return;
    if (method === 'initialize') {
      // Even an approval with a colliding ID must never receive a reply.
      socket.send(JSON.stringify({ id, method: 'item/commandExecution/requestApproval', params: { command: hidden } }));
      socket.send(JSON.stringify({ method: 'turn/started', params: { private: hidden } }));
      socket.send(JSON.stringify({ id, result: { userAgent: 'fixture' } }));
      return;
    }
    const result = respond(method, params);
    if (result === undefined) return;
    socket.send(JSON.stringify(result === null ? { id, error: { message: hidden } } : { id, result }));
  }));
  server.listen(socketPath);
  await once(server, 'listening');
  t.after(async () => {
    for (const socket of ws.clients) socket.terminate();
    ws.close();
    await new Promise(resolve => server.close(resolve));
    await rm(directory, { recursive: true, force: true });
  });
  const run = async (file, args, options) => {
    cli.push({ file, args, shell: options.shell });
    if (args[0] === 'queue') return { stdout: hidden, stderr: hidden };
    if (args.join(' ') !== 'app-server daemon version') throw Error(hidden);
    return { stdout: JSON.stringify({ socketPath, extra: hidden }) };
  };
  const adapter = codexAdapter({ threadId: id, run });
  t.after(() => adapter.close());
  return { adapter, run, requests, cli, directory, socketPath };
}

test('Codex needs a UUID and never resolves names or caller-provided paths', async () => {
  for (const threadId of ['', 'latest', id + ' ', [id], null, undefined]) {
    assert.throws(() => codexAdapter({ threadId }), /UUID/);
  }
  const agent = codexAdapter({ threadId: id, run: async () => { throw Error(hidden); } });
  await assert.rejects(agent.status(), error => !String(error).includes(hidden));
  for (const text of ['', '  ', null, 1, 'a\0b', '\uD800', 'x'.repeat(32001)])
    await assert.rejects(agent.send({ text }), /message/);
  for (const limit of [0, -3, 2.4, 51]) await assert.rejects(agent.read({ limit }), /50/);
});

test('only the selected loaded thread is queried, with no subscriptions or approvals', unix, async t => {
  const f = await fixture(t, (method, params) => {
    if (method === 'thread/loaded/list') return params.cursor ? { data: [id] } : { data: [other], nextCursor: 'more' };
    if (method === 'thread/read') return metadata(id, { type: 'active', activeFlags: ['waitingOnApproval'] });
    return null;
  });
  assert.deepEqual(await f.adapter.status(), { state: 'waitingOnApproval' });
  assert.deepEqual(f.requests.map(r => r.method), ['initialize', 'initialized', 'thread/loaded/list', 'thread/loaded/list', 'thread/read']);
  assert.deepEqual(f.requests.at(-1).params, { threadId: id, includeTurns: false });
  assert.deepEqual(f.cli, [{ file: 'codex', args: ['app-server', 'daemon', 'version'], shell: false }]);
});

test('recent thread items are chronological, paginated and limited to message text', unix, async t => {
  const f = await fixture(t, (method, params) => {
    if (method === 'thread/loaded/list') return { data: [id] };
    if (method !== 'thread/items/list') return null;
    const items = params.cursor ? [
      { type: 'userMessage', content: [{ type: 'text', text: 'First' }, { type: 'image', url: hidden },
        { type: 'text', text: 'Second', text_elements: [hidden] }] },
      { type: 'agentMessage', text: 'Older' },
    ] : [
      { type: 'agentMessage', text: 'Latest', memoryCitation: hidden, questions: [hidden] },
      { type: 'reasoning', text: hidden }, { type: 'commandExecution', command: hidden },
      { type: 'userMessage', content: [{ type: 'localImage', path: hidden }] },
    ];
    return { data: items.map((item, index) => ({ turnId: 'test', item: { ...item, id: String(index) } })),
      nextCursor: params.cursor ? null : 'older' };
  });
  assert.deepEqual(await f.adapter.read({ limit: 2, threadId: other }), { messages: [
    { role: 'user', text: 'First\nSecond' }, { role: 'assistant', text: 'Latest' },
  ] });
  const pages = f.requests.filter(r => r.method === 'thread/items/list');
  assert.equal(pages.length, 2);
  assert.ok(pages.every(r => r.params.threadId === id && r.params.sortDirection === 'desc'));
});

test('queue passes a literal message argument once and never resumes or sends to an unloaded thread', unix, async t => {
  let loaded = true;
  const f = await fixture(t, method => method === 'thread/loaded/list' ? { data: loaded ? [id] : [other] } : null);
  const text = '$(echo test); "quoted"\nnext line';
  assert.deepEqual(await f.adapter.send({ text }), { state: 'queued' });
  assert.deepEqual(await f.adapter.send({ text: '--resume' }), { state: 'queued' });
  loaded = false;
  for (const action of [f.adapter.read, f.adapter.status, () => f.adapter.send({ text })])
    await assert.rejects(action(), /no longer loaded/);
  assert.deepEqual(f.cli.filter(call => call.args[0] === 'queue'), [
    { file: 'codex', args: ['queue', '--thread', id, '--message', text], shell: false },
    { file: 'codex', args: ['queue', '--thread', id, '--message=--resume'], shell: false },
  ]);
  assert.ok(f.requests.every(r => ['initialize', 'initialized', 'thread/loaded/list'].includes(r.method)));
});

test('mismatched metadata, protocol errors and uncertain queue receipts fail privately', unix, async t => {
  const f = await fixture(t, method => method === 'thread/loaded/list' ? { data: [id] } :
    method === 'thread/read' ? metadata(other) : null);
  await assert.rejects(f.adapter.status(), /no longer loaded/);
  await assert.rejects(f.adapter.read(), error => !String(error).includes(hidden));
  let attempts = 0;
  const adapter = codexAdapter({ threadId: id, run: async (file, args, options) => {
    if (args[0] !== 'queue') return f.run(file, args, options);
    attempts++;
    throw Error(hidden);
  } });
  await assert.rejects(adapter.send({ text: hidden }), error => /unconfirmed/.test(error.message) && !error.message.includes(hidden));
  assert.equal(attempts, 1);
});

test('local CLI picker returns loaded IDs and optional names without prompts, previews, paths or control sequences', unix, async t => {
  const f = await fixture(t, (method, params) => {
    if (method === 'thread/loaded/list') return { data: [id, other, 'wrong'] };
    const data = metadata(params.threadId);
    if (params.threadId === id) data.thread.name = 'Fixture\nTitle';
    return data;
  });
  assert.deepEqual(await listCodex({ run: f.run }), [{ threadId: id, title: 'Fixture Title' }, { threadId: other }]);
  assert.ok(f.requests.every(r => ['initialize', 'initialized', 'thread/loaded/list', 'thread/read'].includes(r.method)));
});

test('supports a user-owned symlink to the local daemon socket', unix, async t => {
  const f = await fixture(t, method => method === 'thread/loaded/list' ? { data: [id] } : metadata(id));
  const socketPath = join(f.directory, 'link');
  await symlink(f.socketPath, socketPath);
  const adapter = codexAdapter({ threadId: id, run: async () => ({ stdout: JSON.stringify({ socketPath }) }) });
  assert.deepEqual(await adapter.status(), { state: 'idle' });
});

test('socket discovery rejects non-sockets, close cancels a waiting operation', unix, async t => {
  const waiting = Promise.withResolvers();
  const f = await fixture(t, () => { waiting.resolve(); });
  const file = join(f.directory, 'not-a-socket'), link = join(f.directory, 'link');
  await writeFile(file, hidden);
  await symlink(file, link);
  for (const socketPath of [file, link, 'ws://other', './relative', f.socketPath + ':/']) {
    const adapter = codexAdapter({ threadId: id, run: async () => ({ stdout: JSON.stringify({ socketPath }) }) });
    await assert.rejects(adapter.status(), /app server/);
  }
  assert.equal(f.requests.length, 0);
  const pending = f.adapter.status();
  await waiting.promise;
  f.adapter.close();
  await assert.rejects(pending);
  await assert.rejects(f.adapter.send({ text: 'ignored' }));
  assert.equal(f.cli.length, 1);
});
