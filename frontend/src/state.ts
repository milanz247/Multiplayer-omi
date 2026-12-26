import { useSyncExternalStore } from 'react'
import * as p from './protocol'
import { ApiError, authKey, currentAuth, explain, forgetSession, onAuth, refresh, requestId, restore, service } from './api'

// Keep only the latest duration per operation in the browser's Performance timeline.
export function recordTiming(name: 'omi.ping' | 'omi.play' | 'president.play', start: number) {
  const end = performance.now()
  try {
    performance.clearMeasures(name)
    performance.measure(name, { start, end })
  } catch { /* Older WebViews may lack User Timing Level 3. */ }
  return Math.round(end - start)
}

type Network = 'connecting' | 'online' | 'offline' | 'replaced'
type Model = {
  ready: boolean; player: p.Profile | null; network: Network; latency: number | null; jitter?: number; room: p.Room | null;
  game: p.Game | null; pending: string | null; notice: string; offset: number; effects: p.Packet[];
}
const initial: Model = { ready: false, player: null, network: 'connecting', latency: null, jitter: 0, room: null, game: null, pending: null, notice: '', offset: 0, effects: [] }
const seen = new Set<string>()
const removed = new Map<string, number>()
const subscribers = new Set<() => void>()
let model = initial
let batching = false
let dirty = false
function flush() {
  dirty = false
  subscribers.forEach(fn => fn())
}
function set(patch: Partial<Model>) {
  model = { ...model, ...patch }
  dirty = true
  if (!batching) flush()
}
const subscribe = (fn: () => void) => { subscribers.add(fn); return () => { subscribers.delete(fn) } }
export const state = () => model
export function useStateSlice<T>(select: (m: Model) => T) {
  const snapshot = () => select(model)
  return useSyncExternalStore(subscribe, snapshot, snapshot)
}
export const notify = (notice: string) => set({ notice })
const expectedRoom = (id: string) => model.room?.room_id === id
const optional404 = (error: unknown) => error instanceof ApiError && error.status === 404
const isTerminal = (game: p.Game) => ['MATCH_COMPLETED', 'ABANDONED'].includes(game.public.phase)

export function applyRoom(room: p.Room, authoritativeLookup = false) {
  if (!room.members.some(member => member.player_id === model.player?.player_id)) return
  if ((removed.get(room.room_id) ?? 0) >= room.room_version) return
  if (model.room?.room_id === room.room_id && model.room.room_version >= room.room_version) return
  if (!authoritativeLookup && model.room && !expectedRoom(room.room_id)) return
  const sameGame = model.game?.game_id === room.game_id
  set({ room, game: sameGame ? model.game : null, effects: sameGame ? model.effects : model.effects.filter(e =>
    e.game_id === room.game_id || (!e.game_id && e.room_id === room.room_id)) })
}
export function applyGame(game: p.Game) {
  if (model.room?.game_id !== game.game_id || game.room_id !== model.room.room_id) return
  if (!game.players.some(player => player.player_id === model.player?.player_id)) return
  if (model.game && model.game.state_version >= game.state_version) return
  set({ game })
  if (isTerminal(game)) saveHistory(game)
}
export function clearRoom(id: string, version = model.room?.room_version ?? 1) {
  removed.set(id, Math.max(removed.get(id) ?? 0, version))
  if (removed.size > 32) removed.delete(removed.keys().next().value!)
  if (expectedRoom(id) && version >= (model.room?.room_version ?? 0)) set({ room: null, game: null, effects: [] })
}

type HistoryItem = { id: string; at: string; result: string }
function historyKey() { return 'omi.history.v1.' + (model.player?.player_id ?? '') }
export function recent(): HistoryItem[] {
  try {
    const list: unknown = JSON.parse(localStorage.getItem(historyKey()) ?? '[]')
    return Array.isArray(list) ? list.filter(item => item && typeof item.id === 'string' && typeof item.at === 'string' && typeof item.result === 'string').slice(0, 30) : []
  } catch { return [] }
}
function saveHistory(game: p.Game) {
  const me = game.players.find(player => player.player_id === model.player?.player_id)
  const result = game.public.winning_team === undefined ? 'Match ended' : game.public.winning_team === me?.team ? 'Victory' : 'Defeat'
  try {
    const previous = recent().filter(item => item.id !== game.game_id)
    localStorage.setItem(historyKey(), JSON.stringify([{ id: game.game_id, at: game.completed_at ?? game.started_at, result }, ...previous].slice(0, 30)))
  } catch { /* private browsing can deny storage */ }
}

let syncFlight: Promise<void> | undefined
let syncGeneration = 0
let lifecycle: AbortController | undefined
export function synchronize() {
  if (syncFlight) return syncFlight
  const generation = syncGeneration
  const before = model.room
  const signal = lifecycle?.signal
  const task = (async () => {
    if (!model.player) return
    let room: p.Room
    try { room = await service.currentRoom(signal) }
    catch (error) {
      if (generation !== syncGeneration || signal?.aborted) return
      if (!optional404(error)) throw error
      if (before && model.room === before) clearRoom(before.room_id, before.room_version)
      return
    }
    if (generation !== syncGeneration || signal?.aborted) return
    if (model.room && model.room !== before && !expectedRoom(room.room_id)) return
    applyRoom(room, true)
    if (room.game_id) {
      const game = await service.snapshot(room.game_id, signal)
      if (generation === syncGeneration && !signal?.aborted) applyGame(game)
    }
  })()
  syncFlight = task
  void task.finally(() => { if (syncFlight === task) syncFlight = undefined }).catch(() => undefined)
  return task
}
const syncQuietly = () => { void synchronize().catch(() => undefined) }

type Outgoing = { protocol_version: 1; type: string; request_id: string; room_id?: string; game_id?: string; state_version?: number; payload: unknown }
type Pending = { started: number; action: Outgoing; resolve: () => void; reject: (error: ApiError) => void; timer: ReturnType<typeof setTimeout>; retried: boolean; deadline: number }
let pending: Pending | undefined
let socket: WebSocket | undefined
let timer: ReturnType<typeof setTimeout> | undefined
let handshake: ReturnType<typeof setTimeout> | undefined
let lease: ReturnType<typeof setTimeout> | undefined
let controller: AbortController | undefined
let attempts = 0
let stopped = false
let replaced = false
let lastReceived = 0
let heartbeat = 15000
let watchdog: ReturnType<typeof setInterval> | undefined
let recoveryTimer: ReturnType<typeof setTimeout> | undefined
let presidentActive=false
export function setPresidentActive(active:boolean){presidentActive=active}
let probe: { id: string; sent: number; started: number } | undefined
let lastProbe = 0
let readyFallback: ReturnType<typeof setTimeout> | undefined
let lastOffset = 0
let acknowledgedGame: { id: string; version: number } | undefined
function complete(error?: ApiError) {
  if (!pending) return
  clearTimeout(pending.timer)
  const { resolve, reject } = pending
  pending = undefined
  set({ pending: null })
  if (error) reject(error); else resolve()
}
function transmit(action: Outgoing) {
  if (model.network !== 'online' || socket?.readyState !== WebSocket.OPEN) throw new ApiError('connection_required')
  socket.send(JSON.stringify(action))
}
const voiceListeners = new Map<(event: p.Packet) => void, string>()
export function onVoice(room: string, listener: (event: p.Packet) => void) {
  voiceListeners.set(listener, room)
  return () => { voiceListeners.delete(listener) }
}
export function sendVoice(type: 'voice.join' | 'voice.leave' | 'voice.signal', roomId: string, payload: unknown) {
  if (!roomId || ![...voiceListeners.values()].includes(roomId)) return false
  const action: Outgoing = { protocol_version: 1, type, request_id: requestId(), room_id: roomId, payload }
  // Keep signaling below the existing WebSocket message limit.
  if (new TextEncoder().encode(JSON.stringify(action)).length > 8192) return false
  try { transmit(action); return true } catch { return false }
}
function readAction(type: string, scope: { game_id?: string } = {}) {
  try { transmit({ protocol_version: 1, type, request_id: requestId(), payload: {}, ...scope }) } catch { /* reconnect owns recovery */ }
}
function recoverState() {
  if (model.network !== 'online') return
  if (model.room?.game_id) {
    if (recoveryTimer) return
    recoveryTimer = setTimeout(() => {
      recoveryTimer = undefined
      if (model.room?.game_id) readAction('game.state.request', { game_id: model.room.game_id })
    }, 220)
  } else syncQuietly()
}
function uncertain() {
  complete(new ApiError('uncertain'))
  recoverState()
}
// Preserve an in-flight move during a brief network switch. Retrying the
// identical request ID is safe: the server stores the committed receipt.
function armPending(delay = 2500) {
  if (!pending) return
  clearTimeout(pending.timer)
  pending.timer = setTimeout(() => {
    if (!pending) return
    if (Date.now() >= pending.deadline) { uncertain(); return }
    if (model.network === 'online' && !pending.retried) {
      try { transmit(pending.action); pending.retried = true } catch { restart() }
    } else if (model.network === 'online' && pending.retried) restart()
    armPending(model.network === 'online' && pending?.retried ? 2500 : 1000)
  }, Math.min(delay, Math.max(0, pending.deadline - Date.now())))
}
function replayPending() {
  if (!pending) return
  if (Date.now() >= pending.deadline) { uncertain(); return }
  try { transmit(pending.action); pending.retried = true; armPending() }
  catch { restart() }
}
function submit(action: Outgoing): Promise<void> {
  if (pending) return Promise.reject(new ApiError('connection_required'))
  return new Promise((resolve, reject) => {
    try { transmit(action) } catch (error) { reject(error); return }
    pending = { started: performance.now(), action, resolve, reject, timer: setTimeout(() => {}, 0), retried: false, deadline: Date.now() + 20000 }
    armPending()
    set({ pending: action.request_id })
  })
}

export const sendRoom = (type: p.RoomCommand, payload: unknown, roomId?: string) =>
  submit({ protocol_version: 1, type, request_id: requestId(), payload, room_id: roomId })
export function gameplay(type: p.GameCommand, payload: unknown = {}) {
  const game = model.game
  if (!game || (acknowledgedGame?.id === game.game_id && acknowledgedGame.version > game.state_version)) {
    recoverState()
    return Promise.reject(new ApiError('stale_state'))
  }
  return submit({
    protocol_version: 1, type, request_id: requestId(), game_id: game.game_id,
    state_version: type === 'game.card.play' || type === 'game.trump.select' ? game.state_version : undefined, payload,
  })
}

const effectKinds = new Set([
  'room.player.joined', 'room.player.left', 'room.player.ready', 'room.player.disconnected', 'room.player.reconnected',
  'room.host.changed', 'team.updated', 'game.started', 'game.hand.dealt', 'game.trump.required', 'game.trump.selected',
  'game.turn.changed', 'game.card.played', 'game.trick.completed', 'game.hand.completed', 'game.score.updated',
  'game.paused', 'game.resumed', 'game.completed', 'game.abandoned', 'game.rematch.updated',
])
const presidentListeners = new Set<(value: unknown) => void>()
export function onPresident(listener: (value: unknown) => void) {
  presidentListeners.add(listener)
  return () => { presidentListeners.delete(listener) }
}
export function ingest(packet: p.Packet) {
  if (packet.type === 'president.snapshot') {
    presidentListeners.forEach(listener => listener(packet.payload))
    return
  }
  if (packet.type.startsWith('voice.')) {
    voiceListeners.forEach((room, listener) => { if (room && packet.room_id === room) listener(packet) })
    return
  }
  if (seen.has(packet.event_id)) return
  seen.add(packet.event_id)
  if (seen.size > 384) seen.delete(seen.keys().next().value!)
  const offset = Date.parse(packet.server_time) - Date.now()
  if (model.latency === null && Date.now() - lastOffset > 10000 && Math.abs(offset - model.offset) >= 150) {
    lastOffset = Date.now()
    set({ offset })
  }
  if (packet.type === 'action.ack' && pending?.action.request_id === packet.request_id) {
    const ack = p.receipt.safeParse(packet.payload)
    if (!ack.success) return
    if (ack.data.game_id && ack.data.state_version) acknowledgedGame = { id: ack.data.game_id, version: ack.data.state_version }
    if (pending && pending.action.type === 'game.card.play') recordTiming('omi.play', pending.started)
    complete()
    if (!model.room || ack.data.room_version > model.room.room_version) syncQuietly()
    return
  }
  if (packet.type === 'error') {
    const fault = p.fault.safeParse(packet.payload)
    if (!fault.success) return
    if (pending && pending.action.request_id === packet.request_id) complete(new ApiError(fault.data.code))
    if (['stale_state', 'deadline_elapsed', 'inactive_game'].includes(fault.data.code)) recoverState()
    if (fault.data.code === 'unauthorized') restart()
    return
  }
  if (packet.type === 'room.created' || packet.type === 'room.updated') {
    const snapshot = p.room.safeParse(packet.payload)
    if (snapshot.success) { applyRoom(snapshot.data, model.network !== 'online'); return }
    const gone = p.removal.safeParse(packet.payload)
    if (gone.success && packet.room_version && expectedRoom(gone.data.room_id) && packet.room_version >= (model.room?.room_version ?? 0)) {
      clearRoom(gone.data.room_id, packet.room_version)
      notify(gone.data.reason === 'EXPIRED' ? 'The room expired.' : 'You have left the room.')
    }
    return
  }
  if (packet.type === 'game.state.snapshot') {
    const snapshot = p.game.safeParse(packet.payload)
    if (snapshot.success && packet.game_id === snapshot.data.game_id && packet.state_version === snapshot.data.state_version) {
      applyGame(snapshot.data)
      if (recoveryTimer && model.game?.game_id === snapshot.data.game_id && (!acknowledgedGame || acknowledgedGame.id !== snapshot.data.game_id || model.game.state_version >= acknowledgedGame.version)) {
        clearTimeout(recoveryTimer); recoveryTimer = undefined
      }
    }
    return
  }
  if (model.network === 'online' && effectKinds.has(packet.type) && packet.room_id && expectedRoom(packet.room_id) &&
      (packet.room_version ?? 0) >= (model.room?.room_version ?? 0)) {
    if (model.game && packet.game_id === model.game.game_id && packet.state_version && packet.state_version > model.game.state_version + 1) recoverState()
    set({ effects: [...model.effects.slice(-15), packet] })
  }
}

function disconnect() {
  syncGeneration++
  syncFlight = undefined
  if (timer) clearTimeout(timer)
  if (handshake) clearTimeout(handshake)
  if (lease) clearTimeout(lease)
  if (watchdog) clearInterval(watchdog)
  if (readyFallback) clearTimeout(readyFallback)
  if (recoveryTimer) clearTimeout(recoveryTimer)
  watchdog = readyFallback = recoveryTimer = undefined
  probe = undefined
  timer = handshake = lease = undefined
  controller?.abort()
  controller = undefined
  const old = socket
  socket = undefined
  old?.close()
}
function retry() {
  if (!model.player || stopped || replaced || timer) return
  set({ network: navigator.onLine ? 'connecting' : 'offline', latency: null, jitter: 0 })
  if (!navigator.onLine) return
  const delay = Math.min(5000, 180 * 2 ** Math.min(attempts++, 5)) * (0.8 + Math.random() * 0.4)
  timer = setTimeout(() => { timer = undefined; void connect() }, delay)
}
function pingNow() {
  if (model.network !== 'online' || probe) return
  const id = requestId()
  try {
    transmit({ protocol_version: 1, type: 'ping', request_id: id, payload: {} })
    lastProbe = Date.now()
    probe = { id, sent: lastProbe, started: performance.now() }
  } catch { restart() }
}
function monitorConnection() {
  if (model.network !== 'online' || document.visibilityState !== 'visible') return
  const now = Date.now()
  // A silent TCP connection can survive a Wi-Fi/mobile handover without a
  // close event. Probe the application and replace only the stale socket.
  if (probe && now - probe.sent >= 4500) { restart(); return }
  if (!probe && now - lastProbe >= (model.room?.game_id || presidentActive ? ((model.jitter ?? 0) > 80 ? 2000 : 3000) : 10000)) pingNow()
}
function markReady(ws: WebSocket) {
  if (socket !== ws || model.network === 'online') return
  clearTimeout(handshake)
  clearTimeout(readyFallback)
  readyFallback = undefined
  attempts = 0
  set({ network: 'online' })
  replayPending()
  if (socket !== ws) return
  lastProbe = Date.now()
  watchdog = setInterval(monitorConnection, 500)
  pingNow()
}
async function connect() {
  if (!model.player || stopped || replaced || socket || controller || !navigator.onLine) return
  const operation = new AbortController()
  controller = operation
  set({ network: 'connecting' })
  try {
    const result = await service.ticket(operation.signal)
    if (operation.signal.aborted || controller !== operation) return
    if (Date.parse(result.expires_at) <= Date.now()) throw new ApiError('unauthorized')
    const url = new URL('/api/v1/ws', location.href)
    url.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:'
    url.searchParams.set('ticket', result.ticket)
    url.searchParams.set('batch', '1')
    const ws = new WebSocket(url)
    socket = ws
    handshake = setTimeout(() => { if (socket === ws && model.network !== 'online') ws.close() }, 6500)
    ws.addEventListener('message', (message: MessageEvent<unknown>) => {
      if (socket !== ws || typeof message.data !== 'string' || message.data.length > 8 * 96000) return
      let wire: unknown
      try { wire = JSON.parse(message.data) } catch { return }
      if (!Array.isArray(wire)) { receive(wire); return }
      if (wire.length > 8) return
      batching = true
      try {
        for (const item of wire) {
          if (socket !== ws) break
          receive(item)
        }
      } finally {
        batching = false
        if (dirty) flush()
      }
    })
    function receive(wire: unknown) {
      const parsed = p.packet.safeParse(wire)
      if (!parsed.success) return
      const event = parsed.data
      lastReceived = Date.now()
      if (event.type === 'connection.established') {
        const metadata = p.presence.safeParse(event.payload)
        if (!metadata.success || metadata.data.player_id !== model.player?.player_id) { ws.close(); return }
        heartbeat = metadata.data.heartbeat_interval_ms
        set({ offset: Date.parse(event.server_time) - Date.now(), effects: [] })
        const until = Date.parse(metadata.data.access_expires_at) - model.offset
        lease = setTimeout(() => {
          void refresh().catch(() => { if (socket === ws) restart() })
        }, Math.max(1000, until - Date.now() - 5000))
        // Old server/browser fixtures may not emit connection.ready. A
        // successful authoritative REST lookup is the compatibility fallback.
        readyFallback = setTimeout(() => {
          if (socket !== ws || model.network === 'online') return
          void synchronize().then(() => markReady(ws)).catch(() => { if (socket === ws) ws.close() })
        }, 1400)
        return
      }
      if (event.type === 'connection.ready') {
        clearTimeout(readyFallback)
        readyFallback = undefined
        if (!event.room_id && model.room) clearRoom(model.room.room_id, model.room.room_version)
        if (event.room_id && (!expectedRoom(event.room_id) || (model.room?.game_id && !model.game))) {
          void synchronize().then(() => markReady(ws)).catch(() => { if (socket === ws) ws.close() })
        } else markReady(ws)
        return
      }
      if (event.type === 'pong' && probe && event.request_id === probe.id) {
        const rtt = recordTiming('omi.ping', probe.started)
        const offset = Date.parse(event.server_time) - (probe.sent + rtt / 2)
        probe = undefined
        const delta = model.latency === null ? 0 : Math.abs(rtt - model.latency)
        const jitter = Math.round((model.jitter ?? 0) * .75 + delta * .25)
        set({ latency: rtt, jitter, ...(Math.abs(offset - model.offset) > 150 ? { offset } : {}) })
        return
      }
      if (event.type === 'connection.replaced') {
        replaced = true
        set({ network: 'replaced' })
        uncertain()
        disconnect()
        return
      }
      if (event.type === 'connection.closing') { ws.close(); return }
      ingest(event)
    }
    ws.addEventListener('error', () => { if (socket === ws) ws.close() })
    ws.addEventListener('close', () => {
      if (socket !== ws) return
      disconnect()
      retry()
    })
  } catch (error) {
    if (!operation.signal.aborted) {
      if (controller === operation) controller = undefined
      retry()
      if (error instanceof ApiError && error.status === 401 && !currentAuth()) set({ player: null })
    }
  } finally {
    if (controller === operation) controller = undefined
  }
}
export function restart() {
  replaced = false
  attempts = 0
  disconnect()
  set({ network: navigator.onLine ? 'connecting' : 'offline', latency: null, jitter: 0 })
  void connect()
}

export function begin() {
  lifecycle = new AbortController()
  const signal = lifecycle.signal
  let leaseToken = ''
  const off = onAuth(auth => {
    const playerChanged = model.player?.player_id !== auth?.player.player_id
    const rotated = leaseToken !== (auth?.access_token ?? '')
    leaseToken = auth?.access_token ?? ''
    if (playerChanged) {
      syncGeneration++
      syncFlight = undefined
      seen.clear()
      removed.clear()
      complete(new ApiError('unauthorized', 401))
      acknowledgedGame = undefined
      set({ player: auth?.player ?? null, room: null, game: null, effects: [], notice: '' })
    } else set({ player: auth?.player ?? null })
    if (rotated || playerChanged) {
      if (auth) {
        if (!replaced || playerChanged) restart()
      } else { disconnect(); set({ network: navigator.onLine ? 'connecting' : 'offline', latency: null, jitter: 0 }) }
    }
  })
  const retryRestore = () => {
    void restore().catch(error => notify(explain(error))).finally(() => set({ ready: true }))
  }
  addEventListener('storage', event => {
    if (event.key === authKey && event.newValue === null && model.player) forgetSession()
  }, { signal })
  addEventListener('online', () => { notify(''); if (model.player && !replaced) restart(); else if (!model.player) retryRestore() }, { signal })
  addEventListener('offline', () => {
    disconnect()
    set({ network: 'offline', latency: null, jitter: 0 })
  }, { signal })
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible' || !model.player || replaced) return
    if (model.network !== 'online' || Date.now() - lastReceived > heartbeat * 3) restart()
    else { probe = undefined; pingNow() }
  }, { signal })
  // Handover may not emit online/offline when both networks stay connected.
  // Network Information API is optional (Safari falls back to heartbeat).
  const connection = (navigator as Navigator & { connection?: EventTarget }).connection
  connection?.addEventListener('change', () => {
    if (replaced || !model.player) return
    if (model.network === 'online') { if (!probe) pingNow() }
    else if (navigator.onLine) restart()
  }, { signal })
  addEventListener('pageshow', () => {
    if (!model.player || replaced) return
    if (model.network !== 'online' || Date.now() - lastReceived > heartbeat * 3) restart()
    else if (!probe) pingNow()
  }, { signal })
  stopped = false
  set({ network: navigator.onLine ? 'connecting' : 'offline', latency: null, jitter: 0 })
  retryRestore()
  return () => { stopped = true; lifecycle?.abort(); off(); disconnect(); if (pending) uncertain() }
}

export function setTestIdentity(player: p.Profile) {
  seen.clear()
  removed.clear()
  set({ ...initial, player, ready: true, network: 'online' })
}
