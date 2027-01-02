import test from 'node:test';
import assert from 'node:assert/strict';
import { argumentsFor, bind, discover } from '../gateway/local/router.mjs';
import { renderMessages } from '../gateway/local/console.mjs';

const threadId='12345678-abcd-4d33-8a77-abcdefffffff';
const job='012345ab';

test('local provider, target and permissions are explicit and cannot become commands', () => {
  for(const args of [
    ['attach','codex',threadId], ['list','any'], ['console','any',job], ['console','codex',job],
    ['console','claude',job,'--allow-send'], ['mcp','codex',threadId,'--allow-send','--more'],
    ['mcp','codex',threadId+';echo'], ['mcp','claude','--help'], ['mcp','claude',job,'--allow-send'],
  ]) assert.throws(()=>argumentsFor(args));
  assert.equal(argumentsFor(['console','codex',threadId]).allowSend,false);
  assert.equal(argumentsFor(['attach','claude',job]).action,'attach');
});

test('local picker omits private fields and preserves the other provider on failure', async () => {
  assert.deepEqual(await discover({
    listCodex:async()=>[{threadId, title:'My task\n', cwd:'private', preview:'secret'},{threadId:'bad'}],
    listClaude:async()=>{throw Error('diagnostics');},
  }),{sessions:[{provider:'codex',id:threadId,title:'My task'}],unavailable:['claude']});
});

test('only the explicitly authorized Codex binding can send, to one fixed target', async () => {
  const requests=[];
  const fake=selection=>({
    send:async params=>requests.push({selection,params}),
    read:async params=>requests.push({selection,params}),
    close(){},
  });
  const create=(...args)=>bind(argumentsFor(args),{codexAdapter:fake,claudeAdapter:fake});
  assert.equal(create('mcp','codex',threadId).send,undefined);
  assert.equal(create('mcp','claude',job).send,undefined);
  const writable=create('mcp','codex',threadId,'--allow-send');
  await writable.send({text:'ok',threadId:'different'});
  assert.throws(()=>writable.send({text:'\x1b[6n'}));
  assert.throws(()=>writable.read({limit:1000}));
  assert.deepEqual(requests,[{selection:{threadId},params:{text:'ok'}}]);
});

test('agent output cannot set terminal titles, write the clipboard or query the viewer',()=>{
  const out=renderMessages([{role:'assistant',text:'\x1b]52;c;YWJj\x07\x1b[6n\u009b31m\n🚀'}]);
  assert.doesNotMatch(out,/[\x00-\x09\x0b-\x1f\x7f-\x9f]/);
  assert.match(out,/🚀/);
});
