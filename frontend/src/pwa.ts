import { useEffect, useState } from 'react'

type InstallPrompt = Event & { prompt(): Promise<void>; userChoice: Promise<{ outcome: string }> }
export function usePwa() {
  const [prompt, setPrompt] = useState<InstallPrompt>()
  const [update, setUpdate] = useState<ServiceWorker>()
  const [installed, setInstalled] = useState(() => matchMedia('(display-mode: standalone)').matches ||
    Boolean((navigator as Navigator & { standalone?: boolean }).standalone))
  useEffect(() => {
    const life = new AbortController()
    const { signal } = life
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
    installed, canPrompt: !!prompt, update: !!update,
    install: async () => { if (prompt) { await prompt.prompt(); await prompt.userChoice; setPrompt(undefined) } },
    activate: () => {
      if (!update) return
      navigator.serviceWorker.addEventListener('controllerchange', () => location.reload(), { once: true })
      update.postMessage('OMI_UPDATE')
    },
  }
}
