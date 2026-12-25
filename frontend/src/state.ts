import { useSyncExternalStore } from 'react'
import * as p from './protocol'
import { ApiError, authKey, currentAuth, explain, forgetSession, onAuth, refresh, requestId, restore, service } from './api'

type Network = 'connecting' | 'online' | 'offline' | 'replaced'
type Model = {
  ready: boolean; player: p.Profile | null; network: Network; room: p.Room | null;
  game: p.Game | null; pending: string | null; notice: string; offset: number; effects: p.Packet[];
}
const initial: Model = { ready: false, player: null, network: 'connecting', room: null, game: null, pending: null, notice: '', offset: 0, effects: [] }
const seen = new Set<string>()
const removed = new Map<string, number>()
const subscribers = new Set<() => void>()
let model = initial
function set(patch: Partial<Model>) {
  model = { ...model, ...patch }
  subscribers.forEach(fn => fn())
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
  if (model.room?.room_id === room.room_id && model.room.room_version > room.room_version) return
  if (!authoritativeLookup && model.room && !expectedRoom(room.room_id)) return
  const sameGame = model.game?.game_id === room.game_id
  set({ room, game: sameGame ? model.game : null, effects: sameGame ? model.effects : model.effects.filter(e =>
    e.game_id === room.game_id || (!e.game_id && e.room_id === room.room_id)) })
}
export function applyGame(game: p.Game) {
  if (model.room?.game_id !== game.game_id || game.room_id !== model.room.room_id) return
  if (!game.players.some(player => player.player_id === model.player?.player_id)) return
  if (model.game && model.game.state_version > game.state_version) return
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
type Pending = { action: Outgoing; resolve: () => void; reject: (error: ApiError) => void; timer: ReturnType<typeof setTimeout>; retried: boolean }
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
const voiceListeners = new Set<(event: p.Packet) => void>()
export function onVoice(listener: (event: p.Packet) => void) {
  voiceListeners.add(listener)
  return () => { voiceListeners.delete(listener) }
}
export function sendVoice(type: 'voice.join' | 'voice.leave' | 'voice.signal', roomId: string, payload: unknown) {
  if (model.room?.room_id !== roomId) return false
  const action: Outgoing = { protocol_version: 1, type, request_id: requestId(), room_id: roomId, payload }
  // Keep signaling below the existing WebSocket message limit.
  if (new TextEncoder().encode(JSON.stringify(action)).length > 8192) return false
  try { transmit(action); return true } catch { return false }
}
function readAction(type: string, scope: { game_id?: string } = {}) {
  try { transmit({ protocol_version: 1, type, request_id: requestId(), payload: {}, ...scope }) } catch { /* reconnect owns recovery */ }
}
function recoverState() {
  if (model.room?.game_id) readAction('game.state.request', { game_id: model.room.game_id })
  syncQuietly()
}
function uncertain() {
  complete(new ApiError('uncertain'))
  recoverState()
}
function submit(action: Outgoing): Promise<void> {
  if (pending) return Promise.reject(new ApiError('connection_required'))
  return new Promise((resolve, reject) => {
    try { transmit(action) } catch (error) { reject(error); return }
    const onTimeout = () => {
      if (!pending || pending.retried) { uncertain(); return }
      try {
        transmit(pending.action)
        pending.retried = true
        pending.timer = setTimeout(onTimeout, 3500)
      } catch { uncertain() }
    }
    pending = { action, resolve, reject, timer: setTimeout(onTimeout, 3500), retried: false }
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
export function ingest(packet: p.Packet) {
  if (packet.type.startsWith('voice.')) {
    if (packet.room_id && expectedRoom(packet.room_id)) voiceListeners.forEach(listener => listener(packet))
    return
  }
  if (seen.has(packet.event_id)) return
  seen.add(packet.event_id)
  if (seen.size > 384) seen.delete(seen.keys().next().value!)
  const offset = Date.parse(packet.server_time) - Date.now()
  if (Date.now() - lastOffset > 10000 && Math.abs(offset - model.offset) >= 150) {
    lastOffset = Date.now()
    set({ offset })
  }
  if (packet.type === 'action.ack' && pending?.action.request_id === packet.request_id) {
    const ack = p.receipt.safeParse(packet.payload)
    if (!ack.success) return
    if (ack.data.game_id && ack.data.state_version) acknowledgedGame = { id: ack.data.game_id, version: ack.data.state_version }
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
    if (snapshot.success) { applyRoom(snapshot.data); return }
    const gone = p.removal.safeParse(packet.payload)
    if (gone.success && packet.room_version && expectedRoom(gone.data.room_id) && packet.room_version >= (model.room?.room_version ?? 0)) {
      clearRoom(gone.data.room_id, packet.room_version)
      notify(gone.data.reason === 'EXPIRED' ? 'The room expired.' : 'You have left the room.')
    }
    return
  }
  if (packet.type === 'game.state.snapshot') {
    const snapshot = p.game.safeParse(packet.payload)
    if (snapshot.success && packet.game_id === snapshot.data.game_id && packet.state_version === snapshot.data.state_version) applyGame(snapshot.data)
    return
  }
  if (effectKinds.has(packet.type) && packet.room_id && expectedRoom(packet.room_id) &&
      (packet.room_version ?? 0) >= (model.room?.room_version ?? 0)) {
    if (model.game && packet.game_id === model.game.game_id && packet.state_version && packet.state_version > model.game.state_version + 1) recoverState()
    set({ effects: [...model.effects.slice(-15), packet] })
  }
}

function disconnect() {
  if (timer) clearTimeout(timer)
  if (handshake) clearTimeout(handshake)
  if (lease) clearTimeout(lease)
  timer = handshake = lease = undefined
  controller?.abort()
  controller = undefined
  const old = socket
  socket = undefined
  old?.close()
}
function retry() {
  if (!model.player || stopped || replaced || timer) return
  set({ network: navigator.onLine ? 'connecting' : 'offline' })
  if (!navigator.onLine) return
  const delay = Math.min(14000, 450 * 2 ** Math.min(attempts++, 5)) * (0.8 + Math.random() * 0.4)
  timer = setTimeout(() => { timer = undefined; void connect() }, delay)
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
    const ws = new WebSocket(url)
    socket = ws
    handshake = setTimeout(() => { if (socket === ws && model.network !== 'online') ws.close() }, 6500)
    ws.addEventListener('message', (message: MessageEvent<unknown>) => {
      if (socket !== ws || typeof message.data !== 'string' || message.data.length > 96000) return
      let wire: unknown
      try { wire = JSON.parse(message.data) } catch { return }
      const parsed = p.packet.safeParse(wire)
      if (!parsed.success) return
      const event = parsed.data
      lastReceived = Date.now()
      if (event.type === 'connection.established') {
        const metadata = p.presence.safeParse(event.payload)
        if (!metadata.success || metadata.data.player_id !== model.player?.player_id) { ws.close(); return }
        clearTimeout(handshake)
        attempts = 0
        heartbeat = metadata.data.heartbeat_interval_ms
        set({ network: 'online', offset: Date.parse(event.server_time) - Date.now(), effects: [] })
        const until = Date.parse(metadata.data.access_expires_at) - model.offset
        lease = setTimeout(() => {
          void refresh().catch(() => { if (socket === ws) restart() })
        }, Math.max(1000, until - Date.now() - 5000))
        recoverState()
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
    })
    ws.addEventListener('error', () => { if (socket === ws) ws.close() })
    ws.addEventListener('close', () => {
      if (socket !== ws) return
      disconnect()
      retry()
      if (pending) uncertain()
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
  set({ network: navigator.onLine ? 'connecting' : 'offline' })
  if (pending) uncertain()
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
        syncQuietly()
      } else { disconnect(); set({ network: navigator.onLine ? 'connecting' : 'offline' }) }
    }
  })
  const retryRestore = () => {
    void restore().then(() => synchronize()).catch(error => notify(explain(error))).finally(() => set({ ready: true }))
  }
  addEventListener('storage', event => {
    if (event.key === authKey && event.newValue === null && model.player) forgetSession()
  }, { signal })
  addEventListener('online', () => { notify(''); if (model.player && !replaced) restart(); else if (!model.player) retryRestore() }, { signal })
  addEventListener('offline', () => {
    disconnect()
    set({ network: 'offline' })
    if (pending) uncertain()
  }, { signal })
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible' || !model.player || replaced) return
    if (model.network !== 'online' || Date.now() - lastReceived > heartbeat * 3) restart()
    else { readAction('ping'); recoverState() }
  }, { signal })
  stopped = false
  set({ network: navigator.onLine ? 'connecting' : 'offline' })
  retryRestore()
  return () => { stopped = true; lifecycle?.abort(); off(); disconnect(); if (pending) uncertain() }
}

export function setTestIdentity(player: p.Profile) {
  seen.clear()
  removed.clear()
  set({ ...initial, player, ready: true })
}
