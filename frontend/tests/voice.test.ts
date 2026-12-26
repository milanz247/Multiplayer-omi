import { afterEach, describe, expect, it, vi } from 'vitest'
import { VoiceMesh, voiceCeiling } from '../src/voice'
import { sendVoice } from '../src/state'

vi.mock('../src/state', () => ({ onVoice: vi.fn(() => () => undefined), sendVoice: vi.fn(() => true) }))
const room = '10000000-0000-4000-8000-000000000000'
const player = '40000000-0000-4000-8000-000000000000'
afterEach(() => { vi.unstubAllGlobals(); vi.clearAllMocks() })
function mockMic() {
  const track = { enabled: true, stop: vi.fn(), addEventListener: vi.fn() }
  const stream = { getTracks: () => [track], getAudioTracks: () => [track] }
  const getUserMedia = vi.fn(async () => stream)
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia } })
  vi.stubGlobal('window', { RTCPeerConnection: class {} })
  return { track, getUserMedia }
}
describe('voice opt-in and lifecycle', () => {
  it('does not request microphone until opted in, then supports mute, disconnect, reconnect and leave', async () => {
    const { track, getUserMedia } = mockMic()
    const mesh = new VoiceMesh(room, player, () => new Set([player]))
    try {
      mesh.setOnline(true)
      expect(getUserMedia).not.toHaveBeenCalled()
      await mesh.start()
      expect(mesh.get().status).toBe('joining')
      expect(sendVoice).toHaveBeenCalledWith('voice.join', room, { session: expect.any(String) })
      mesh.toggleMute()
      expect(track.enabled).toBe(false)
      mesh.toggleMute()
      expect(track.enabled).toBe(true)
      mesh.setOnline(false)
      expect(track.enabled).toBe(false)
      expect(mesh.get().status).toBe('reconnecting')
      mesh.setOnline(true)
      expect(track.enabled).toBe(true)
      expect(getUserMedia).toHaveBeenCalledTimes(1)
      mesh.stop()
      expect(sendVoice).toHaveBeenCalledWith('voice.leave', room, { session: expect.any(String) })
      expect(track.stop).toHaveBeenCalledTimes(1)
      expect(mesh.get().status).toBe('off')
    } finally { mesh.dispose() }
  })
  it('handles permission denial without changing game state', async () => {
    const { getUserMedia } = mockMic()
    getUserMedia.mockRejectedValueOnce(new Error('denied'))
    const mesh = new VoiceMesh(room, player, () => new Set([player]))
    try {
      mesh.setOnline(true)
      await mesh.start()
      expect(mesh.get().status).toBe('error')
      expect(sendVoice).not.toHaveBeenCalled()
    } finally { mesh.dispose() }
  })
})

it('limits upstream speech traffic for large tables and constrained networks',()=>{
  expect(voiceCeiling(9,false)).toBeLessThan(voiceCeiling(3,false))
  expect(voiceCeiling(3,false)).toBeLessThan(voiceCeiling(1,false))
  expect(voiceCeiling(1,true)).toBeLessThan(voiceCeiling(9,false))
})

it('restarts only the failed peer and cancels recovery when removed', async () => {
  vi.useFakeTimers()
  const id = '50000000-0000-4000-8000-000000000000'
  const mesh = new VoiceMesh(room, player, () => new Set([id]))
  const pc = {
    signalingState: 'stable', iceGatheringState: 'complete',
    createOffer: vi.fn(async () => ({type:'offer',sdp:'v=0'})),
    setLocalDescription: vi.fn(async () => undefined), close: vi.fn(),
  }
  const peer = {pc, connected:false, session:'test'}
  const state = mesh as unknown as {online:boolean;remotes: Map<string, typeof peer>;recoverPeer:(id:string,r:typeof peer)=>void;remove:(id:string)=>void}
  try {
    state.online = true
    state.remotes.set(id, peer)
    state.recoverPeer(id, peer)
    state.recoverPeer(id, peer)
    await vi.advanceTimersByTimeAsync(1)
    expect(pc.createOffer).toHaveBeenCalledTimes(1)
    expect(pc.createOffer).toHaveBeenCalledWith({iceRestart:true})
    state.remove(id)
    expect(vi.getTimerCount()).toBe(0)
  } finally { vi.useRealTimers() }
})

it('prunes only the departed peer and retains mute and mic consent', async()=>{
  const {track,getUserMedia}=mockMic()
  const mesh=new VoiceMesh(room,player,()=>new Set())
  const retained={pc:{close:vi.fn()},connected:true}
  const departed={pc:{close:vi.fn()},connected:true}
  const state=mesh as unknown as {remotes:Map<string,typeof retained>}
  try{
    mesh.setOnline(true)
    await mesh.start()
    mesh.toggleMute()
    state.remotes.set('a',retained)
    state.remotes.set('b',departed)
    mesh.setMembers(player+',a')
    expect(departed.pc.close).toHaveBeenCalledOnce()
    expect(retained.pc.close).not.toHaveBeenCalled()
    expect(mesh.get().connected).toBe(1)
    expect(mesh.get().muted).toBe(true)
    expect(track.stop).not.toHaveBeenCalled()
    expect(getUserMedia).toHaveBeenCalledOnce()
  }finally{mesh.dispose()}
})

it('supports nine distinct remote seats and releases push to talk on disconnect',async()=>{
  const {track}=mockMic()
  vi.stubGlobal('RTCPeerConnection',class { addTrack(){} close(){} })
  const ids=Array.from({length:10},(_,i)=>String(i))
  const mesh=new VoiceMesh(room,player,()=>new Set(ids))
  try{
    mesh.setOnline(true)
    await mesh.start()
    const state=mesh as unknown as {ice:RTCIceServer[];createPeer:(id:string,session:string)=>unknown}
    state.ice=[]
    for(const id of ids)state.createPeer(id,'test')
    expect(mesh.get().peers).toBe(9)
    mesh.pushMode(true)
    expect(track.enabled).toBe(false)
    mesh.hold(true)
    expect(track.enabled).toBe(true)
    mesh.setOnline(false)
    mesh.setOnline(true)
    expect(track.enabled).toBe(false)
  }finally{mesh.dispose()}
})
