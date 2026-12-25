import { afterEach, expect, it, vi } from 'vitest'
afterEach(() => { vi.unstubAllGlobals(); vi.resetModules() })
it('shares one rotating refresh across concurrent callers', async () => {
  const store = new Map<string, string>()
  store.set('omi.refresh.v1', JSON.stringify({ token: 'refresh-old', expires: Date.now() + 10000 }))
  vi.stubGlobal('localStorage', { getItem: (key: string) => store.get(key), setItem: (key: string, value: string) => store.set(key, value) })
  vi.stubGlobal('navigator', {})
  const fetchMock = vi.fn(async () => Response.json({ data: {
    player: { player_id: '40000000-0000-4000-8000-000000000000', display_name: 'Milan' },
    access_token: 'access-next', refresh_token: 'refresh-next',
    access_expires_at: new Date(Date.now() + 10000).toISOString(),
    refresh_expires_at: new Date(Date.now() + 100000).toISOString(),
  } }))
  vi.stubGlobal('fetch', fetchMock)
  const { refresh } = await import('../src/api')
  await Promise.all([refresh(), refresh(), refresh()])
  expect(fetchMock).toHaveBeenCalledTimes(1)
  expect(store.get('omi.refresh.v1')).toContain('refresh-next')
  expect(store.get('omi.refresh.v1')).not.toContain('access-next')
})

function credentials(name: string) {
  return {
    player: { player_id: name === 'old' ? '40000000-0000-4000-8000-000000000000' : '40000000-0000-4000-8000-000000000001', display_name: name },
    access_token: 'access-' + name, refresh_token: 'refresh-' + name,
    access_expires_at: new Date(Date.now() + 60000).toISOString(),
    refresh_expires_at: new Date(Date.now() + 100000).toISOString(),
  }
}
function testSessionStorage() {
  const store = new Map<string, string>()
  vi.stubGlobal('localStorage', { getItem: (key: string) => store.get(key), setItem: (key: string, value: string) => store.set(key, value), removeItem: (key: string) => store.delete(key) })
  vi.stubGlobal('navigator', { online: true, onLine: true })
  return store
}
function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>(done => { resolve = done })
  return { promise, resolve }
}

it('never retries an uncertain room mutation under a replacement guest identity', async () => {
  testSessionStorage()
  const response = deferred<Response>()
  const entered = deferred<void>()
  const fetchMock = vi.fn(async (url: string, init: RequestInit) => {
    if (url.endsWith('/auth/guest')) {
      return Response.json({ data: credentials(JSON.parse(String(init.body)).display_name) })
    }
    entered.resolve()
    return response.promise
  })
  vi.stubGlobal('fetch', fetchMock)
  const { guest, forgetSession, service } = await import('../src/api')
  await guest('old')
  const action = service.join('123456')
  const rejected = expect(action).rejects.toMatchObject({ code: 'unauthorized' })
  await entered.promise
  forgetSession()
  await guest('new')
  response.resolve(Response.json({}, { status: 503 }))
  await rejected
  expect(fetchMock.mock.calls.filter(([url]) => url.endsWith('/rooms/join'))).toHaveLength(1)
})

it('does not clear a replacement guest when an old logout finishes', async () => {
  const store = testSessionStorage()
  const response = deferred<Response>()
  const entered = deferred<void>()
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
    if (url.endsWith('/auth/guest')) return Response.json({ data: credentials(JSON.parse(String(init.body)).display_name) })
    entered.resolve()
    return response.promise
  }))
  const { guest, logout, currentAuth } = await import('../src/api')
  await guest('old')
  const leaving = logout()
  await entered.promise
  await guest('new')
  response.resolve(Response.json({ data: {} }))
  await leaving
  expect(currentAuth()?.player.display_name).toBe('new')
  expect(store.get('omi.refresh.v1')).toContain('refresh-new')
})

it('preserves the idempotency key for an uncertain retry within the same session', async () => {
  testSessionStorage()
  const keys: string[] = []
  const fetchMock = vi.fn(async (url: string, init: RequestInit) => {
    if (url.endsWith('/auth/guest')) return Response.json({ data: credentials('old') })
    keys.push(new Headers(init.headers).get('Idempotency-Key')!)
    if (keys.length === 1) return Response.json({}, { status: 503 })
    return Response.json({ data: { action: {
      room_id: '10000000-0000-4000-8000-000000000000', room_version: 1, duplicate: true,
    } } })
  })
  vi.stubGlobal('fetch', fetchMock)
  const { guest, service } = await import('../src/api')
  await guest('old')
  expect((await service.join('123456')).action.duplicate).toBe(true)
  expect(keys).toHaveLength(2)
  expect(keys[0]).toMatch(/^[a-f0-9]{32}$/)
  expect(keys[1]).toBe(keys[0])
})

it('discards a successful room mutation response after the session changes', async () => {
  testSessionStorage()
  const response = deferred<Response>()
  const entered = deferred<void>()
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
    if (url.endsWith('/auth/guest')) return Response.json({ data: credentials(JSON.parse(String(init.body)).display_name) })
    entered.resolve()
    return response.promise
  }))
  const { guest, service } = await import('../src/api')
  await guest('old')
  const action = service.join('123456')
  const rejected = expect(action).rejects.toMatchObject({ code: 'unauthorized' })
  await entered.promise
  await guest('new')
  response.resolve(Response.json({ data: { action: {
    room_id: '10000000-0000-4000-8000-000000000000', room_version: 1, duplicate: false,
  } } }))
  await rejected
})
