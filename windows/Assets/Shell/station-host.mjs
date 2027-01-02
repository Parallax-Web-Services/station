import { terminalPipe } from './terminal-forward.mjs';

// The peer can only supply a single validated input event. All session references,
// permissions and RPC names come from the local Station host and signaling service.
export function readInput(text, last) {
  if (typeof text !== 'string' || text.length > 256) throw Error('Invalid input packet.');
  const {type, sequence, u, v, key, button} = JSON.parse(text);
  if (!Number.isSafeInteger(sequence) || sequence <= last) throw Error('Out-of-order input.');
  if (['keyDown','keyUp'].includes(type) && Number.isInteger(key) && key > 0 && key < 256)
    return {type, key, sequence};
  if (['pointerDown','pointerUp','pointerMove'].includes(type) && [u,v].every(n => Number.isFinite(n) && n>=0 && n<=1)
      && (type === 'pointerMove' || ['left','right','middle'].includes(button)))
    return {type, u, v, sequence, ...(type === 'pointerMove' ? {} : {button})};
  throw Error('Invalid control event.');
}

export class Sharing {
  constructor(rpc, update, source = null) {
    this.source=source;
    this.rpc=rpc; this.update=update;
    this.page=crypto.randomUUID();
    this.revision=0;
  }
  invoke(method, params={}) {
    return this.rpc('desktop.host.'+method, {page:this.page,session:this.request?.id,...params});
  }
  async enable() {
    const result = await this.invoke('enable', this.source ? {terminalId:this.source.id} : {});
    if(this.closed)return;
    if (!result.enabled) return this.disable('',false);
    this.page=result.page;
    await this.poll();
    if(!this.closed)this.update({enabled:true, busy:false});
  }
  schedule() {
    clearTimeout(this.timer);
    if(!this.closed && !this.polling && !this.ending)
      this.timer=setTimeout(()=>this.poll(),this.request?2500:4000);
  }
  async poll() {
    if(this.closed || this.polling || this.ending)return;
    clearTimeout(this.timer);
    this.polling=true;
    const revision=this.revision;
    try {
      const {signal, trusted, count, stale}=await this.invoke('status');
      if(this.closed || stale || this.revision!==revision)return;
      if(Number.isInteger(count))this.update({count});
      if (this.request && this.request.id!==signal?.id) this.clear();
      if (signal && !this.request && !signal.accepted && signal.id!==this.ended) {
        if (this.source ? signal.mode !== 'terminal' || !signal.canTrust : !['view','control'].includes(signal.mode))
          throw Error('Unexpected access mode.');
        this.request=signal;
        this.update({request:signal,stage:'waiting'});
        // Approval, ICE gathering and setup can outlast a heartbeat interval.
        if(trusted)void this.approve(false);
      }
    } catch(e) { if(this.revision===revision)this.disable(e.message); }
    finally {this.polling=false;this.schedule();}
  }
  async approve(remember) {
    const request=this.request;
    if(this.closed || !request || this.approving || this.pc) return;
    this.approving=request;
    this.update({stage:'confirming'});
    try {
      const {approved}=await this.invoke('approve',{remember});
      if(this.closed || this.request!==request) return;
      if(!approved) { this.clear(); return; }
      this.update({stage:'connecting'});
      const config=await this.invoke('ice');
      if(this.closed || this.request!==request) return;
      const pc=this.pc=new RTCPeerConnection(config);
      const active=()=>!this.closed && pc===this.pc;
      const failed=()=>{if(active())this.disable('Connection interrupted. Sharing stopped.');};
      pc.onconnectionstatechange=()=>{
        if(!active())return;
        if(['disconnected','closed','failed'].includes(pc.connectionState)) this.end();
        else if(pc.connectionState==='connected') this.update({stage:'connected'});
      };
      let answered=false, channel=null, onReady, startVideo;
      if (this.source) {
        onReady=()=>{
          if(!active() || !answered || this.stopPipe || channel?.readyState!=='open')return;
          this.stopPipe=terminalPipe({source:this.source, channel, active, failed,
            invoke:(method,params)=>this.invoke(method,params)});
        };
        pc.ontrack=event=>{ event.track.stop(); failed(); };
        pc.ondatachannel=({channel:dc})=>{
          if(!active() || channel || dc.label!=='station-terminal-v1' || !dc.ordered ||
              dc.maxRetransmits!=null || dc.maxPacketLifeTime!=null) {
            dc.close(); failed(); return;
          }
          channel=dc;
          dc.onopen=onReady;
          dc.onclose=()=>{if(active())this.end();};
          dc.onerror=failed;
          onReady();
        };
      } else {
        const video=document.createElement('canvas'), ctx=video.getContext('2d',{alpha:false});
        const draw=async()=>{
          if(!active())return;
          const {jpeg,width,height}=await this.invoke('frame');
          if(!active())return;
          const image=new Image();
          image.src='data:image/jpeg;base64,'+jpeg;
          await image.decode();
          if(!active())return;
          if(video.width!==width || video.height!==height){video.width=width;video.height=height;}
          ctx.drawImage(image,0,0);
          this.frame=setTimeout(()=>draw().catch(failed),130);
        };
        let ready=false, renewing=false, sequence=0, inFlight=0;
        onReady=async()=>{
          if(!active() || !answered || channel?.readyState!=='open' || renewing) return;
          renewing=true;
          try {
            await this.invoke('renew');
            ready=active();
            if(ready)this.lease=setTimeout(onReady,1200);
          } catch {failed();}
          finally{renewing=false;}
        };
        pc.ondatachannel=event=>{
          const dc=event.channel;
          if(!active() || request.mode!=='control' || channel || dc.label!=='station-input-v1' || !dc.ordered) {
            dc.close(); return;
          }
          channel=dc;
          dc.onopen=onReady;
          dc.onclose=()=>{if(active())this.end();};
          dc.onmessage=({data})=>{
            if(!active() || !ready)return;
            try {
              if(inFlight>=16) throw Error();
              const input=readInput(data,sequence);
              sequence=input.sequence;
              inFlight++;
              this.invoke('input',{input}).catch(failed).finally(()=>inFlight--);
            } catch {failed();}
          };
          if(dc.readyState==='open')onReady();
        };
        startVideo=async()=>{
          await draw();
          if(!active())return;
          const stream=this.stream=video.captureStream(8);
          pc.addTrack(stream.getVideoTracks()[0],stream);
        };
      }
      await pc.setRemoteDescription({type:'offer',sdp:request.sdp.trimEnd()+'\r\n'});
      if(!active())return;
      if(startVideo) await startVideo();
      if(!active())return;
      await pc.setLocalDescription(await pc.createAnswer());
      for(let i=0;active() && i<70 && pc.iceGatheringState!=='complete';i++) await new Promise(r=>setTimeout(r,100));
      if(!active())return;
      const sdp=pc.localDescription?.sdp;
      if(!sdp?.includes('a=candidate:'))throw Error('No available connection.');
      const result=await this.invoke('answer',{sdp});
      if(!active())return;
      if(result.ended){this.clear();return;}
      if(!result.accepted)throw Error('Sharing cancelled.');
      if(Number.isInteger(result.count))this.update({count:result.count});
      answered=true;
      await onReady();
      if(active())this.connectTimer=setTimeout(()=>{if(active() && pc.connectionState!=='connected')this.end();},30000);
    } catch(e) { if(this.request===request)this.disable(e.message); }
    finally { if(this.approving===request)this.approving=null; }
  }
  clear() {
    this.revision++;
    if(this.request)this.ended=this.request.id;
    const pc=this.pc;
    this.pc=this.request=this.approving=null;
    clearTimeout(this.frame);clearTimeout(this.lease);clearTimeout(this.connectTimer);
    this.stopPipe?.(); this.stopPipe=null;
    this.stream?.getTracks().forEach(track=>track.stop());
    this.stream=null; pc?.close();
    this.update({request:null,stage:''});
  }
  async end(revoke=false) {
    if(this.closed || (!revoke && !this.request))return;
    this.ending=true;
    clearTimeout(this.timer);
    const response=this.invoke(revoke?'revoke':'stop');
    this.clear();
    const revision=this.revision;
    if(revoke)this.update({count:0});
    try {await response;}
    catch(e){if(this.revision===revision)this.disable(e.message);}
    finally {if(this.revision===revision){this.ending=false;this.schedule();}}
  }
  disable(error='',notify=true) {
    if(this.closed)return;
    this.closed=true;clearTimeout(this.timer);
    if(notify && this.page)this.invoke('disable').catch(()=>{});
    this.clear();
    this.update({enabled:false, busy:false, count:0, error});
  }
}
