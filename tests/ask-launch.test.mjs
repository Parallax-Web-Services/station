import test from 'node:test';
import assert from 'node:assert/strict';
import {askLaunch,startAsk} from '../windows/Assets/Shell/ask-launch.mjs';

function setup({reveal}={}) {
  const tab = {browserId:crypto.randomUUID().replaceAll('-',''),workspace:'alpha',url:'https://my.parallax.link/station/ask'};
  const opens=[], delivered=[];
  let current = true;
  const session = startAsk(tab,{
    call(method,params) {
      const gate = Promise.withResolvers();
      opens.push({method,params,gate});
      return gate.promise;
    },
    current:() => current,
    mount:opts => ({...opts,sending(){}}),
    reveal:reveal || (async (action,draft) => delivered.push({action,draft}))
  });
  return {tab,session,opens,delivered,leave(){current=false;},
    ready(extra={}) {opens.at(-1).gate.resolve({id:tab.browserId,workspace:tab.workspace,...extra});}};
}
const draft=['hello','data:image/png;base64,private',true];

test('the first composer can mount before opening a view and a warmup never contains a draft',async()=>{
  const {tab,session,opens,delivered,ready}=setup();
  assert.equal(askLaunch(tab.browserId),session);
  assert.equal(opens.length,0);
  const opening=session.connect();
  assert.equal(opening,session.connect());
  assert.equal(opens.length,1);
  assert.equal(opens[0].method,'browser.open');
  assert.deepEqual(opens[0].params,{askId:tab.browserId,url:tab.url,workspace:'alpha',forceInside:true});
  ready();
  await opening;
  assert.deepEqual(delivered,[]);
  session.close();
});

test('accept a single explicit action after readiness, including privacy and attachment',async()=>{
  for (const action of ['send','history','tools','compose']) {
    const {tab,session,opens,delivered,ready}=setup();
    const first=session.composer.transfer(action,draft);
    await assert.rejects(session.composer.transfer(action,draft));
    assert.equal(opens.length,1);
    assert.equal(session.busy,true);
    assert.deepEqual(delivered,[]);
    ready();
    await first;
    assert.deepEqual(delivered,[{action,draft}]);
    assert.equal(askLaunch(tab.browserId),undefined);
    await assert.rejects(session.composer.transfer(action,draft));
  }
});

test('late readiness after cancel, tab change, close or workspace mismatch cannot submit',async()=>{
  for (const stop of ['cancel','leave','close','workspace','id','auth']) {
    const {session,delivered,ready,leave}=setup();
    const sent=session.composer.transfer('send',draft);
    if (stop==='leave') leave();
    if (stop==='cancel') session.composer.cancel();
    if (stop==='close') session.close();
    ready(({workspace:{workspace:'beta'},id:{id:'different'},auth:{authenticationRequired:true}})[stop]);
    await assert.rejects(sent);
    assert.deepEqual(delivered,[]);
    session.close();
  }
});

test('connection failure needs another deliberate action and never resubmits on its own',async()=>{
  const {session,opens,ready,delivered}=setup();
  const first=session.composer.transfer('send',draft);
  opens[0].gate.reject(Error('Offline'));
  await assert.rejects(first,/Offline/);
  const second=session.connect();
  ready(); await second;
  assert.equal(opens.length,2);
  assert.deepEqual(delivered,[]);
  await session.composer.transfer('tools',draft);
  assert.deepEqual(delivered,[{action:'tools',draft}]);
});

test('a failed handoff retains the composer and does not retry a send',async()=>{
  let transfers=0;
  const {tab,session,opens,ready}=setup({reveal:async()=>{
    if (++transfers===1) throw Error('Delivery unconfirmed');
  }});
  const first=session.composer.transfer('send',draft);
  ready();
  await assert.rejects(first,/unconfirmed/);
  assert.equal(askLaunch(tab.browserId),session);
  assert.equal(session.busy,false);
  assert.equal(transfers,1);
  assert.equal(opens.length,1);
  const review = session.composer.transfer('history',draft);
  assert.equal(opens.length,2);
  ready(); await review;
  assert.equal(transfers,2);
  assert.equal(askLaunch(tab.browserId),undefined);
});

// Exercise the exact function injected by the native host. The real controls
// and PNG decode are covered in the Windows startup check.
async function hosted() {
  const {readFile} = await import('node:fs/promises');
  const {runInNewContext} = await import('node:vm');
  const code = await readFile(new URL('../windows/Assets/Shell/ask-handoff.js', import.meta.url),'utf8');
  const clicks = [], location = {href:'https://my.parallax.link/station/ask'};
  const controls = {
    textarea:{value:''},
    '#private':{checked:false,dispatchEvent(){}},
    '#remove':{disabled:false},
    '#zoom img':{hasAttribute(){return !!this.src;},getAttribute(){return this.src;}},
    ...Object.fromEntries(['send','tools','history'].map(action=>['#'+action,{click:()=>clicks.push(action)}]))
  };
  const chat = {
    shadowRoot:{querySelector:selector=>controls[selector]},
    compose(text,image) {
      controls.textarea.value = text;
      if (image) controls['#remove'].disabled = true;
      return '';
    }
  };
  const handoff = runInNewContext('('+code+')',{location,Event,document:{getElementById:()=>chat}});
  return {handoff,chat,controls,clicks,location};
}

test('only the requested operation runs, after its own screenshot is ready',async()=>{
  for (const action of ['compose','history','tools','send']) {
    const {handoff,chat,controls,clicks}=await hosted();
    assert.equal(handoff('reserved',action,draft),'preparing');
    assert.equal(chat.finishStationDraft('other tab'),null);
    assert.equal(controls['#private'].checked,true);
    assert.deepEqual(clicks,[]);
    controls['#zoom img'].src=draft[1];
    controls['#remove'].disabled=false;
    assert.equal(chat.finishStationDraft('reserved'),'');
    assert.deepEqual(clicks,action==='compose'?[]:[action]);
    assert.equal(chat.finishStationDraft,undefined);
  }
});

test('a stale page, changed consent or a failed image decode cannot submit',async()=>{
  for (const change of ['location','text','consent','image','disabled']) {
    const {handoff,chat,controls,clicks,location}=await hosted();
    assert.equal(handoff('reserved','send',draft),'preparing');
    controls['#remove'].disabled=false;
    controls['#zoom img'].src=draft[1];
    if (change==='location') location.href='https://example.org/station/ask';
    if (change==='text') controls.textarea.value='unrelated';
    if (change==='consent') controls['#private'].checked=false;
    if (change==='image') controls['#zoom img'].src='';
    if (change==='disabled') controls['#send'].disabled=true;
    assert.equal(chat.finishStationDraft('reserved'),null);
    assert.deepEqual(clicks,[]);
    assert.equal(chat.finishStationDraft,undefined);
  }
});
