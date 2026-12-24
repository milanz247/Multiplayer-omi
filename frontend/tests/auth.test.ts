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
