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
  constructor(rpc, update) {
    this.rpc=rpc; this.update=update; this.count=0;
  }
  invoke(method, params={}) {
    return this.rpc('desktop.host.'+method, {page:this.page,session:this.request?.id,...params});
  }
  async enable() {
    const result = await this.invoke('enable');
    if (!result.enabled) return this.disable('',false);
    this.page=result.page;
    if(this.closed) return this.invoke('disable');
    this.update({enabled:true, busy:false});
    await this.poll();
  }
  async poll() {
    if (this.closed) return;
    try {
      const {signal, trusted, count}=await this.invoke('status');
      if(this.closed) return;
      this.update({count});
      if (this.request && this.request.id!==signal?.id) this.clear();
      if (signal && !this.request && !signal.accepted) {
        this.request=signal;
        this.update({request:signal,stage:'waiting'});
        if(trusted) await this.approve(false);
      }
    } catch(e) { this.disable(e.message); }
    if(!this.closed) this.timer=setTimeout(()=>this.poll(),this.request?2500:4000);
  }
  async approve(remember) {
    const request=this.request;
    if(this.closed || !request || this.approving || this.pc) return;
    this.approving=true;
    this.update({stage:'connecting'});
    try {
      const {approved}=await this.invoke('approve',{remember});
      if(this.closed || this.request!==request) return;
      if(!approved) { this.clear(); return; }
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
      let answered=false, channel=null, ready=false, sequence=0, inFlight=0;
      const renew=async()=>{
        if(!active() || !answered || channel?.readyState!=='open' || this.renewing) return;
        this.renewing=true;
        try {
          await this.invoke('renew');
          ready=active();
          if(ready)this.lease=setTimeout(renew,1200);
        } catch {failed();}
        finally{this.renewing=false;}
      };
      pc.ondatachannel=event=>{
        const dc=event.channel;
        if(!active() || request.mode!=='control' || channel || dc.label!=='station-input-v1' || !dc.ordered) {
          dc.close(); return;
        }
        channel=dc;
        dc.onopen=renew;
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
        if(dc.readyState==='open')renew();
      };
      await pc.setRemoteDescription({type:'offer',sdp:request.sdp.trimEnd()+'\r\n'});
      if(!active())return;
      await draw();
      if(!active())return;
      const stream=this.stream=video.captureStream(8);
      pc.addTrack(stream.getVideoTracks()[0],stream);
      await pc.setLocalDescription(await pc.createAnswer());
      for(let i=0;active() && i<70 && pc.iceGatheringState!=='complete';i++) await new Promise(r=>setTimeout(r,100));
      if(!active())return;
      const sdp=pc.localDescription?.sdp;
      if(!sdp?.includes('a=candidate:'))throw Error('No available connection.');
      await this.invoke('answer',{sdp});
      answered=true;
      await renew();
      if(active())this.connectTimer=setTimeout(()=>{if(active() && pc.connectionState!=='connected')this.end();},30000);
    } catch(e) { if(this.request===request)this.disable(e.message); }
    finally { this.approving=false; }
  }
  clear() {
    const pc=this.pc;
    this.pc=this.request=null;
    clearTimeout(this.frame);clearTimeout(this.lease);clearTimeout(this.connectTimer);
    this.stream?.getTracks().forEach(track=>track.stop());
    this.stream=null; pc?.close();
    this.update({request:null,stage:''});
  }
  async end(revoke=false) {
    if(this.closed || (!revoke && !this.request))return;
    const response=this.invoke(revoke?'revoke':'stop');
    this.clear();
    if(revoke)this.update({count:0});
    try {await response;} catch(e){this.disable(e.message);}
  }
  disable(error='',notify=true) {
    if(this.closed)return;
    this.closed=true;clearTimeout(this.timer);
    if(notify && this.page)this.invoke('disable').catch(()=>{});
    this.clear();
    this.update({enabled:false, busy:false, count:0, error});
  }
}
