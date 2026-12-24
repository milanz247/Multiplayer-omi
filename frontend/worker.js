const CACHE = /* VERSION */ null
const SHELL = /* ASSETS */ []
const allow = new Set(SHELL)
const isNavigation = pathname => pathname === '/' || pathname === '/table' || pathname === '/practice' ||
  /^\/history(?:\/[0-9a-f-]{36})?$/.test(pathname)
self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(SHELL)))
})
self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const old = (await caches.keys()).filter(key => key.startsWith('omi-shell-') && key !== CACHE)
    await Promise.all(old.map(key => caches.delete(key)))
    await self.clients.claim()
  })())
})
self.addEventListener('message', event => { if (event.data === 'OMI_UPDATE') self.skipWaiting() })
self.addEventListener('fetch', event => {
  const url = new URL(event.request.url)
  if (event.request.method !== 'GET' || url.origin !== self.location.origin || url.search && event.request.mode !== 'navigate') return
  if (event.request.mode === 'navigate' && isNavigation(url.pathname)) {
    event.respondWith(caches.open(CACHE).then(async cache => await cache.match('/index.html') || fetch(event.request)))
  } else if (allow.has(url.pathname)) {
    event.respondWith(caches.open(CACHE).then(async cache => await cache.match(url.pathname) || fetch(event.request)))
  }
})
