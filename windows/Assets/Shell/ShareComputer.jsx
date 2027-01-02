import React, {useEffect, useRef, useState} from 'react';
import { SignalIcon } from '@heroicons/react/20/solid';
import { call, subscribe } from './bridge';
import { Sharing } from './station-host.mjs';

export default function ShareComputer({workspace,visible}) {
  const host=useRef(null);
  const [{busy,enabled,request,stage,count,error,viewOnly},setStatus]=useState({});
  const [saved,setSaved]=useState(0);
  const [forgetting,setForgetting]=useState(false);
  useEffect(()=>{
    setStatus({});
    setSaved(0);
    const unsubscribe=subscribe(event=>{
      const current=host.current;
      if(current && event.type==='desktop.stopped' && event.workspace===workspace && event.page===current.page)
        current.disable(event.reason||'',false);
    });
    return ()=>{
      unsubscribe();
      const previous=host.current;
      host.current=null;
      previous?.disable();
    };
  },[workspace]);

  useEffect(()=>{
    if(!visible || enabled || busy || forgetting)return;
    let current=true;
    call('desktop.host.saved',{workspace}).then(
      result=>{if(current)setSaved(result.count);},
      ()=>{if(current)setSaved(-1);}
    );
    return ()=>{current=false;};
  },[workspace,visible,enabled,busy,forgetting]);

  async function revoke(){
    if(enabled)return host.current.end(true);
    setForgetting(true);
    try {
      await call('desktop.host.forget',{workspace});
      setSaved(0);
      setStatus({});
    } catch(e) {setStatus({error:e.message});}
    finally {setForgetting(false);}
  }

  function start(){
    if(host.current && !host.current.closed)return;
    setStatus({busy:true});
    const next=host.current=new Sharing((method,params)=>call(method,{workspace,...params}), change=>{
      if(host.current===next)setStatus(old=>({...old,...change}));
    });
    next.enable().catch(e=>next.disable(e.message));
  }
  const control=request?.mode==='control' && !viewOnly;
  const devices=enabled?count:saved;
  const deciding=stage==='waiting'||stage==='confirming';
  return <section className="share-computer">
    <SignalIcon aria-hidden="true"/>
    <div><h2>{enabled?'Sharing enabled':'Share this PC'}</h2>
      <p>{enabled?'Keep this tab open and Windows unlocked. Trusted devices can reconnect while sharing is on.':busy?'Confirm in Windows to make this PC available.':
        'Connect from Stations in Shuttle or View computers in Station. Allow a device once or save its access on this PC.'}</p>
      {error && <p role="alert">{error}</p>}
    </div>
    {enabled||busy?<button className="station-button" onClick={()=>host.current.disable()}>{busy?'Cancel':'Stop sharing'}</button>:
      <button className="station-button quiet" disabled={forgetting} onClick={start}>Enable sharing</button>}
    {request && <div className="share-decision" role="status">
      <h2>{stage==='waiting'?'Incoming request':stage==='confirming'?'Confirm on this PC':stage==='connected'?'Connected':'Connecting…'} · {control?'Keyboard and mouse control':'View only'}</h2>
      <p><bdi>{request.viewerName}</bdi> · {request.canTrust?'Signed-in device':'Browser'} · Primary display</p>
      {viewOnly && <p>Control stopped. Disconnect and request control again to use the keyboard and mouse.</p>}
      {stage==='waiting'&&<button className="station-button" onClick={()=>host.current.approve(false)}>Review request</button>}
      <button className="station-button quiet" onClick={()=>host.current.end()}>{deciding?'Decline':'Disconnect'}</button>
    </div>}
    {!busy && !!devices && <div className="share-decision">
      <p>{devices<0?'Could not read saved desktop permissions.':devices===1?'1 trusted device.':devices+' trusted devices.'} Revoking trust forgets all desktop permissions for this workspace on this PC and ends any active desktop session.</p>
      <button className="station-button quiet" disabled={forgetting} onClick={revoke}>Revoke trust</button>
    </div>}
  </section>;
}
