import React, {useEffect, useRef, useState} from 'react';
import { SignalIcon } from '@heroicons/react/20/solid';
import { call, subscribe } from './bridge';
import { Sharing } from './station-host.mjs';

export default function ShareComputer({workspace}) {
  const host=useRef(null);
  const [{busy,enabled,request,stage,count,error},setStatus]=useState({});
  useEffect(()=>{
    setStatus({});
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

  function start(){
    if(host.current && !host.current.closed)return;
    setStatus({busy:true});
    const next=host.current=new Sharing((method,params)=>call(method,{workspace,...params}), change=>{
      if(host.current===next)setStatus(old=>({...old,...change}));
    });
    next.enable().catch(e=>next.disable(e.message));
  }
  const control=request?.mode==='control';
  const deciding=stage==='waiting'||stage==='confirming';
  return <section className="share-computer">
    <SignalIcon aria-hidden="true"/>
    <div><h2>{enabled?'Sharing enabled':'Share this PC'}</h2>
      <p>{enabled?'Keep this tab open. Locking Windows or stopping sharing clears trusted devices.':busy?'Confirm in Windows to make this PC available.':
        'Open Stations in Shuttle or View computers in another Station window. You approve each device on this PC.'}</p>
      {error && <p role="alert">{error}</p>}
    </div>
    {enabled||busy?<button className="station-button" onClick={()=>host.current.disable()}>{busy?'Cancel':'Stop sharing'}</button>:
      <button className="station-button quiet" onClick={start}>Enable sharing</button>}
    {request && <div className="share-decision" role="status">
      <h2>{stage==='waiting'?'Incoming request':stage==='confirming'?'Confirm on this PC':stage==='connected'?'Connected':'Connecting…'} · {control?'Keyboard and mouse control':'View only'}</h2>
      <p><bdi>{request.viewerName}</bdi> · {request.canTrust?'Signed-in device':'Browser'} · Primary display</p>
      {stage==='waiting'&&<>
        <button className="station-button" onClick={()=>host.current.approve(false)}>Allow once</button>
        {request.canTrust && <button className="station-button quiet" onClick={()=>host.current.approve(true)}>Trust for {control?'control':'viewing'} until sharing stops</button>}
      </>}
      <button className="station-button quiet" onClick={()=>host.current.end()}>{deciding?'Decline':'Disconnect'}</button>
    </div>}
    {!!count && <div className="share-decision"><p>{count} trusted · Revoking trust also ends the current session.</p>
      <button className="station-button quiet" onClick={()=>host.current.end(true)}>Revoke trust</button>
    </div>}
  </section>;
}
