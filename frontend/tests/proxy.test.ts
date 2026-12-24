import { IncomingMessage, ServerResponse } from 'node:http'
import { Socket } from 'node:net'
import { createServer, type ProxyOptions } from 'vite'
import { expect, it, vi } from 'vitest'
import config from '../vite.config'

it('preserves browser authority and leaves API CORS and preflight to Go', async () => {
  const proxies = config.server?.proxy ?? {}
  const entry = Object.entries(proxies).find(([, value]) => typeof value !== 'string' && value.ws)
  if (!entry || typeof entry[1] === 'string') throw new Error('WebSocket proxy is not configured')
  const [route, proxy] = entry
  expect(proxy).toMatchObject({
    target: 'http://127.0.0.1:8080', ws: true, changeOrigin: false, rewriteWsOrigin: false,
  })

  // Run Vite's middleware stack without binding a port. Intercept immediately
  // before dialing Go so we can detect Vite-added headers and preflights.
  const upstream = vi.fn<NonNullable<ProxyOptions['bypass']>>((_req, res) => {
    if (!res) throw new Error('Missing response')
    res.statusCode = 403
    res.end()
    return '/api/v1/auth/guest'
  })
  const origin = 'http://127.0.0.1:5173'
  const oldViteCors = { origin: /^http:\/\/127\.0\.0\.1:/ }
  for (const cors of [oldViteCors, config.server?.cors]) {
    const vite = await createServer({
      configFile: false, appType: 'custom', optimizeDeps: { noDiscovery: true, include: [] },
      server: { middlewareMode: true, watch: null, ws: false, cors, proxy: { [route]: { ...proxy, bypass: upstream } } },
    })
    try {
      for (const method of cors === oldViteCors ? ['POST'] : ['POST', 'OPTIONS']) {
        const socket = new Socket()
        const request = new IncomingMessage(socket)
        request.method = method
        request.url = '/api/v1/auth/guest'
        request.headers = { host: '127.0.0.1:5173', origin, 'access-control-request-method': 'POST' }
        const response = new ServerResponse(request)
        upstream.mockClear()
        vite.middlewares(request, response, (error?: unknown) => { if (error) throw error })
        expect(upstream).toHaveBeenCalledOnce()
        expect(response.statusCode).toBe(403)
        expect(response.getHeader('Access-Control-Allow-Origin')).toBe(cors === oldViteCors ? origin : undefined)
        socket.destroy()
      }
    } finally {
      await vite.close()
    }
  }
})
