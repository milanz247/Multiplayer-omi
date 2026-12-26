import { useEffect, useState } from 'react'

export function isAppleMobile(userAgent: string, platform: string, touchPoints: number) {
  return /iPhone|iPad|iPod/i.test(userAgent) || (/Mac/i.test(platform) && touchPoints > 1)
}

type InstallPrompt = Event & { prompt(): Promise<void>; userChoice: Promise<{ outcome: string }> }
export function usePwa() {
  const [prompt, setPrompt] = useState<InstallPrompt>()
  const [update, setUpdate] = useState<ServiceWorker>()
  const [installed, setInstalled] = useState(() => matchMedia('(display-mode: standalone)').matches ||
    Boolean((navigator as Navigator & { standalone?: boolean }).standalone))
  useOfflineAssets(installed)
  useEffect(() => {
    const life = new AbortController()
    const { signal } = life
    const display = matchMedia('(display-mode: standalone)')
    display.addEventListener('change', event => setInstalled(event.matches || Boolean((navigator as Navigator & { standalone?: boolean }).standalone)), { signal })
    addEventListener('beforeinstallprompt', event => { event.preventDefault(); setPrompt(event as InstallPrompt) }, { signal })
    addEventListener('appinstalled', () => { setInstalled(true); setPrompt(undefined) }, { signal })
    if (import.meta.env.PROD && 'serviceWorker' in navigator) {
      void navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' }).then(registration => {
        if (signal.aborted) return
        if (registration.waiting && navigator.serviceWorker.controller) setUpdate(registration.waiting)
        registration.addEventListener('updatefound', () => {
          const worker = registration.installing
          worker?.addEventListener('statechange', () => {
            if (worker.state === 'installed' && navigator.serviceWorker.controller) setUpdate(worker)
          }, { signal })
        }, { signal })
      }).catch(() => undefined)
    }
    return () => life.abort()
  }, [])
  return {
    installed, appleMobile: isAppleMobile(navigator.userAgent, navigator.platform, navigator.maxTouchPoints), canPrompt: !!prompt, update: !!update,
    install: async () => { if (prompt) { try { await prompt.prompt(); if ((await prompt.userChoice).outcome === 'accepted') setInstalled(true) } finally { setPrompt(undefined) } } },
    activate: () => {
      if (!update) return
      navigator.serviceWorker.addEventListener('controllerchange', () => location.reload(), { once: true })
      update.postMessage('OMI_UPDATE')
    },
  }
}

export function downloadOffline(scope: 'practice' | 'all' = 'all') {
  return new Promise<void>((resolve, reject) => {
    const channel = new MessageChannel()
    const finish = (ok: boolean) => {
      clearTimeout(timer)
      channel.port1.close()
      if (ok) resolve()
      else reject(new Error('Offline download unavailable'))
    }
    const timer = setTimeout(() => finish(false), 90000)
    channel.port1.onmessage = event => finish(event.data === true)
    void navigator.serviceWorker.ready.then(reg => {
      if (!reg.active) return finish(false)
      reg.active.postMessage(scope === 'practice' ? 'OMI_PRACTICE' : 'OMI_OFFLINE', [channel.port2])
    }).catch(() => finish(false))
  })
}

export function useOfflineAssets(enabled: boolean, scope: 'practice' | 'all' = 'all') {
  useEffect(() => {
    if (!enabled || !import.meta.env.PROD || !('serviceWorker' in navigator)) return
    let busy = false
    const prepare = () => {
      if (busy) return
      busy = true
      void downloadOffline(scope).catch(() => undefined).finally(() => { busy = false })
    }
    if (navigator.onLine) prepare()
    window.addEventListener('online', prepare)
    return () => window.removeEventListener('online', prepare)
  }, [enabled, scope])
}
