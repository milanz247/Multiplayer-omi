import { HapticSettings } from './gameplay-ux'
import { Portrait, Appearance } from './garden'
import { DeckSettings } from './deck'
import { tr } from './lang'
import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { m } from 'motion/react'
import { explain } from './api'
import type { Settings } from './protocol'
import { availableCues, playSound, setSound, unlockSound, useSoundPreferences } from './sound'

export { Card, cardName, suits } from './deck'

export function Mark({ alone = false }: { alone?: boolean }) {
  return <span className="wordmark"><img className="home-icon" src="/icons/omi-192.png" alt="" />{!alone && 'OMI'}</span>
}
export function Avatar({ name, avatarId }: { name: string; avatarId?: string }) {
  return <span className="avatar" data-avatar-id={avatarId ?? "auto"} aria-hidden="true">{name === '·' ? '+' : <Portrait name={name} avatarId={avatarId} />}</span>
}
export function Dialog({ title, children, close, dismissOnBackdrop = true }: { title: string; children: ReactNode; close: () => void; dismissOnBackdrop?: boolean }) {
  const node = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  useEffect(() => { const dialog = node.current; dialog?.showModal(); return () => dialog?.close() }, [])
  return <dialog ref={node} aria-labelledby={titleId} onCancel={event => { event.preventDefault(); close() }}
    onClick={event => { if (dismissOnBackdrop && event.target === event.currentTarget) close() }}>
    <div className="dialog-inner">
      <div className="dialog-heading"><h2 id={titleId}>{title}</h2><button type="button" className="icon-button" aria-label={tr('Close dialog')} onClick={close}>×</button></div>
      {children}
    </div>
  </dialog>
}
export function FieldSettings({ value, change }: { value: Settings; change: (value: Settings) => void }) {
  return <>
    <fieldset><legend>{tr('Match target')}</legend><div className="segments">
      {([5, 10] as const).map(target => <button type="button" key={target} aria-pressed={target === value.target_tokens}
        onClick={() => change({ ...value, target_tokens: target })}>{target} tokens</button>)}
    </div></fieldset>
    <label className="field">{tr('Tied hands')}
      <select value={value.tie_bonus} onChange={e => change({ ...value, tie_bonus: e.target.value as Settings['tie_bonus'] })}>
        <option value="accumulate">{tr('Accumulate one token per tie')}</option><option value="single">{tr('Carry a maximum of one token')}</option>
      </select>
    </label>
  </>
}
export function useAction() {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const running = useRef(false)
  async function run(action: () => Promise<unknown>) {
    if (running.current) return
    running.current = true
    setBusy(true)
    setError('')
    try { await action() } catch (err) { setError(explain(err)) }
    finally { running.current = false; setBusy(false) }
  }
  return { busy, error, run }
}
export function ErrorLine({ error, silent = false }: { error: string; silent?: boolean }) {
  useEffect(() => { if (error && !silent) playSound('error') }, [error, silent])
  return error ? <p className="error-line" role="alert">{error}</p> : null
}
export function NameForm({ action, initial = '', label }: { initial?: string; label: string; action: (name: string) => Promise<unknown> }) {
  const [value, setValue] = useState(initial)
  const { busy, error, run } = useAction()
  function submit(event: FormEvent) { event.preventDefault(); if (value.trim()) void run(() => action(value.trim())) }
  return <form className="form" onSubmit={submit}>
    <label className="field">{tr('Display name')}<input autoComplete="nickname" required maxLength={40} value={value} onChange={e => setValue(e.target.value)} placeholder={tr('Enter your name')} /></label>
    <ErrorLine error={error} />
    <button className="button primary full" disabled={busy || !value.trim()}>{busy ? tr('Please wait…') : label}</button>
  </form>
}
export function SeatFrame({ children, seat, className = '' }: { children: ReactNode; seat: number; className?: string }) {
  return <m.div initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }}
    transition={{ duration: 0.23 }} className={className} data-seat={seat}>{children}</m.div>
}

export function Icon({ name }: { name: 'sound' | 'mute' | 'settings' | 'menu' | 'back' | 'plus' | 'users' | 'chevron' | 'play' | 'help' | 'info' | 'user' | 'mic' | 'mic-off' | 'phone-off' }) {
  const shapes = {
    sound: 'M3 9v6h4l5 4V5L7 9H3zm13-1a5 5 0 0 1 0 8m2-10a8 8 0 0 1 0 12',
    mute: 'M3 9v6h4l5 4V5L7 9H3zm13 1 5 5m0-5-5 5',
    settings: 'M9.5 3 10 1.8h4l.5 2.3 2.7 1.6 2.3-.7 2 3.5-1.8 1.6v3.8l1.8 1.6-2 3.5-2.3-.7-2.7 1.6-.5 2.3h-4l-.5-2.3-2.7-1.6-2.3.7-2-3.5 1.8-1.6v-3.8L2.5 8.5l2-3.5 2.3.7 2.7-1.6Z M12 8a4 4 0 1 0 0 8 4 4 0 1 0 0-8',
    menu: 'M4 6h16M4 12h16M4 18h16',
    back: 'M19 12H5m6-6-6 6 6 6',
    plus: 'M12 5v14M5 12h14',
    users: 'M14 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2m20 0v-2a4 4 0 0 0-3-4M8 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8m8-8a4 4 0 0 1 0 8',
    chevron: 'm9 5 7 7-7 7',
    play: 'M8 5l12 7-12 7z',
    help: 'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20M9.2 9a3 3 0 1 1 4.8 2.4c-1.5 1.1-2 1.5-2 3m0 3h.01',
    info: 'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20M12 11v6m0-10h.01',
    mic: 'M12 2a3 3 0 0 1 3 3v7a3 3 0 0 1-6 0V5a3 3 0 0 1 3-3M5 10v2a7 7 0 0 0 14 0v-2M12 19v3m-4 0h8',
    'mic-off': 'M2 2l20 20M9 9v3a3 3 0 0 0 5 2M9 5a3 3 0 0 1 6 0v4M5 10v2a7 7 0 0 0 12 5m2-5v-2M12 19v3m-4 0h8',
    'phone-off': 'M3 14v-3c5-5 13-5 18 0v3h-5v-3a11 11 0 0 0-8 0v3H3zM3 3l18 18',
    user: 'M4 21v-2a5 5 0 0 1 5-5h6a5 5 0 0 1 5 5v2M12 10a4 4 0 1 0 0-8 4 4 0 0 0 0 8',
  }
  return <svg aria-hidden="true" viewBox="0 0 24 24" className="ui-icon" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round"><path d={shapes[name]} /></svg>
}
export function SoundButton() {
  const sound = useSoundPreferences()
  return <m.button whileTap={{ scale: .94 }} className="icon-button" type="button" aria-label={sound.enabled ? tr('Mute sound') : tr('Enable sound')}
    aria-pressed={sound.enabled} onClick={() => { setSound({ ...sound, enabled: !sound.enabled }); unlockSound() }}>
    <Icon name={sound.enabled ? 'sound' : 'mute'} />
  </m.button>
}
export function SoundSettings() {
  const sound = useSoundPreferences()
  return <><Appearance /><DeckSettings /><fieldset className="sound-settings">
    <legend>{tr('Sound')}</legend>
    <div className="inline-actions"><SoundButton />
      <label className="field volume-field">{tr('Volume')}
        <input type="range" min="0" max="100" value={Math.round(sound.volume * 100)}
          onChange={event => { setSound({ ...sound, volume: Number(event.target.value) / 100 }); unlockSound() }} />
      </label>
    </div>
    {!availableCues && <p className="muted">No sound effects are installed in this build.</p>}
  </fieldset><HapticSettings /></>
}
