import test from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable, Writable } from 'node:stream';
import { historyPass, syncHistory } from '../gateway/local/sync-history.mjs';
import { executable, presence } from '../gateway/local/presence.mjs';
import { argumentsFor } from '../gateway/local/router.mjs';

const account = 'b'.repeat(64);
const id = '10000000-0000-0000-0000-000000000000';
const record = row => JSON.stringify(row)+'\n';
const codex = message => record({type:'event_msg',payload:{type:'user_message',message}});
const claude = text => record({type:'assistant',message:{role:'assistant',content:[
  {type:'thinking',thinking:'secret'}, {type:'text',text}, {type:'tool_use',input:'secret'},
]}});
const local = process.platform === 'linux' ? test : test.skip;

function fixture(t) {
  const HOME = mkdtempSync(join(tmpdir(),'station-history-'));
  t.after(()=>rmSync(HOME,{recursive:true,force:true}));
  const create = (relative,text) => {
    const path = join(HOME,relative);
    mkdirSync(join(path,'..'),{recursive:true});
    writeFileSync(path,text);
    return path;
  };
  const env = {HOME};
  async function collect(key=account) {
    const rows = [];
    const more = await historyPass(env,key,async row => rows.push(row));
    return {rows,more};
  }
  return {HOME,env,create,collect};
}

test('discovery accepts fixed modes and executable identities, never arbitrary command contents',()=>{
  assert.equal(argumentsFor(['presence']).action,'presence');
  assert.equal(argumentsFor(['sync-history']).action,'sync-history');
  assert.throws(()=>argumentsFor(['sync-history','/different/path']));
  assert.equal(executable('/opt/Cursor'), 'cursor');
  assert.equal(executable('/opt/Antigravity'), 'antigravity');
  assert.equal(executable('/usr/bin/node','/app/@google/gemini-cli/dist/index.js'),'gemini');
  assert.equal(executable('/usr/bin/node','/app/@anthropic-ai/claude-code/cli.js'),'claude');
  assert.equal(executable('/usr/bin/bash','/app/codex.js'),undefined);
  assert.equal(executable('/usr/bin/node','/app/not-copilot.js'),undefined);
});

local('presence projects bounded live metadata, omitting native IDs and private fields',async t=>{
  const {HOME,create} = fixture(t);
  create('.codex/sessions/history.jsonl',codex('secret'));
  const options={home:HOME,counts:new Map([['cursor',2]]),codex:async()=>[{threadId:id,title:'Live\nItem',preview:'secret'}],
    claude:async()=>[{id:'baba0000',title:'Claude Code',conversationId:'c'.repeat(36),path:'secret'}]};
  const result = await presence(options);
  assert.deepEqual(await presence(options),result);
  assert.equal(result.sessions.length,2);
  assert.equal(result.sessions[0].title,'Live Item');
  assert.equal(result.agents.find(a=>a.provider==='cursor').count,2);
  assert.doesNotMatch(JSON.stringify(result),/secret|baba0000|10000000-0000-/);
  assert.ok(result.sessions.every(s=>s.active && /^[a-f0-9]{64}$/.test(s.id)));
});

local('only visible text is sent once, offsets are bytes, and history is isolated by account', async t=>{
  const {HOME,create,collect} = fixture(t);
  const raw = codex('🚀')+record({type:'response_item',payload:{type:'message',role:'user',content:[{type:'input_text',text:'🚀'}]}})
   +record({type:'event_msg',payload:{type:'item_completed',item:{type:'userMessage',content:[{type:'inputText',text:'🚀'}]}}})
   +record({type:'response_item',payload:{type:'message',role:'developer',content:'private'}})
   +record({type:'response_item',payload:{type:'function_call_output',output:'secret'}})
   +codex('password=secret')+codex('<environment_context>private')+codex('visible final');
  const file = create('.codex/sessions/2026/11/10/rollout-'+id+'.jsonl',raw);
  create('.claude/projects/demo/claude.jsonl',claude('Claude answer')+record({type:'user',message:{role:'user',content:[{type:'tool_result',content:'private'}]}}));
  const {rows,more} = await collect();
  assert.equal(rows.length,2);
  assert.equal(more,false);
  const first = rows.find(item=>item.provider==='codex');
  assert.deepEqual(first.messages,[{role:'user',text:'🚀'},{role:'user',text:'visible final'}]);
  assert.deepEqual(rows.find(item=>item.provider==='claude').messages,[{role:'assistant',text:'Claude answer'}]);
  assert.equal(first.nextOffset,Buffer.byteLength(raw));
  assert.doesNotMatch(JSON.stringify(rows),/secret|private/);
  assert.deepEqual((await collect()).rows,[]);
  assert.equal((await collect('c'.repeat(64))).rows.length,2);
  appendFileSync(file,codex('next').slice(0,-1));
  assert.deepEqual((await collect()).rows,[]);
  appendFileSync(file,'\n');
  const next = (await collect()).rows[0];
  assert.equal(next.offset,first.nextOffset);
  assert.equal(next.id,first.id);
  assert.deepEqual(next.messages,[{role:'user',text:'next'}]);
  writeFileSync(file,codex('new file'));
  const rotated = (await collect()).rows[0];
  assert.equal(rotated.offset,0);
  assert.notEqual(rotated.id,first.id);
  const dir = join(HOME,'.local/state/parallax-station/agent-sync',account);
  assert.equal(statSync(dir).mode & 0o777,0o700);
  for (const name of readdirSync(dir)) {
    assert.equal(statSync(join(dir,name)).mode & 0o777,0o600);
    assert.doesNotMatch(readFileSync(join(dir,name),'utf8'),/visible final|new file|Claude answer/);
  }
});

local('lost and incorrect receipts replay the identical range after append',async t=>{
  const {env,create,collect}=fixture(t);
  const file=create('.codex/archived_sessions/rollout-original.jsonl',codex('hello'));
  const run = async receipts=>{
    const output=[];
    const result=syncHistory({env,input:Readable.from([record({account}),...receipts.map(record)]),
      output:new Writable({write(buf,encoding,done){output.push(JSON.parse(buf));done();}})});
    return {result,output};
  };
  const initial=await run([]);
  await assert.rejects(initial.result);
  assert.equal(initial.output.length,1);
  appendFileSync(file,codex('future'));
  const wrong=await run([{nextOffset:0}]);
  await assert.rejects(wrong.result);
  assert.deepEqual(wrong.output,initial.output);
  const resumed=await run([{nextOffset:initial.output[0].nextOffset}]);
  await resumed.result;
  assert.deepEqual(resumed.output,[...initial.output,{done:true,more:true}]);
  assert.equal((await collect()).rows[0].messages[0].text,'future');
});

local('scans custom roots and fixed Windows profile, ignores linked files and directories',async t=>{
  const {env,HOME,create,collect}=fixture(t);
  env.CODEX_HOME=join(HOME,'custom');
  env.CLAUDE_CONFIG_DIR=join(HOME,'claude');
  env.STATION_WINDOWS_HOME=join(HOME,'windows');
  const hidden=create('.codex/sessions/private.jsonl',codex('private'));
  create('custom/sessions/live.jsonl',codex('wsl'));
  create('claude/projects/demo/other.jsonl',claude('other'));
  create('windows/.claude/projects/demo/live.jsonl',claude('windows'));
  symlinkSync(hidden,join(HOME,'custom/sessions/symlink.jsonl'));
  symlinkSync(join(HOME,'.codex'),join(HOME,'windows/.codex'));
  symlinkSync(join(HOME,'.codex/sessions'),join(HOME,'custom/sessions/links'));
  const {rows}=await collect();
  assert.deepEqual(rows.flatMap(r=>r.messages.map(m=>m.text)).sort(),['other','windows','wsl']);
});

local('chunk and pass limits preserve fairness and skip non-message rows',async t=>{
  const {create,collect}=fixture(t);
  for (let n=0;n<14;n++) create('.codex/sessions/'+n+'.jsonl',codex('sample').repeat(256));
  const first=await collect(), second=await collect();
  assert.equal(first.rows.length,8);
  assert.ok(first.more && second.more);
  assert.ok(first.rows.every(row=>row.messages.length===100));
  assert.equal(new Set([...first.rows,...second.rows].map(row=>row.id)).size,14);
  create('.claude/projects/demo/huge.jsonl',claude('🚀'.repeat(80000)).repeat(2));
  create('.claude/projects/demo/empty.jsonl',record({type:'system',message:'private'}));
  const third=await collect();
  assert.ok(third.rows.every(r=>Buffer.byteLength(JSON.stringify(r))<512*1024));
  assert.ok(third.rows.some(r=>!r.messages.length && r.nextOffset>0));
});

local('markdown, tabs and multiline code round-trip, including resumable oversized messages', async t=>{
  const {env,collect,create}=fixture(t);
  const formatting='First paragraph\n\n**Bold** <strong>inline</strong>\n\n```js\n\tif (a < b) {\n\t\tfn();\n\t}\n```';
  const body='a'.repeat(119999)+'🚀 '+formatting+'\n'+('π\t\n'.repeat(530000));
  const bytes=claude(body);
  create('.claude/projects/demo/large.jsonl',bytes);
  let first;
  await assert.rejects(historyPass(env,account,async chunk=>{first=chunk;throw Error('lost');}));
  const all=[];
  for (let n=0;n<24;n++) {
    const {rows,more}=await collect();
    assert.equal(rows.length,1);
    assert.equal(rows[0].offset,all.at(-1)?.nextOffset || 0);
    assert.ok(Buffer.byteLength(JSON.stringify(rows[0]))<512*1024);
    all.push(rows[0]);
    if (!more) break;
  }
  assert.deepEqual(all[0],first);
  assert.equal(all.at(-1).nextOffset,Buffer.byteLength(bytes));
  assert.equal(all.flatMap(row=>row.messages.map(m=>m.text)).join('')===body,true);
});
