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
