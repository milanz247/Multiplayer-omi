import {visibleInterval} from './visible'
import { useEffect, useLayoutEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { z } from 'zod'
import type { Packet } from './protocol'
import { onVoice, sendVoice } from './state'
import { say } from './garden'
import { Dialog, Icon } from './ui'

const voicePeer = z.object({ player_id:z.uuid(), session:z.uuid(), joined:z.boolean() })
const description = z.object({ type:z.enum(['offer','answer']), sdp:z.string().min(1).max(6500) })
const signalPacket = z.object({ player_id:z.uuid(), session:z.uuid(), target_session:z.uuid(), description })
const configPacket = z.object({ session:z.uuid(), ice_servers:z.array(z.object({
  urls:z.array(z.string()).max(8), username:z.string().optional(), credential:z.string().optional(),
})).max(2) })
type Status = 'off' | 'permission' | 'joining' | 'active' | 'reconnecting' | 'error'
type VoiceSnapshot = { status: Status; muted:boolean; deaf:boolean; peers:number; connected:number; speaking:string[]; error:string; playback:boolean; weak?:boolean; push?:boolean; volume?:number }
// One upstream per remote seat in a mesh. Leave congestion control to WebRTC
// below this ceiling and avoid changing codecs or rewriting SDP.
export function voiceCeiling(peers:number, constrained:boolean){
  return constrained ? 18000 : peers>=6 ? 22000 : peers>=3 ? 28000 : 36000
}
type Remote = { recovery?:ReturnType<typeof setTimeout>; watchdog?:ReturnType<typeof setTimeout>; restarting?:boolean; tuning?:boolean; session:string; pc:RTCPeerConnection; audio?:HTMLAudioElement; analyser?:AnalyserNode; source?:MediaStreamAudioSourceNode; connected:boolean; weak?:boolean }
const initial:VoiceSnapshot={status:'off',muted:false,deaf:false,peers:0,connected:0,speaking:[],error:'',playback:false}

// Wait for ICE gathering, so each offer or answer has its candidates. No ICE
// candidate burst competes with gameplay traffic on the shared WebSocket.
export async function gather(pc:RTCPeerConnection, timeout=8000) {
  if(pc.iceGatheringState==='complete')return
  await new Promise<void>(resolve=>{
    const done=()=>{clearTimeout(timer);pc.removeEventListener('icegatheringstatechange',changed);resolve()}
    const changed=()=>{if(pc.iceGatheringState==='complete'||pc.signalingState==='closed')done()}
    const timer=setTimeout(done,timeout)
    pc.addEventListener('icegatheringstatechange',changed)
    changed()
  })
}

export class VoiceMesh {
  private snapshot=initial
  private listeners=new Set<()=>void>()
  private remotes=new Map<string,Remote>()
  private overrides=new Map<string,boolean>()
  quiet(id:string){if(this.overrides.has(id))return this.overrides.get(id)!;try{return localStorage.getItem("omi.quiet."+this.player+"."+id)==="1"}catch{return false}}
  private stream?:MediaStream
  private local?:AnalyserNode
  private context?:AudioContext
  private ice?:RTCIceServer[]
  private session=''
  private online=false
  private epoch=0
  private retry?:ReturnType<typeof setTimeout>
  private joinTimeout?:ReturnType<typeof setTimeout>
  private stopMeter?:()=>void
  private tuneTimer?:ReturnType<typeof setInterval>
  private samples=new Uint8Array(256)
  private lastRetry=0
  private unsub?:()=>void
  constructor(private room:string,private player:string,private allowed:()=>Set<string>){}
  subscribe=(fn:()=>void)=>{this.listeners.add(fn);return()=>{this.listeners.delete(fn)}}
  get=()=>this.snapshot
  private patch(patch:Partial<VoiceSnapshot>){this.snapshot={...this.snapshot,...patch};this.listeners.forEach(fn=>fn())}
  listen=()=>{this.unsub=onVoice(this.room,this.receive)}
  setOnline=(online:boolean)=>{
    if(this.online===online)return
    this.online=online
    if(!online&&this.snapshot.push)this.hold(false)
    if(!this.stream)return
    this.stream.getAudioTracks().forEach(t=>{t.enabled=online&&!this.snapshot.muted})
    if(!online){this.clearPeers();this.patch({status:'reconnecting',speaking:[]});clearTimeout(this.joinTimeout)}
    else this.join()
  }
  start=async()=>{
    if(this.stream || this.snapshot.status==='permission')return
    if(!this.online){this.patch({status:'error',error:say('Connect to the room first.','මුලින් කාමරයට සම්බන්ධ වන්න.')});return}
    if(!navigator.mediaDevices?.getUserMedia || !window.RTCPeerConnection){this.patch({status:'error',error:say('Voice chat is unavailable on this browser.','මෙම බ්‍රවුසරයෙන් කතා කළ නොහැක.')});return}
    const epoch=++this.epoch
    this.patch({status:'permission',error:''})
    try{
      const Audio=window.AudioContext || (window as typeof window & {webkitAudioContext?:typeof AudioContext}).webkitAudioContext
      if(Audio){this.context=new Audio();void this.context.resume().catch(()=>undefined)}
      const stream=await navigator.mediaDevices.getUserMedia({audio:{channelCount:{ideal:1},echoCancellation:true,noiseSuppression:true,autoGainControl:true},video:false})
      if(epoch!==this.epoch){stream.getTracks().forEach(t=>t.stop());return}
      this.stream=stream
      this.local=this.makeMeter(stream)?.analyser
      stream.getAudioTracks().forEach(track=>{track.enabled=this.online;track.addEventListener('ended',()=>{if(this.stream===stream){this.stop();this.patch({status:'error',error:say('Microphone disconnected. Join voice again.','මයික්‍රොෆෝනය විසන්ධි විය. නැවත සම්බන්ධ වන්න.')})}})})
      if(typeof document!=='undefined')document.addEventListener('visibilitychange',this.onVisibility)
      if(this.context)this.stopMeter=visibleInterval(()=>this.measure(),180)
      this.tuneTimer=setInterval(()=>this.adjustSenders(),12000)
      if(this.online)this.join()
      else this.patch({status:'reconnecting'})
    }catch{if(epoch===this.epoch){this.stop();this.patch({status:'error',error:say('Microphone permission is needed for voice chat.','කතා කිරීමට මයික්‍රොෆෝන අවසරය අවශ්‍යයි.')})}}
  }
  private join(){
    this.clearPeers();clearTimeout(this.retry);this.retry=undefined;clearTimeout(this.joinTimeout)
    this.ice=undefined
    this.session=crypto.randomUUID()
    this.patch({status:'joining',error:'',playback:false})
    if(!sendVoice('voice.join',this.room,{session:this.session})){
      this.patch({status:'reconnecting'});this.scheduleRetry();return
    }
    this.joinTimeout=setTimeout(()=>{if(this.snapshot.status==='joining'){this.patch({status:'reconnecting',error:say('Voice connection delayed. Retrying…','හඬ සම්බන්ධය ප්‍රමාදයි. නැවත උත්සාහ කරමින්…')});this.scheduleRetry()}},10000)
  }
  private scheduleRetry(){
    if(!this.online||!this.stream||this.retry)return
    const delay=Math.max(4500,12000-(Date.now()-this.lastRetry))
    this.retry=setTimeout(()=>{this.retry=undefined;if(this.online&&this.stream){this.lastRetry=Date.now();this.join()}},delay)
  }
  private onVisibility=()=>{
    if(document.hidden&&this.snapshot.push)this.hold(false)
    if(!document.hidden&&this.stream&&this.online){
      void this.context?.resume().catch(()=>undefined)
      this.remotes.forEach(r=>{if(r.audio?.paused)void r.audio.play().catch(()=>this.patch({playback:true}))})
    }
  }
  stop=()=>{
    if(typeof document!=='undefined')document.removeEventListener('visibilitychange',this.onVisibility)
    ++this.epoch
    clearTimeout(this.retry);this.retry=undefined;clearTimeout(this.joinTimeout);this.stopMeter?.();this.stopMeter=undefined;clearInterval(this.tuneTimer)
    if(this.session)sendVoice('voice.leave',this.room,{session:this.session})
    this.session=''
    this.clearPeers()
    this.stream?.getTracks().forEach(track=>track.stop());this.stream=undefined
    void this.context?.close().catch(()=>undefined);this.context=undefined;this.local=undefined
    this.ice=undefined
    this.patch(initial)
  }
  dispose=()=>{this.stop();this.unsub?.();this.unsub=undefined}
  toggleMute=()=>{
    const muted=!this.snapshot.muted
    this.stream?.getAudioTracks().forEach(t=>{t.enabled=!muted&&this.online})
    this.patch({muted})
  }
  mutePeer(id:string,value:boolean){
    this.overrides.set(id,value)
    try{localStorage.setItem("omi.quiet."+this.player+"."+id,value?"1":"0")}catch{/* Session only */}
    const audio=this.remotes.get(id)?.audio
    if(audio)audio.muted=value||this.snapshot.deaf
    this.patch({})
  }
  participants(){return [...this.remotes.keys()]}
  volume(value:number){
    this.remotes.forEach(r=>{if(r.audio)r.audio.volume=value})
    this.patch({volume:value})
  }
  pushMode(push:boolean){
    this.patch({push})
    this.hold(false)
  }
  hold(down:boolean){
    const muted=!(this.snapshot.push&&down&&this.online)
    this.stream?.getAudioTracks().forEach(t=>{t.enabled=!muted})
    this.patch({muted})
  }
  toggleSpeaker=()=>{
    const deaf=!this.snapshot.deaf
    this.remotes.forEach((r,id)=>{if(r.audio)r.audio.muted=deaf||this.quiet(id)})
    this.patch({deaf})
  }
  enablePlayback=()=>{
    void this.context?.resume().catch(()=>undefined)
    this.patch({playback:false})
    this.remotes.forEach(r=>{if(r.audio)void r.audio.play().catch(()=>this.patch({playback:true}))})
  }
  private clearPeers(){for(const id of [...this.remotes.keys()])this.remove(id);this.patch({peers:0,connected:0,speaking:[]})}
  private remove(id:string){
    const r=this.remotes.get(id);if(!r)return
    clearTimeout(r.recovery);clearTimeout(r.watchdog)
    this.remotes.delete(id)
    if(this.snapshot.speaking.includes(id))this.patch({speaking:this.snapshot.speaking.filter(p=>p!==id)})
    r.pc.ontrack=null;r.pc.onconnectionstatechange=null;r.pc.close()
    r.audio?.pause();if(r.audio){r.audio.srcObject=null;r.audio.remove()}
    r.source?.disconnect()
    this.updateCounts()
  }
  setMembers=(key:string)=>{
    const roster=new Set(key.split(',').filter(Boolean))
    this.allowed=()=>roster
    this.prune()
  }
  prune=()=>{const allowed=this.allowed();for(const id of this.remotes.keys())if(!allowed.has(id))this.remove(id)}
  private updateCounts(){this.patch({weak:[...this.remotes.values()].some(r=>r.connected&&r.weak),peers:this.remotes.size,connected:[...this.remotes.values()].filter(r=>r.connected).length})}
  private adjustSenders(){
    const connection=(navigator as Navigator & {connection?:{saveData?:boolean;effectiveType?:string}}).connection
    const limited=!!connection?.saveData||connection?.effectiveType?.endsWith('2g')===true
    for(const r of this.remotes.values())if(r.connected&&!r.tuning)void this.tune(r,limited)
  }
  private async tune(r:Remote, limited:boolean){
    r.tuning=true
    try{
      const sender=r.pc.getSenders().find(s=>s.track?.kind==='audio')
      if(!sender)return
      const stats=await r.pc.getStats()
      let weak=false
      stats.forEach(report=>{
        if(report.type==='remote-inbound-rtp' && (report.fractionLost>=.05||report.roundTripTime>.35||report.jitter>.06))weak=true
      })
      if(!r.connected||r.pc.connectionState!=='connected')return
      if(r.weak!==weak){r.weak=weak;this.updateCounts()}
      limited=limited||weak
      const params=sender.getParameters(),encoding=params.encodings?.[0]
      const maxBitrate=voiceCeiling(this.remotes.size,limited)
      if(!encoding||encoding.maxBitrate===maxBitrate)return
      encoding.maxBitrate=maxBitrate
      await sender.setParameters(params)
    }catch{/* Older browsers can keep the negotiated defaults. */}
    finally{r.tuning=false}
  }
  private makeMeter(stream:MediaStream){
    try{if(!this.context)return;const source=this.context.createMediaStreamSource(stream);const analyser=this.context.createAnalyser();analyser.fftSize=256;source.connect(analyser);return{source,analyser}}catch{return}
  }
  private speaking(analyser?:AnalyserNode){
    if(!analyser||this.context?.state!=='running')return false
    const samples=this.samples;analyser.getByteTimeDomainData(samples)
    return Math.sqrt(samples.reduce((sum,n)=>sum+((n-128)/128)**2,0)/samples.length)>.045
  }
  private measure(){
    const speaking:string[]=[]
    if(!this.snapshot.muted&&this.online&&this.speaking(this.local))speaking.push(this.player)
    if(!this.snapshot.deaf)for(const [id,r] of this.remotes)if(r.connected&&this.speaking(r.analyser))speaking.push(id)
    if(speaking.join(',')!==this.snapshot.speaking.join(','))this.patch({speaking})
  }
  private receive=(packet:Packet)=>{
    if(packet.room_id!==this.room||!this.stream||!this.online||!this.session)return
    if(packet.type==='voice.error'){this.patch({error:say('Voice signaling was interrupted. Retrying…','හඬ සම්බන්ධය බිඳී ඇත. නැවත උත්සාහ කරමින්…')});this.scheduleRetry();return}
    if(packet.type==='voice.config'){
      const result=configPacket.safeParse(packet.payload)
      if(result.success&&result.data.session===this.session){clearTimeout(this.joinTimeout);this.ice=result.data.ice_servers;this.patch({status:'active',error:''})}return
    }
    if(packet.type==='voice.peer'){
      const result=voicePeer.safeParse(packet.payload)
      if(!result.success||!this.ice)return
      const {player_id:id,session,joined}=result.data
      if(id===this.player||!this.allowed().has(id))return
      if(!joined){if(this.remotes.get(id)?.session===session)this.remove(id);return}
      if(this.remotes.get(id)?.session===session)return
      this.remove(id)
      const peer=this.createPeer(id,session)
      if(peer&&this.player<id)void this.offer(id,peer)
      return
    }
    if(packet.type==='voice.signal'){
      const result=signalPacket.safeParse(packet.payload)
      if(!result.success||result.data.target_session!==this.session||!this.allowed().has(result.data.player_id))return
      const r=this.remotes.get(result.data.player_id)
      if(!r||r.session!==result.data.session)return
      void this.accept(result.data.player_id,r,result.data.description)
    }
  }
  private createPeer(id:string,session:string){
    if(!this.stream||!this.ice||this.remotes.size>=9||id===this.player||!this.allowed().has(id))return
    try{
      const pc=new RTCPeerConnection({iceServers:this.ice})
      const r:Remote={pc,session,connected:false}
      this.remotes.set(id,r)
      this.stream.getAudioTracks().forEach(t=>pc.addTrack(t,this.stream!))
      pc.ontrack=event=>{
        if(event.track.kind!=='audio'||this.remotes.get(id)!==r)return
        const stream=event.streams[0]??new MediaStream([event.track])
        r.audio?.remove();r.source?.disconnect()
        const audio=document.createElement('audio');audio.autoplay=true;audio.setAttribute('playsinline','');audio.muted=this.snapshot.deaf||this.quiet(id);audio.srcObject=stream
        audio.volume=this.snapshot.volume??1;audio.hidden=true;document.body.append(audio);r.audio=audio
        const meter=this.makeMeter(stream);r.source=meter?.source;r.analyser=meter?.analyser
        void audio.play().catch(()=>this.patch({playback:true}))
      }
      pc.onconnectionstatechange=()=>{
        if(this.remotes.get(id)!==r)return
        r.connected=pc.connectionState==='connected';this.updateCounts()
        if(r.connected){
          clearTimeout(r.recovery);clearTimeout(r.watchdog);r.restarting=false
          void this.tune(r,false)
          return
        }
        if(pc.connectionState==='failed'||pc.connectionState==='disconnected'){
          clearTimeout(r.recovery)
          r.recovery=setTimeout(()=>this.recoverPeer(id,r),pc.connectionState==='failed'?100:3000)
        }
      }
      this.updateCounts()
      r.watchdog=setTimeout(()=>this.recoverPeer(id,r),20000)
      return r
    }catch{this.scheduleRetry();return}
  }
  private sendDescription(id:string,r:Remote){
    const d=r.pc.localDescription
    if(this.remotes.get(id)!==r||!this.session||!d)return
    if(!sendVoice('voice.signal',this.room,{session:this.session,target:id,target_session:r.session,description:{type:d.type,sdp:d.sdp}}))this.scheduleRetry()
  }
  private recoverPeer(id:string,r:Remote){
    if(this.remotes.get(id)!==r||r.connected||!this.online||r.restarting)return
    r.restarting=true
    clearTimeout(r.watchdog)
    // Only the original offerer restarts ICE. Keep healthy peer audio running.
    if(this.player<id&&r.pc.signalingState==='stable')void this.offer(id,r,true)
    r.watchdog=setTimeout(()=>{
      if(this.remotes.get(id)===r&&!r.connected)this.scheduleRetry()
    },this.player<id?18000:21000)
  }
  private async offer(id:string,r:Remote,restart=false){
    try{await r.pc.setLocalDescription(await r.pc.createOffer(restart ? {iceRestart:true} : undefined));await gather(r.pc);this.sendDescription(id,r)}catch{if(this.remotes.get(id)===r)this.scheduleRetry()}
  }
  private async accept(id:string,r:Remote,d:RTCSessionDescriptionInit){
    try{
      if(d.type==='offer'&&this.player>id&&r.pc.signalingState==='stable'){
        await r.pc.setRemoteDescription(d);await r.pc.setLocalDescription(await r.pc.createAnswer());await gather(r.pc);this.sendDescription(id,r)
      }else if(d.type==='answer'&&this.player<id&&r.pc.signalingState==='have-local-offer'){await r.pc.setRemoteDescription(d)}
    }catch{if(this.remotes.get(id)===r)this.scheduleRetry()}
  }
}

export function useVoice(room:string,player:string,online:boolean,members:string[]){
  const key=[...members].sort().join(',')
  const mesh=useMemo(()=>new VoiceMesh(room,player,()=>new Set()),[room,player])
  const snapshot=useSyncExternalStore(mesh.subscribe,mesh.get,mesh.get)
  useLayoutEffect(()=>mesh.setMembers(key),[mesh,key])
  useEffect(()=>{mesh.listen();return mesh.dispose},[mesh])
  useEffect(()=>{mesh.setOnline(online)},[mesh,online])
  return{mesh,snapshot}
}
export function VoiceControls({voice,capacity=4,names={}}:{names?:Record<string,string>;voice:ReturnType<typeof useVoice>;capacity?:number}){
  const [options,show]=useState(false)
  const {mesh,snapshot:s}=voice
  const active=!['off','error','permission'].includes(s.status)
  const busy=s.status==='permission'
  const status=s.status==='joining'?say('Joining voice…','හඬ සම්බන්ධ වෙමින්…'):s.status==='reconnecting'?say('Voice reconnecting…','හඬ නැවත සම්බන්ධ වෙමින්…'):s.status==='active'?say(`Voice · ${s.connected+1}/${capacity}`,`හඬ · ${s.connected+1}/${capacity}`):''
  return <div className="voice-controls">
    {s.error?<small className="voice-error" role="status">{s.error}</small>:status&&<button type="button" className="voice-status" aria-label={say('Voice settings','හඬ සැකසුම්')} style={{background:'transparent',border:0,padding:'4px 8px',textDecoration:'underline'}} onClick={()=>show(true)}>{status}</button>}
    {options&&active&&<Dialog title={say('Voice settings','හඬ සැකසුම්')} close={()=>show(false)}>
      <label>{say('Volume','ශබ්දය')} <input type="range" min="0" max="1" step="0.05" value={s.volume??1} onChange={e=>mesh.volume(e.currentTarget.valueAsNumber)}/></label>
      <label><input type="checkbox" checked={!!s.push} onChange={e=>mesh.pushMode(e.target.checked)}/> {say('Hold to talk','කතා කිරීමට ඔබාගෙන සිටින්න')}</label>
      {mesh.participants().map(id=><label key={id} style={{display:'block',paddingBlock:8}}><input type="checkbox" checked={mesh.quiet(id)} onChange={e=>mesh.mutePeer(id,e.target.checked)}/> {say('Mute','නිහඬ කරන්න')} · {names[id]??say('Player','ක්‍රීඩකයා')}</label>)}
    </Dialog>}
    {active&&s.weak&&<small role="status">{say('Weak audio link','හඬ සම්බන්ධතාව දුර්වලයි')}</small>}
    <div className="voice-buttons">
      {!active?<button className="voice-join" type="button" disabled={busy} onClick={()=>void mesh.start()}><Icon name="mic"/>{busy?say('Allow mic…','අවසර දෙන්න…'):say('Voice','හඬ')}</button>:<>
        {s.push?<button type="button" className={s.muted?'voice-tool voice-muted':'voice-tool voice-on'} style={{touchAction:'none',userSelect:'none'}}
          aria-label={say('Hold to talk','කතා කිරීමට ඔබාගෙන සිටින්න')} aria-pressed={!s.muted}
          onPointerDown={e=>{if(e.isPrimary&&e.button===0){e.currentTarget.setPointerCapture(e.pointerId);mesh.hold(true)}}}
          onPointerUp={()=>mesh.hold(false)} onLostPointerCapture={()=>mesh.hold(false)} onPointerCancel={()=>mesh.hold(false)}
          onBlur={()=>mesh.hold(false)} onContextMenu={e=>e.preventDefault()}
          onKeyDown={e=>{if(!e.repeat&&(e.key===' '||e.key==='Enter'))mesh.hold(true)}}
          onKeyUp={()=>mesh.hold(false)}><Icon name={s.muted?'mic-off':'mic'}/></button>:
        <button className={`voice-tool ${s.muted?'voice-muted':'voice-on'}`} type="button" aria-label={s.muted?say('Unmute microphone','මයික් සක්‍රිය කරන්න'):say('Mute microphone','මයික් නිහඬ කරන්න')} aria-pressed={!s.muted} onClick={mesh.toggleMute}><Icon name={s.muted?'mic-off':'mic'}/></button>}
        <button className="voice-tool" type="button" aria-label={s.deaf?say('Enable voice audio','හඬ සක්‍රිය කරන්න'):say('Mute voice audio','හඬ නිහඬ කරන්න')} aria-pressed={!s.deaf} onClick={mesh.toggleSpeaker}><Icon name={s.deaf?'mute':'sound'}/></button>
        <button className="voice-tool voice-leave" type="button" aria-label={say('Leave voice chat','හඬ සම්බන්ධයෙන් ඉවත් වන්න')} onClick={mesh.stop}><Icon name="phone-off"/></button>
      </>}
      {s.playback&&active&&<button className="voice-join" type="button" onClick={mesh.enablePlayback}>{say('Enable audio','හඬ සක්‍රිය කරන්න')}</button>}
    </div>
  </div>
}
