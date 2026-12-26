import { z } from 'zod'
import * as p from './protocol'

export class ApiError extends Error {
  constructor(readonly code: string, readonly status = 0) { super(code) }
}
const messages: Record<string, string> = {
  room_full: 'All four seats are taken.', not_found: 'That room or match is unavailable.',
  room_not_ready: 'All four players must be connected and ready.',
  connection_required: 'A live connection is required.', already_in_room: 'Leave your current room before joining another.',
  unauthorized: 'Your session has expired. Enter a name to play again.', forbidden: 'You do not have permission to perform that action.',
  origin_not_allowed: 'The server does not allow this web address. Check the address you opened.',
  stale_state: 'The table changed. Your hand has been refreshed.', deadline_elapsed: 'The turn deadline has passed.',
  network: 'The server could not be reached.', invalid_display_name: 'Enter a name between 1 and 40 characters.', invalid_avatar: 'Choose an available avatar.', profile_locked_during_match: 'Finish the current match before editing your profile.',
  rate_limited: 'Too many requests. Try again shortly.', unavailable: 'The server is temporarily unavailable.',
  uncertain: 'The result is unknown. The table has been refreshed before you can act again.',
  wrong_phase: 'That action is unavailable at this stage.', out_of_turn: 'Wait for your turn.',
  invalid_response: 'The server returned an unexpected response.', rematch_unavailable: 'A rematch is unavailable.',
}
export function explain(e: unknown) {
  if (e instanceof ApiError) return messages[e.code] ?? 'The server could not complete that action.'
  return 'Something went wrong. Try again.'
}
export const requestId = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), n => n.toString(16).padStart(2, '0')).join('')
export const authKey = 'omi.refresh.v1'
const storedRefresh = z.object({ token: z.string().min(1), expires: z.number(), player: p.profile.optional() })
const envelope = z.object({ data: z.unknown() })
let auth: p.Credentials | null = null
let flight: Promise<p.Credentials> | undefined
let epoch = 0
const listeners = new Set<(auth: p.Credentials | null) => void>()
export const onAuth = (fn: (auth: p.Credentials | null) => void) => { listeners.add(fn); return () => { listeners.delete(fn) } }
export const currentAuth = () => auth
// Local display only. Offline practice never grants API credentials.
export function offlineGuest(){
  try {
    const entry=storedRefresh.parse(JSON.parse(localStorage.getItem(authKey) ?? 'null'))
    if(entry.expires>Date.now() && entry.player?.display_name.trim()) return entry.player
  } catch { /* no usable saved session */ }
  return null
}
function stored() {
  try {
    const value = storedRefresh.parse(JSON.parse(localStorage.getItem(authKey) ?? 'null'))
    return value.expires > Date.now() ? value.token : null
  } catch { return null }
}
function setAuth(next: p.Credentials | null) {
  auth = next
  try {
    if (next) localStorage.setItem(authKey, JSON.stringify({ token: next.refresh_token, player: next.player, expires: Date.parse(next.refresh_expires_at) }))
    else localStorage.removeItem(authKey)
  } catch { /* in-memory session still works */ }
  listeners.forEach(fn => fn(next))
}

type Options = { method?: 'POST' | 'PATCH' | 'DELETE'; body?: unknown; signal?: AbortSignal; key?: string; timeoutMs?: number }
async function call<T>(path: string, schema: z.ZodType<T>, options: Options = {}, bearer?: string): Promise<T> {
  const timeout = AbortSignal.timeout(options.timeoutMs ?? 8500)
  const signal = options.signal ? AbortSignal.any([options.signal, timeout]) : timeout
  const headers = new Headers({ Accept: 'application/json' })
  if (bearer) headers.set('Authorization', `Bearer ${bearer}`)
  if (options.body !== undefined) headers.set('Content-Type', 'application/json')
  if (options.key) headers.set('Idempotency-Key', options.key)
  let response: Response
  try {
    response = await fetch('/api/v1' + path, {
      method: options.method ?? 'GET', headers, cache: 'no-store', credentials: 'same-origin', signal,
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
    })
  } catch (err) {
    if (options.signal?.aborted) throw err
    throw new ApiError('network')
  }
  const raw: unknown = await response.json().catch(() => null)
  if (!response.ok) {
    const parsed = z.object({ error: p.fault }).safeParse(raw)
    throw new ApiError(parsed.success ? parsed.data.error.code : response.status >= 500 ? 'unavailable' : 'invalid_response', response.status)
  }
  const parsed = envelope.safeParse(raw)
  const result = parsed.success ? schema.safeParse(parsed.data.data) : null
  if (!result?.success) throw new ApiError('invalid_response')
  return result.data
}

export function refresh(): Promise<p.Credentials> {
  if (flight) return flight
  const generation = epoch
  const rotate = async () => {
    const token = stored() ?? auth?.refresh_token
    if (!token || epoch !== generation) throw new ApiError('unauthorized', 401)
    let next: p.Credentials
    try {
      next = await call('/auth/refresh', p.credentials, { method: 'POST', body: { refresh_token: token } })
    } catch (error) {
      if (error instanceof ApiError && error.status === 401 && epoch === generation && (!stored() || stored() === token)) setAuth(null)
      throw error
    }
    if (epoch !== generation) throw new ApiError('unauthorized', 401)
    setAuth(next)
    return next
  }
  const task = (async () => navigator.locks ? await navigator.locks.request(authKey, rotate) : await rotate())()
  flight = task.finally(() => { flight = undefined })
  return flight
}

export async function restore() {
  if (!stored() && !auth) return null
  try { return await refresh() }
  catch (error) { if (error instanceof ApiError && error.status === 401) return null; throw error }
}
export async function guest(display_name: string) {
  // A transient startup failure must not replace a recoverable guest.
  if (!auth && stored() && await restore()) return
  const generation = ++epoch
  const next = await call('/auth/guest', p.credentials, { method: 'POST', body: { display_name } })
  if (epoch === generation) setAuth(next)
}
export async function api<T>(path: string, schema: z.ZodType<T>, options: Options = {}) {
  const generation = epoch
  const session = auth && Date.parse(auth.access_expires_at) > Date.now() + 4000 ? auth : await refresh()
  if (epoch !== generation) throw new ApiError('unauthorized', 401)
  try { return await call(path, schema, options, session.access_token) }
  catch (error) {
    if (!(error instanceof ApiError) || error.status !== 401 || options.signal?.aborted) throw error
    if (epoch !== generation) throw new ApiError('unauthorized', 401)
    const current = auth && auth.access_token !== session.access_token ? auth : await refresh()
    if (epoch !== generation || current.player.player_id !== session.player.player_id) throw new ApiError('unauthorized', 401)
    return call(path, schema, options, current.access_token)
  }
}
export function forgetSession() {
  epoch++
  setAuth(null)
}
export async function logout() {
  const generation = epoch
  try {
    if (auth && navigator.onLine) await api('/auth/logout', z.object({}), { method: 'POST' })
  } finally { if (epoch === generation) forgetSession() }
}
export async function updateProfile(display_name: string, avatar_id: string, photo?: string) {
  const result = await api('/players/me', p.profile, { method: 'PATCH', body: { display_name, avatar_id: photo || avatar_id.startsWith("pic_") ? undefined : avatar_id, photo } })
  if (auth?.player.player_id === result.player_id) setAuth({ ...auth, player: result })
}
async function mutation<T>(path: string, schema: z.ZodType<T>, options: Options) {
  const generation = epoch
  const fixed = { key: requestId(), ...options }
  const run = async () => {
    if (epoch !== generation) throw new ApiError('unauthorized', 401)
    const result = await api(path, schema, fixed)
    if (epoch !== generation) throw new ApiError('unauthorized', 401)
    return result
  }
  try { return await run() }
  catch (error) {
    if (!(error instanceof ApiError) || (error.code !== 'network' && error.status < 500) || !navigator.onLine) throw error
    return run()
  }
}
const roomPath = (id: string) => `/rooms/${encodeURIComponent(id)}`
const gamePath = (id: string) => `/games/${encodeURIComponent(id)}`
export const service = {
  currentRoom: (signal?: AbortSignal) => api('/rooms/current', p.room, { signal }),
  room: (id: string, signal?: AbortSignal) => api(roomPath(id), p.room, { signal }),
  snapshot: (id: string, signal?: AbortSignal) => api(gamePath(id) + '/state', p.game, { signal }),
  history: (id: string, since: number, signal?: AbortSignal) => api(gamePath(id) + `/history?since_version=${since}`, p.historyPage, { signal }),
  ticket: (signal?: AbortSignal) => api('/ws/ticket', p.ticket, { method: 'POST', signal, timeoutMs: 3500 }),
  create: (settings: p.Settings, mode: p.RoomMode = 'classic') => mutation('/rooms', p.roomAction, { method: 'POST', body: { settings, mode } }),
  join: (room_code: string) => mutation('/rooms/join', p.roomAction, { method: 'POST', body: { room_code: p.roomCode.parse(room_code) } }),
  roomCommand: (id: string, path: '' | '/ready' | '/start' | '/leave' | '/teams/shuffle' | '/teams/assign' | '/kick', body?: unknown, method: Options['method'] = 'POST') =>
    mutation(roomPath(id) + path, p.receipt, { method, body }),
  gameLeave: (id: string) => mutation(gamePath(id) + '/leave', p.receipt, { method: 'POST' }),
  rematch: (id: string) => mutation(gamePath(id) + '/rematch', p.receipt, { method: 'POST' }),
}

// Coalesce duplicate seat requests without retaining photos in browser storage.
const pendingPhotos = new Map<string, Promise<string>>()
export function loadPhoto(key: string) {
  const pending = pendingPhotos.get(key)
  if (pending) return pending
  const request = api('/players/photos/' + key, z.string())
    .then(bytes => 'data:image/jpeg;base64,' + bytes)
    .finally(() => pendingPhotos.delete(key))
  pendingPhotos.set(key, request)
  return request
}
