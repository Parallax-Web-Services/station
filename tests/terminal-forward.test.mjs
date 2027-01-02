import test from 'node:test';
import assert from 'node:assert/strict';
import { terminalPackets, terminalPipe, readTerminalInput } from '../windows/Assets/Shell/terminal-forward.mjs';
import { Sharing } from '../windows/Assets/Shell/station-host.mjs';

const tick = () => new Promise(resolve => setImmediate(resolve));

test('ANSI and Unicode survive bounded snapshot chunks and output', () => {
  const payload = '\x1b[38;2;255;139;25m🚀 ┃\r\n'.repeat(16000);
  for (const screen of [undefined, {cols:80,rows:24}]) {
    const packets = Array.from(terminalPackets(payload,screen));
    assert.ok(packets.length > 1);
    assert.ok(packets.every(chunk => Buffer.byteLength(chunk) <= 48 * 1024));
    const frames = packets.map(text => JSON.parse(text));
    assert.equal(frames.map(f=>f.data).join(''), payload);
    assert.ok(frames.every(f => f.data.isWellFormed()));
    if (screen) {
      assert.equal(frames.at(-1).more, false);
      assert.ok(frames.slice(0,-1).every(frame => frame.more && frame.type==='snapshot'));
    } else assert.ok(frames.every(frame => frame.type==='output'));
  }
  assert.throws(()=>Array.from(terminalPackets('ø'.repeat(600000),{cols:120,rows:24})));
});

test('input cannot nominate another PTY, invoke RPCs or replay a write', () => {
  const input = {type:'input',data:'x',sequence:4,terminalId:'other',method:'enable'};
  assert.deepEqual(readTerminalInput(JSON.stringify(input),3),{data:'x',sequence:4});
  for (const bad of [{data:''},{data:'\ud800'},{data:'a'.repeat(4097)},{sequence:3},{sequence:5},{type:'approve'}])
    assert.throws(()=>readTerminalInput(JSON.stringify({...input,...bad}),3));
});

test('terminal mode rejects a trusted desktop request before connecting', async () => {
  const methods = [];
  const host = new Sharing(async (method,params)=>{
    methods.push(method);
    if (method.endsWith('enable')) {
      assert.equal(params.terminalId, 'selected');
      return { enabled:true,page:params.page };
    }
    if(method.endsWith('status'))return {signal:{id:'1',mode:'control',canTrust:true}, trusted:true};
  },()=>{}, {id:'selected'});
  await host.enable();
  assert.deepEqual(methods,['desktop.host.enable','desktop.host.status','desktop.host.disable']);
});

test('pending native permission and queued input cannot survive disconnection', async () => {
  const sent = [], writes = [];
  const channel = {readyState:'open',bufferedAmount:0,send:data=>sent.push(JSON.parse(data))};
  const auth = Promise.withResolvers(), ack = Promise.withResolvers();
  const source = {id:'x', current:()=>true, listeners:new Set(), terminal:{cols:90,rows:30},
    serializer:{serialize:({scrollback})=>{assert.equal(scrollback,0);return 'screen';}}};
  let checks = 0;
  const options = {channel, source, active:()=>true, failed:()=>assert.fail(), invoke:async (op,body)=>{
    if(op==='terminalCheck'){checks++;return auth.promise;}
    assert.equal(op,'terminalInput');
    writes.push(body.input);
    return ack.promise;
  }};
  const dispose = terminalPipe(options);
  dispose();
  auth.resolve({terminalId:'x'});
  await tick();
  assert.equal(sent.length,0);
  const stop = terminalPipe(options);
  await tick();
  assert.equal(sent[0].type,'snapshot');
  source.listeners.forEach(fn=>fn('latest'));
  await tick();
  assert.deepEqual(sent[1],{type:'output',data:'latest'});
  source.listeners.forEach(fn=>fn(null));
  await tick();
  assert.equal(sent[2].type,'snapshot');
  assert.equal(checks,4);
  for(const sequence of [1,2]) channel.onmessage({data:JSON.stringify({type:'input',data:'hi',sequence})});
  await tick();
  stop();
  ack.resolve({accepted:true,sequence:1});
  await tick();
  assert.deepEqual(writes,[{data:'hi',sequence:1}]);
  assert.equal(source.listeners.size,0);
});
