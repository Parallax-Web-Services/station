import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { attachClaude, claudeAdapter, listClaude } from '../gateway/local/claude.mjs';

const sessionId = '7c5dcf5d';
const terminal = { stdin: { isTTY: true }, stdout: { isTTY: true } };
const example = { id: sessionId, kind: 'background', pid: 100, state: 'working', status: 'busy',
  startedAt: 100000, sessionId: '87f3a623-67cf-425c-964f-28b22b470f78', name: 'Review changes', cwd: '/private/example' };

function fixture(rows = [example], output = 'recent output') {
  const commands = [];
  const run = async (program, args, options) => {
    commands.push({ program, args, options });
    return { stdout: args[0] === 'agents' ? JSON.stringify(rows) : output, stderr: 'private diagnostics' };
  };
  return { run, commands, adapter: claudeAdapter({ sessionId, run }) };
}

test('the local Claude picker projects only running background IDs and titles', async () => {
  const { run, commands } = fixture([
    { ...example, name: '\x1b[36mReview\x1b[0m \n changes', detail: 'private prompt' },
    { ...example, id: '01234567', name: null, state: 'done', status: 'idle', description: 'do not use' },
    { ...example, id: '11111111', kind: 'interactive' },
    { ...example, id: '22222222', pid: undefined, state: 'blocked' },
    { ...example, id: '33333333', state: 'stopped' },
    { ...example, id: '--help' }, { ...example, id: '44444444' }, { ...example, id: '44444444' },
  ]);
  assert.deepEqual(await listClaude({ run }), [{ id: sessionId, title: 'Review changes' }, { id: '01234567', title: 'Claude Code' }]);
  assert.deepEqual(commands.map(c => c.args), [['agents', '--json']]);
});

test('the Claude reader bounds recent terminal text and exposes no message or attach methods', async () => {
  const { adapter, commands } = fixture([example], 'older\r\n\x1b[32mresult\x1b[0m\n\n  next\x07\n');
  assert.deepEqual(Object.keys(adapter).sort(), ['close', 'read', 'status']);
  assert.deepEqual(await adapter.status(), { state: 'working' });
  assert.deepEqual(await adapter.read({ limit: 2 }), { messages: [
    { role: 'terminal', text: 'result' }, { role: 'terminal', text: '  next' },
  ] });
  assert.deepEqual(commands.map(c => c.args), [
    ['agents', '--json', '--all'], ['agents', '--json', '--all'], ['logs', sessionId],
  ]);
  assert.ok(commands.every(c => c.program === 'claude' && c.options.shell === false && c.options.timeout > 0 && c.options.maxBuffer > 0));
  adapter.close();
  await assert.rejects(adapter.status(), /closed/);
  assert.equal(commands.length, 3);
});

test('CLI diagnostics and other background sessions never stand in for the selected ID', async () => {
  for (const rows of [[], [{ ...example, id: '11111111', name: sessionId }], [example, example],
    [{ ...example, kind: 'interactive' }]]) {
    const { adapter, commands } = fixture(rows);
    assert.deepEqual(await adapter.status(), { state: 'unavailable' });
    await assert.rejects(adapter.read(), /unavailable/);
    assert.ok(commands.every(c => c.args[0] === 'agents'));
  }
  for (const run of [async () => { throw Error('private message'); }, async () => ({ stdout: 'private output' })]) {
    await assert.rejects(claudeAdapter({ sessionId, run }).status(), e => !e.message.includes('private'));
  }
  const rows = [example];
  const { adapter } = fixture(rows);
  await adapter.status();
  rows[0] = { ...example, sessionId: 'another-conversation' };
  await assert.rejects(adapter.read(), /unavailable/);
});

test('Claude state is allowlisted, including jobs that have ended', async () => {
  for (const state of ['working', 'blocked', 'done', 'failed', 'stopped']) {
    const { adapter } = fixture([{ ...example, state, pid: undefined }]);
    assert.deepEqual(await adapter.status(), { state });
  }
  const { adapter } = fixture([{ ...example, state: 'sensitive description', pid: undefined }]);
  assert.deepEqual(await adapter.status(), { state: 'unavailable' });
});

test('malformed IDs and line counts fail before spawning any CLI command', async () => {
  const { adapter, run, commands } = fixture();
  for (const id of ['--help', '7c5d', sessionId + '; pwd', example.sessionId, 'a title', '12345678\n', [sessionId]]) {
    assert.throws(() => claudeAdapter({ sessionId: id, run }), /background ID/);
    await assert.rejects(attachClaude({ sessionId: id, run, terminal, launch: assert.fail }), /background ID/);
  }
  for (const limit of [-1, 0, 1.5, 51, '4']) await assert.rejects(adapter.read({ limit }), /lines/);
  assert.equal(commands.length, 0);
});

test('closing the local reader aborts an outstanding lookup without stopping the job', async () => {
  let signal;
  const adapter = claudeAdapter({ sessionId, run: async (_program, _args, options) => {
    signal = options.signal;
    return { stdout: JSON.stringify([example]) };
  } });
  const pending = adapter.read();
  adapter.close();
  assert.equal(signal.aborted, true);
  await assert.rejects(pending, /closed/);
});

test('attach is an explicit local TTY action restricted to a live, exact job ID', async () => {
  const { run } = fixture();
  const launches = [];
  const launch = (...args) => {
    launches.push(args);
    const child = new EventEmitter();
    queueMicrotask(() => child.emit('close', 0));
    return child;
  };
  await assert.rejects(attachClaude({ sessionId, run, launch, terminal: { stdin: {}, stdout: {} } }), /interactive/);
  await assert.rejects(attachClaude({ sessionId, run: fixture([{ ...example, pid: undefined }]).run, terminal, launch }), /running/);
  await attachClaude({ sessionId, run, terminal, launch });
  assert.deepEqual(launches, [['claude', ['attach', sessionId], { shell: false, stdio: 'inherit' }]]);
});
