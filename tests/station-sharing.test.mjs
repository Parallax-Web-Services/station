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
    if(method==='desktop.host.status')return {signal:{id:'request',mode:'control',canTrust:true},trusted:false};
    return {};
  },()=>{});
  await host.enable();await host.end();host.disable();
  assert.deepEqual(calls,['desktop.host.enable','desktop.host.status','desktop.host.stop','desktop.host.disable']);
});

function fixture(t, handlers={}) {
  const calls=[], status={};
  const host=new Sharing(async(method,params)=>{
    const action=method.slice('desktop.host.'.length);
    calls.push({action,...params});
    if(handlers[action])return handlers[action](params);
    if(action==='enable')return {enabled:true,page:params.page};
    if(action==='status')return {signal:null,count:0};
    if(action==='approve')return {approved:false};
    return {};
  },patch=>Object.assign(status,patch));
  t.after(()=>host.disable());
  return {host,status,calls};
}

test('closing the tab can cancel an in-flight enable on its own page',async t=>{
  const result=Promise.withResolvers();
  const {host,status,calls}=fixture(t,{enable:()=>result.promise});
  const enabling=host.enable();
  host.disable();
  result.resolve({enabled:true,page:host.page});
  await enabling;
  assert.deepEqual(calls.map(c=>c.action),['enable','disable']);
  assert.ok(calls[0].page && calls[0].page===calls[1].page);
  assert.equal(status.enabled,false);
});

test('page conflict on first heartbeat cancels availability and reports the error',async t=>{
  const {host,status,calls}=fixture(t,{status:()=>{throw Error('Already sharing');}});
  await host.enable();
  assert.equal(status.enabled,false);
  assert.equal(status.error,'Already sharing');
  assert.deepEqual(calls.map(c=>c.action),['enable','status','disable']);
  assert.equal(calls[0].page,calls[2].page);
});

const first={id:'first',mode:'view',canTrust:true};
const second={id:'second',mode:'control',canTrust:true};

for(const revoke of [false,true]){
  test(`${revoke?'revoke':'end'} prevents a delayed heartbeat from restoring a request or trust`,async t=>{
    const late=Promise.withResolvers(), stopped=Promise.withResolvers();
    let response={signal:first,count:1};
    const {host,status,calls}=fixture(t,{
      status:()=>response,
      [revoke?'revoke':'stop']:()=>stopped.promise
    });
    await host.enable();
    response=late.promise;
    const polling=host.poll();
    const ending=host.end(revoke);
    assert.equal(status.request,null);
    late.resolve({signal:first,count:1,trusted:true});
    await polling;
    await host.poll();
    assert.equal(calls.filter(c=>c.action==='status').length,2);
    assert.equal(status.count,revoke?0:1);
    assert.equal(status.request,null);
    assert.equal(status.enabled,true);
    assert.equal(calls.at(-1).session,first.id);
    stopped.resolve({});
    await ending;
    response={signal:first,count:revoke?0:1,trusted:true};
    await host.poll();
    assert.ok(!calls.some(c=>c.action==='approve'));
    assert.equal(status.request,null);
    response={signal:second,count:0,trusted:false};
    await host.poll();
    assert.equal(status.request,second);
    assert.equal(status.stage,'waiting');
  });
}

test('stale errors and stale native responses cannot close the next session',async t=>{
  const late=Promise.withResolvers();
  let response={signal:first,count:1};
  const {host,status}=fixture(t,{status:()=>response});
  await host.enable();
  response=late.promise;
  const polling=host.poll();
  await host.end(true);
  late.reject(Error('Previous heartbeat failed'));
  await polling;
  response={signal:second,count:0};
  await host.poll();
  response={stale:true};
  await host.poll();
  assert.equal(status.enabled,true);
  assert.equal(status.request,second);
  assert.equal(status.count,0);
});

test('late Windows approval never starts a peer for the replacement request',async t=>{
  const approval=Promise.withResolvers();
  let signal=first;
  const {host,status,calls}=fixture(t,{status:()=>({signal}),approve:()=>approval.promise});
  await host.enable();
  const pending=host.approve(true);
  assert.equal(status.stage,'confirming');
  signal=second;
  await host.poll();
  approval.resolve({approved:true});
  await pending;
  assert.equal(status.request,second);
  assert.equal(status.stage,'waiting');
  assert.deepEqual(calls.map(c=>c.action),['enable','status','approve','status']);
  assert.equal(calls[2].session,first.id);
});

test('automatic reconnect keeps polling while an older approval is still pending',async t=>{
  const old=Promise.withResolvers(), next=Promise.withResolvers();
  let signal=first;
  const {host,status,calls}=fixture(t,{
    status:()=>({signal,trusted:true}),
    approve:({session})=>session===first.id?old.promise:next.promise
  });
  await host.enable();
  signal=second;
  await host.poll();
  old.resolve({approved:false});
  await host.poll();
  await host.approve(true);
  assert.deepEqual(calls.filter(c=>c.action==='approve').map(c=>c.session),[first.id,second.id]);
  assert.equal(status.request,second);
  assert.equal(status.enabled,true);
  host.disable();
  next.resolve({approved:true});
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(status.enabled,false);
  assert.equal(status.request,null);
  assert.equal(calls.at(-1).action,'disable');
});

function screenPeers(t){
  const counts={stopped:0,closed:0};
  const track={stop:()=>counts.stopped++};
  const stream={getTracks:()=>[track],getVideoTracks:()=>[track]};
  const canvas={getContext:()=>({drawImage(){}}),captureStream:()=>stream};
  class Peer {
    iceGatheringState='complete';
    async setRemoteDescription(){}
    addTrack(){}
    async createAnswer(){return {sdp:'v=0\r\na=candidate:fixture'};}
    async setLocalDescription(description){this.localDescription=description;}
    close(){counts.closed++;}
  }
  const mock={RTCPeerConnection:Peer,Image:class {async decode(){}},document:{createElement:()=>canvas}};
  for(const [key,value] of Object.entries(mock)){
    const original=Object.getOwnPropertyDescriptor(globalThis,key);
    t.after(()=>original?Object.defineProperty(globalThis,key,original):delete globalThis[key]);
    globalThis[key]=value;
  }
  return counts;
}

test('viewer cancellation during answer closes only its peer and keeps other device trust',async t=>{
  const counts=screenPeers(t);
  let signal={...first,sdp:'v=0'};
  const {host,status,calls}=fixture(t,{
    status:()=>({signal,count:1}),
    approve:()=>({approved:true}),
    frame:()=>({jpeg:'',width:16,height:16}),
    answer:()=>({accepted:false,ended:true})
  });
  await host.enable();
  await host.approve(true);
  assert.equal(status.enabled,true);
  assert.equal(status.request,null);
  assert.equal(status.count,1);
  assert.deepEqual(counts,{stopped:1,closed:1});
  assert.equal(host.stream,null);
  assert.ok(host.timer);
  assert.equal(calls.at(-1).action,'answer');
  signal=second;
  await host.poll();
  assert.equal(status.request,second);
  assert.equal(status.stage,'waiting');
  assert.equal(calls.at(-1).action,'status');
});

const tick=()=>new Promise(resolve=>setImmediate(resolve));
const packet=sequence=>({data:JSON.stringify({type:'keyDown',key:65,sequence})});

async function screen(t,handlers={},mode='control'){
  screenPeers(t);
  const signal={...second,mode,sdp:'v=0'};
  const session=fixture(t,{
    status:()=>({signal,count:1}),
    approve:()=>({approved:true}),
    frame:()=>({jpeg:'',width:16,height:16}),
    answer:()=>({accepted:true,count:1}),
    renew:()=>({acquired:true}),
    input:({input})=>({accepted:true,sequence:input.sequence}),
    ...handlers
  });
  const {host}=session;
  await host.enable();
  await host.approve(false);
  const pc=host.pc;
  const sent=[];
  function open(props={}){
    const channel={readyState:'open',protocol:'station-ready-v1',ordered:true,label:'station-input-v1',
      close(){this.readyState='closed';},send(data){sent.push(JSON.parse(data).type);},...props};
    pc.ondatachannel({channel});
    return channel;
  }
  return {...session,pc,sent,open};
}

test('control readiness waits for the native lease, and never replays an early packet',async t=>{
  const lease=Promise.withResolvers();
  const {open,sent,calls}=await screen(t,{renew:()=>lease.promise});
  const dc=open();
  dc.onmessage(packet(1));
  assert.deepEqual(sent,[]);
  lease.resolve({acquired:true});
  await tick();
  assert.deepEqual(sent,['ready']);
  dc.onmessage(packet(2));
  await tick();
  assert.deepEqual(calls.filter(c=>c.action==='input').map(c=>c.input.sequence),[2]);
  assert.deepEqual(sent,['ready']);
});

test('only a single reliable ordered control channel can acquire input, including legacy clients',async t=>{
  const {open,calls,sent}=await screen(t);
  for(const invalid of [{ordered:false},{maxPacketLifeTime:0},{maxRetransmits:0},{protocol:'unknown'},{label:'station-terminal-v1'}])
    assert.equal(open(invalid).readyState,'closed');
  assert.equal(calls.filter(c=>c.action==='renew').length,0);
  const legacy=open({protocol:''});
  await tick();
  assert.equal(open().readyState,'closed');
  legacy.onmessage(packet(1));
  await tick();
  assert.deepEqual(sent,[]);
  assert.equal(calls.filter(c=>c.action==='renew').length,1);
  assert.equal(calls.filter(c=>c.action==='input').length,1);
});

test('view-only requests cannot open an input channel',async t=>{
  const {open,calls}=await screen(t,{},'view');
  assert.equal(open().readyState,'closed');
  assert.ok(!calls.some(c=>c.action==='renew'));
});

for(const action of ['renew','input']){
  test('native '+action+' rejection demotes to view without losing video or trust',async t=>{
    const {host,status,calls,sent,open,pc}=await screen(t,{[action]:()=>({viewOnly:true})});
    const dc=open();
    await tick();
    dc.onmessage(packet(1));
    await tick();
    dc.onmessage(packet(2));
    assert.deepEqual(sent,action==='renew'?['viewOnly']:['ready','viewOnly']);
    await dc.onopen();
    assert.equal(status.viewOnly,true);
    assert.equal(status.enabled,true);
    assert.equal(status.count,1);
    assert.equal(host.pc,pc);
    assert.equal(sent.at(-1),'viewOnly');
    assert.equal(calls.filter(c=>c.action==='input').length,action==='renew'?0:1);
    assert.equal(calls.filter(c=>c.action==='renew').length,1);
    assert.ok(!calls.some(c=>['disable','stop','releaseInput'].includes(c.action)));
    await host.end();
    assert.equal(status.viewOnly,false);
  });
}

test('a malformed packet releases held input once and leaves the screen visible',async t=>{
  const {calls,host,open,pc,sent}=await screen(t);
  const dc=open();
  await tick();
  dc.onmessage(packet(1));
  dc.onmessage(packet(1));
  dc.onmessage(packet(2));
  dc.onerror();
  dc.onclose();
  await tick();
  assert.equal(host.pc,pc);
  assert.deepEqual(sent,['ready','viewOnly']);
  assert.equal(calls.filter(c=>c.action==='input').length,1);
  assert.equal(calls.filter(c=>c.action==='releaseInput').length,1);
});

test('a late lease cannot re-enable input across a transient disconnect',async t=>{
  const lease=Promise.withResolvers();
  const {calls,host,open,pc,sent,status}=await screen(t,{renew:()=>lease.promise});
  const dc=open();
  pc.connectionState='disconnected';
  pc.onconnectionstatechange();
  assert.ok(host.disconnectTimer);
  lease.resolve({acquired:true});
  await tick();
  pc.connectionState='connected';
  pc.onconnectionstatechange();
  dc.onmessage(packet(1));
  assert.equal(host.pc,pc);
  assert.equal(host.disconnectTimer,null);
  assert.deepEqual(sent,['viewOnly','viewOnly']);
  assert.equal(calls.filter(c=>c.action==='releaseInput').length,1);
  assert.ok(!calls.some(c=>c.action==='input'));
  pc.connectionState='failed';
  await pc.onconnectionstatechange();
  assert.equal(host.pc,null);
  assert.equal(status.enabled,true);
  assert.equal(status.count,1);
  assert.equal(calls.at(-1).action,'stop');
});

test('a disconnect near the initial connection deadline gets the same eight seconds to recover',async t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  const {host,pc,calls,status}=await screen(t,{},'view');
  t.mock.timers.tick(29000);
  pc.connectionState='connected';
  pc.onconnectionstatechange();
  pc.connectionState='disconnected';
  pc.onconnectionstatechange();
  t.mock.timers.tick(7999);
  assert.equal(host.pc,pc);
  t.mock.timers.tick(1);
  await tick();
  assert.equal(host.pc,null);
  assert.equal(calls.at(-1).action,'stop');
  assert.equal(status.enabled,true);
});

test('desktop review opens a single local decision and sends nothing while awaiting it',async t=>{
  const approval=Promise.withResolvers();
  const {host,status,calls}=fixture(t,{
    status:()=>({signal:second,review:true,trusted:false}),
    approve:()=>approval.promise
  });
  await host.enable();
  await host.poll();
  assert.equal(status.stage,'confirming');
  assert.deepEqual(calls.map(c=>c.action),['enable','status','approve','status']);
  assert.equal(calls[2].remember,false);
  approval.resolve({approved:false});
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(status.request,null);
  assert.equal(status.enabled,true);
  assert.equal(calls.length,4);
});
