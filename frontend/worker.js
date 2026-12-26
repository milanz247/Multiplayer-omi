const CACHE = /* VERSION */ null
const SHELL = /* SHELL */ []
const allow = new Set(/* ASSETS */ [])
const isNavigation = pathname => pathname === '/' || pathname === '/table' || pathname === '/practice' ||
  /^\/history(?:\/[0-9a-f-]{36})?$/.test(pathname)
const previous = async () => (await caches.keys()).filter(key => key.startsWith('omi-shell-') && key !== CACHE)
const inFlight = new Map()
async function asset(path) {
  const cache = await caches.open(CACHE)
  const hit = await cache.match(path)
  if (hit) return hit
  if (!inFlight.has(path)) {
    const request = fetch(path).then(async response => {
      if (!response.ok || response.redirected) throw new Error('Asset unavailable')
      await cache.put(path, response.clone()).catch(() => {})
      return response
    }).finally(() => inFlight.delete(path))
    inFlight.set(path, request)
  }
  return (await inFlight.get(path)).clone()
}
const preparing = new Map()
function prepare(practiceOnly = false) {
  if (!preparing.has(practiceOnly)) preparing.set(practiceOnly, (async () => {
    const cache = await caches.open(CACHE)
    const present = new Set((await cache.keys()).map(req => new URL(req.url).pathname))
    const files = [...allow].filter(path => !present.has(path) &&
      !(practiceOnly && (path.endsWith('.wasm') || path.includes('/wasm_exec-'))))
    for (let i = 0; i < files.length; i += 4) {
      await Promise.all(files.slice(i, i + 4).map(async path => {
        if (!await cache.match(path)) {
          await asset(path)
          if (!await cache.match(path)) throw new Error('Storage full')
        }
      }))
    }
  })().finally(() => preparing.delete(practiceOnly)))
  return preparing.get(practiceOnly)
}
self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE)
    await cache.addAll(SHELL)
    // Preserve offline capability on upgrades, including legacy full installs.
    for (const name of await previous()) {
      const entries = await (await caches.open(name)).keys()
      if (entries.some(entry => entry.url.endsWith('.wasm'))) return prepare()
      if (entries.some(entry => entry.url.includes('/assets/back-red-'))) return prepare(true)
    }
  })())
})
self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    await Promise.all((await previous()).map(key => caches.delete(key)))
    await self.clients.claim()
  })())
})
self.addEventListener('message', event => {
  if (event.data === 'OMI_UPDATE') event.waitUntil(self.skipWaiting())
  if (event.data === 'OMI_OFFLINE' || event.data === 'OMI_PRACTICE') {
    event.waitUntil(prepare(event.data === 'OMI_PRACTICE').then(() => event.ports[0]?.postMessage(true), () => event.ports[0]?.postMessage(false)))
  }
})
self.addEventListener('fetch', event => {
  const url = new URL(event.request.url)
  if (event.request.method !== 'GET' || url.origin !== self.location.origin || event.request.headers.has('range')) return
  if (event.request.mode === 'navigate' && isNavigation(url.pathname)) {
    event.respondWith(caches.open(CACHE).then(async cache => await cache.match('/index.html') || fetch(event.request)))
  } else if (!url.search && allow.has(url.pathname)) {
    event.respondWith(asset(url.pathname))
  }
})
