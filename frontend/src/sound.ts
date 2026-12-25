import { useSyncExternalStore } from 'react'

export const cues = ['shuffle', 'deal', 'select', 'slide', 'land', 'collect', 'click', 'turn', 'error', 'join', 'finish'] as const
export type Cue = typeof cues[number]
const files = import.meta.glob<string>('../audio/*.wav', { query: '?url&no-inline', import: 'default', eager: true })
const fallback:Partial<Record<Cue,string>>={shuffle:"deal",land:"slide",finish:"collect",turn:"select"}
const sources = new Map(cues.flatMap(name => {
  const url = files[`../audio/${fallback[name]??name}.wav`] ?? files[`../audio/${name}.wav`]
  return url ? [[name, url] as const] : []
}))
export const availableCues = sources.size
const preferenceKey = 'omi.sound.v1'
type Preferences = { enabled: boolean; volume: number }
const initial = { enabled: true, volume: .45 }
export function decodeSoundPreferences(value: string | null): Preferences {
  try {
    const stored = JSON.parse(value ?? 'null')
    return {
      enabled: typeof stored?.enabled === 'boolean' ? stored.enabled : initial.enabled,
      volume: typeof stored?.volume === 'number' && Number.isFinite(stored.volume) ? Math.max(0, Math.min(1, stored.volume)) : initial.volume,
    }
  } catch { return initial }
}
function savedPreferences() {
  try { return decodeSoundPreferences(localStorage.getItem(preferenceKey)) }
  catch { return initial }
}

let preferences = savedPreferences()
const listeners = new Set<() => void>()
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener) } }
export const useSoundPreferences = () => useSyncExternalStore(subscribe, () => preferences, () => initial)

let context: AudioContext | undefined
let gain: GainNode | undefined
let preload: Promise<void> | undefined
const buffers = new Map<Cue, AudioBuffer>()
const playing = new Map<AudioBufferSourceNode, Cue>()
const scheduled = new Set<ReturnType<typeof setTimeout>>()
const heard = new Set<string>()
const lastCue = new Map<Cue, number>()

export function setSound(next: Preferences) {
  preferences = { enabled: next.enabled, volume: Number.isFinite(next.volume) ? Math.max(0, Math.min(1, next.volume)) : initial.volume }
  try { localStorage.setItem(preferenceKey, JSON.stringify(preferences)) } catch { /* retain preference in memory */ }
  if (gain && context) gain.gain.setTargetAtTime(preferences.volume * .6, context.currentTime, .015)
  if (!preferences.enabled) stopSounds()
  listeners.forEach(listener => listener())
}
export function unlockSound() {
  if (!preferences.enabled || !sources.size || typeof AudioContext === 'undefined') return
  try {
    if (!context) {
      context = new AudioContext()
      gain = context.createGain()
      gain.gain.value = preferences.volume * .6
      gain.connect(context.destination)
    }
    if (context.state !== 'running') void context.resume().catch(() => undefined)
    const decoder = context
    preload ??= Promise.allSettled([...sources].map(async ([name, url]) => {
      const file = await fetch(url)
      if (file.ok) buffers.set(name, await decoder.decodeAudioData(await file.arrayBuffer()))
    })).then(() => undefined)
  } catch { /* some browsers disable Web Audio */ }
}

export function playSound(cue: Cue, key?: string, delay = 0) {
  if (!sources.has(cue) || !preferences.enabled || context?.state !== 'running') return
  if (key) {
    const id = `${cue}:${key}`
    if (heard.has(id)) return
    heard.add(id)
    if (heard.size > 192) heard.delete(heard.keys().next().value!)
  }
  function start() {
    const decoded = buffers.get(cue)
    if (!preferences.enabled || !context || context.state !== 'running' || !gain || !decoded || document.hidden) return
    const now = performance.now()
    if (playing.size >= 2 || [...playing.values()].includes(cue) || now - (lastCue.get(cue) ?? -Infinity) < 100) return
    const source = context.createBufferSource()
    source.buffer = decoded
    source.playbackRate.value=.97+Math.random()*.06
    source.connect(gain)
    playing.set(source, cue)
    lastCue.set(cue, now)
    source.onended = () => { playing.delete(source); source.disconnect() }
    source.start()
  }
  if (delay && scheduled.size < 8) {
    const timer = setTimeout(() => { scheduled.delete(timer); start() }, delay)
    scheduled.add(timer)
  } else if (!delay) start()
}

export function stopSounds() {
  scheduled.forEach(timer => clearTimeout(timer))
  scheduled.clear()
  playing.forEach((_cue, source) => { try { source.stop() } catch { /* already stopped */ } })
  playing.clear()
}

export function listenForSoundGesture() {
  const controller = new AbortController()
  const options = { signal: controller.signal, capture: true }
  const unlock = (event: Event) => { if (event.isTrusted) unlockSound() }
  addEventListener('pointerdown', unlock, options)
  addEventListener('keydown', unlock, options)
  addEventListener('click', event => {
    if (event.isTrusted && event.target instanceof Element && event.target.closest('button:not([disabled]):not([data-silent])')) playSound('click')
  }, options)
  document.addEventListener('visibilitychange', () => { if (document.hidden) stopSounds() }, options)
  return () => { controller.abort(); stopSounds() }
}
