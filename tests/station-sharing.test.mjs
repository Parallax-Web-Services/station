import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readInput,Sharing} from '../windows/Assets/Shell/station-host.mjs';

test('user input has no authority over the local RPC, device, lease or approval',()=>{
  const key={type:'keyDown',sequence:2,key:65};
  assert.deepEqual(readInput(JSON.stringify({...key,lease:'fake',workspace:'other',method:'desktop.host.approve'}),1),key);
  for(const packet of [key,{...key,type:'approve',sequence:3},{type:'pointerDown',sequence:3,u:2,v:0,button:'left'},
    {...key,sequence:3,key:522},'x'.repeat(300)])
    assert.throws(()=>readInput(JSON.stringify(packet),2));
});

test('no frame, input or automatic approval for a new host request',async()=>{
  const calls=[];
  const host=new Sharing(async method=>{
    calls.push(method);
    if(method==='desktop.host.enable')return {enabled:true,page:'test'};
    if(method==='desktop.host.status')return {signal:{id:'request',mode:'control',viewerId:'new'},trusted:false};
    return {};
  },()=>{});
  await host.enable();await host.end();host.disable();
  assert.deepEqual(calls,['desktop.host.enable','desktop.host.status','desktop.host.stop','desktop.host.disable']);
});
