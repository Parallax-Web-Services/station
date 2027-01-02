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
      const {signal, trusted, review, count, stale}=await this.invoke('status');
      if(this.closed || stale || this.revision!==revision)return;
      if(Number.isInteger(count))this.update({count});
      if (this.request && this.request.id!==signal?.id) this.clear();
      if (signal && !this.request && !signal.accepted && signal.id!==this.ended) {
        if (this.source ? signal.mode !== 'terminal' || !signal.canTrust : !['view','control'].includes(signal.mode))
          throw Error('Unexpected access mode.');
        this.request=signal;
        this.update({request:signal,stage:'waiting'});
        // Approval, ICE gathering and setup can outlast a heartbeat interval.
        // The desktop host can request its native consent dialog immediately.
        // It still waits for the local decision before sending any frames.
        if(trusted || (!this.source && review===true))void this.approve(false,trusted);
      }
    } catch(e) { if(this.revision===revision)this.disable(e.message); }
    finally {this.polling=false;this.schedule();}
  }
  async approve(remember, trusted=false) {
    const request=this.request;
    if(this.closed || !request || this.approving || this.pc) return;
    this.approving=request;
    this.update({stage:trusted?'connecting':'confirming'});
    try {
      const {approved}=await this.invoke('approve',{remember});
      if(this.closed || this.request!==request) return;
      if(!approved) { this.clear(); return; }
      this.update({stage:'connecting'});
      const config=await this.invoke('ice');
      if(this.closed || this.request!==request) return;
      const pc=this.pc=new RTCPeerConnection(config);
      const active=()=>!this.closed && pc===this.pc;
      const failed=()=>{
        if(!active())return;
        if(this.source)this.disable('Connection interrupted. Sharing stopped.');
        else void this.end();
      };
      let answered=false, channel=null, onReady, startVideo, downgrade, resume;
      pc.onconnectionstatechange=()=>{
        if(!active())return;
        if(['closed','failed'].includes(pc.connectionState)) return this.end();
        if(pc.connectionState==='disconnected') {
          if(this.source)return this.end();
          // A network handoff can recover the video. Never keep input held or
          // resume control automatically across an interruption.
          downgrade?.();
          this.disconnectTimer??=setTimeout(()=>{if(active())this.end();},8000);
        } else if(pc.connectionState==='connected') {
          clearTimeout(this.connectTimer);this.connectTimer=null;
          if(this.disconnectTimer)resume?.();
          clearTimeout(this.disconnectTimer);this.disconnectTimer=null;
          this.update({stage:'connected'});
        }
      };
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
        let ready=false, renewing=false, viewOnly=false, sequence=0, inFlight=0;
        const notify=type=>{
          if(channel?.protocol!=='station-ready-v1' || channel.readyState!=='open')return;
          channel.send(JSON.stringify({type}));
        };
        resume=()=>{
          if(active() && viewOnly) {
            try {notify('viewOnly');} catch {channel?.close();}
          }
        };
        downgrade=(released=false)=>{
          if(!active() || request.mode!=='control' || viewOnly)return;
          viewOnly=true;
          ready=false;
          clearTimeout(this.lease);
          // A rejected native event has already released every held key and
          // button. Channel and parser failures must revoke the lease too.
          if(answered && !released)this.invoke('releaseInput').catch(failed);
          this.update({viewOnly:true});
          resume();
        };
        onReady=async()=>{
          if(!active() || !answered || channel?.readyState!=='open' || renewing) return;
          if(viewOnly)return resume();
          renewing=true;
          try {
            const result=await this.invoke('renew');
            if(!active() || viewOnly)return;
            if(!result.acquired)return downgrade(result.viewOnly===true);
            if(!ready)notify('ready');
            ready=true;
            this.lease=setTimeout(onReady,1200);
          } catch {downgrade();}
          finally{renewing=false;}
        };
        pc.ondatachannel=event=>{
          const dc=event.channel;
          if(!active() || request.mode!=='control' || channel || dc.label!=='station-input-v1' || !dc.ordered ||
              dc.maxRetransmits!=null || dc.maxPacketLifeTime!=null || (dc.protocol && dc.protocol!=='station-ready-v1')) {
            dc.close(); return;
          }
          channel=dc;
          dc.onopen=onReady;
          dc.onclose=dc.onerror=()=>downgrade();
          dc.onmessage=({data})=>{
            if(!active() || !ready)return;
            try {
              if(inFlight>=16) throw Error();
              const input=readInput(data,sequence);
              sequence=input.sequence;
              inFlight++;
              this.invoke('input',{input}).then(result=>{
                if(!result.accepted || result.sequence!==input.sequence)downgrade(result.viewOnly===true);
              }).catch(()=>downgrade()).finally(()=>inFlight--);
            } catch {downgrade();}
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
      if(active() && pc.connectionState!=='connected')
        this.connectTimer=setTimeout(()=>{if(active() && pc.connectionState!=='connected')this.end();},30000);
    } catch(e) {
      if(this.request===request) {
        if(this.source || !this.pc)this.disable(e.message);
        else await this.end();
      }
    }
    finally { if(this.approving===request)this.approving=null; }
  }
  clear() {
    this.revision++;
    if(this.request)this.ended=this.request.id;
    const pc=this.pc;
    this.pc=this.request=this.approving=null;
    clearTimeout(this.frame);clearTimeout(this.lease);clearTimeout(this.connectTimer);
    this.connectTimer=null;
    clearTimeout(this.disconnectTimer);this.disconnectTimer=null;
    this.stopPipe?.(); this.stopPipe=null;
    this.stream?.getTracks().forEach(track=>track.stop());
    this.stream=null; pc?.close();
    this.update({request:null,stage:'',viewOnly:false});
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
