import test from 'node:test';
import assert from 'node:assert/strict';
import { syncBuiltinESMExports } from 'node:module';
import fs, { appendFileSync, utimesSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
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

local('recent Claude metadata uses the sync identity and never opens a transcript or declares a live job',async t=>{
  const {HOME,env,create,collect}=fixture(t);
  env.STATION_WINDOWS_HOME=join(HOME,'windows');
  env.CLAUDE_CONFIG_DIR=join(HOME,'custom');
  const now = Date.UTC(2027,0,2,12);
  const write = (name,age) => {
    const path = create(name,claude('never publish this private prompt'));
    const modified = new Date(now - age);
    utimesSync(path,modified,modified);
    return path;
  };
  const wsl=write('custom/projects/private/'+id+'.jsonl',60000);
  write('windows/.claude/projects/demo/'+id.replace(/^1/,'2')+'.jsonl',86400000);
  write('custom/projects/private/too-old.jsonl',86401000);
  write('custom/projects/private/future.jsonl',-60000);
  write('custom/projects/private/agent-subtask.jsonl',120000);
  write('.codex/sessions/no-codex-history.jsonl',4000);
  symlinkSync(wsl,join(HOME,'custom/projects/private/link.jsonl'));
  const opened=[];
  for (const method of ['openSync','readFileSync']) {
    const original=fs[method];
    t.mock.method(fs,method,(path,...args)=>{
      if (String(path).endsWith('.jsonl')) opened.push(path);
      return original(path,...args);
    });
  }
  syncBuiltinESMExports();
  const options={env,now,counts:new Map(),codex:async()=>[],claude:async()=>{throw Error('offline')}};
  let result;
  try { result=await presence(options); }
  finally { t.mock.restoreAll(); syncBuiltinESMExports(); }
  assert.deepEqual(opened,[]);
  assert.deepEqual(result.agents.find(row=>row.provider==='claude'),{provider:'claude',active:false,count:0});
  assert.deepEqual(result.sessions.map(row=>row.source),['wsl','windows']);
  assert.notEqual(result.sessions[0].id,result.sessions[1].id);
  assert.equal(result.sessions[0].updatedAt,new Date(now-60000).toISOString());
  assert.doesNotMatch(JSON.stringify(result),/private|prompt|10000000-0000-|\.jsonl/);
  const imported = (await collect()).rows.map(row=>row.id);
  for(const row of result.sessions) {
    assert.equal(row.active,false);
    assert.equal(row.title,'Claude Code · '+row.id.slice(0,8));
    assert.ok(imported.includes(row.id));
  }
  const withLive=await presence({...options,claude:async()=>[{id:'1234abcd',conversationId:id,title:'Running'}]});
  assert.equal(withLive.sessions.length,2);
  assert.equal(withLive.sessions[0].active,true);
  assert.equal(withLive.sessions[0].id,result.sessions[0].id);
  assert.equal(withLive.sessions[1].source,'windows');
  assert.equal(withLive.agents.find(row=>row.provider==='claude').count,1);
});

local('100 Codex threads leave room for Claude live jobs and both platforms of recent history',async t=>{
  const {HOME,env,create}=fixture(t);
  env.STATION_WINDOWS_HOME=join(HOME,'windows');
  const now=Date.UTC(2027,0,2,12);
  for (let i=1; i<=21; i++) {
    const root=i===21 ? 'windows/' : '';
    const path=create(root+'.claude/projects/demo/'+i+'.jsonl',claude('private text'));
    const modified=new Date(now-i*1000);
    utimesSync(path,modified,modified);
  }
  const {sessions,agents}=await presence({env,now,counts:new Map(),
    codex:async()=>Array.from({length:100},(_,i)=>({threadId:i.toString(16).padStart(8,'0')+id.slice(8)})),
    claude:async()=>[{id:'babaface',title:'Claude background job'}]});
  assert.equal(sessions.length,100);
  assert.equal(new Set(sessions.map(row=>row.id)).size,100);
  assert.equal(agents.find(row=>row.provider==='codex').count,100);
  assert.equal(agents.find(row=>row.provider==='claude').count,1);
  assert.ok(sessions.some(row=>row.provider==='claude' && row.active));
  const recent=sessions.filter(row=>!row.active);
  assert.equal(recent.length,12);
  assert.equal(recent.filter(row=>row.source==='windows').length,1);
  assert.equal(recent[0].updatedAt,new Date(now-1000).toISOString());
});

local('each provider and platform gets a recent history slot while older sessions advance',async t=>{
  const {HOME,env,create,collect}=fixture(t);
  env.STATION_WINDOWS_HOME=join(HOME,'windows');
  const lanes=['.codex/sessions','windows/.codex/sessions','.claude/projects/demo','windows/.claude/projects/demo'];
  const now=Date.now();
  for (let i=0;i<16;i++) {
    const lane=lanes[Math.max(0,i-12)];
    const make=lane.includes('.codex') ? codex : claude;
    const path=create(lane+'/'+i+'.jsonl',make('message '+i).repeat(250));
    const modified=new Date(now-i*1000);
    utimesSync(path,modified,modified);
  }
  const first=await collect(), second=await collect();
  for (const {rows} of [first,second]) {
    assert.equal(rows.length,8);
    assert.deepEqual(rows.slice(0,4).map(row=>row.messages[0].text),[0,13,14,15].map(i=>'message '+i));
  }
  assert.equal(new Set([...first.rows,...second.rows].map(row=>row.id)).size,12);
});

local('Claude Desktop titles map only by matching session UUID and mirrors stay a single recent row',async t=>{
  const {HOME,env,create,collect}=fixture(t);
  env.STATION_WINDOWS_HOME=join(HOME,'win');
  const index='win/AppData/Local/Claude-Data/claude_pzs8sxrjxfjjc/claude-code-sessions/'+id+'/'+id+'/local_'+id+'.json';
  const now=Date.now()+2000;
  const old=create('.claude/projects/a/'+id+'.jsonl',claude('unread content'));
  utimesSync(old,(now-5000)/1000,(now-5000)/1000);
  create('win/.claude/projects/b/'+id+'.jsonl',claude('another private message'));
  const options={env,counts:new Map(),codex:async()=>[],claude:async()=>[],now};
  const write=changes=>create(index,record({cliSessionId:id,title:'A desktop fixture',privateNotes:'not for presence',...changes}));
  write({});
  const {sessions}=await presence(options);
  assert.equal(sessions.length,1);
  assert.equal(sessions[0].title,'A desktop fixture');
  assert.equal(sessions[0].source,'windows');
  assert.equal(sessions[0].active,false);
  assert.doesNotMatch(JSON.stringify(sessions),/unread|private|not for presence/);
  const stored=(await collect()).rows;
  assert.equal(stored.length,2);
  assert.ok(stored.some(row=>row.id===sessions[0].id));
  write({isArchived:true});
  assert.equal((await presence(options)).sessions.length,0);
  for(const meta of [{cliSessionId:'unrelated'}, {title:'api_key=private'}, {title:null}]) {
    write(meta);
    assert.match((await presence(options)).sessions[0].title,/^Claude Code · [0-9a-f]{8}$/);
  }
  const target=create('unrelated.json',record({cliSessionId:id,title:'symlinked'}));
  rmSync(join(HOME,index));
  symlinkSync(target,join(HOME,index));
  assert.doesNotMatch(JSON.stringify(await presence(options)),/symlinked/);
});
