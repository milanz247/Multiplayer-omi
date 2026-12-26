import { Palette, Gamepad2, ArrowLeft, ChevronRight, CircleQuestionMark, Download, Info, Menu, Mic, MicOff, PhoneOff, Play, Plus, Settings as Gear, User, UsersRound, Volume2, VolumeX } from 'lucide-react'
import { HapticSettings } from './gameplay-ux'
import { Portrait, Appearance, say } from './garden'
import { DeckSettings } from './deck'
import { tr } from './lang'
import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { m } from 'motion/react'
import { explain, loadPhoto } from './api'
import type { Settings } from './protocol'
import { availableCues, playSound, setSound, unlockSound, useSoundPreferences } from './sound'

export { Card, cardName, suits } from './deck'

export function Mark({ alone = false }: { alone?: boolean }) {
  return <span className="wordmark"><img className="home-icon" src="/icons/omi-192.png" alt="" />{!alone && 'OMI'}</span>
}
function PlayerPhoto({id,name}:{id:string;name:string}){
  const [src,show]=useState('')
  useEffect(()=>{
    let active=true
    void loadPhoto(id).then(url=>{if(active)show(url)}).catch(()=>{})
    return ()=>{active=false}
  },[id])
  return src?<img className="avatar player-photo" data-avatar-id={id} src={src} alt=""/>:<Avatar name={name}/>
}
export function Avatar({ name, avatarId, seat }: { name: string; avatarId?: string; seat?: number }) {
  if(avatarId&&/^pic_[A-Za-z0-9_-]{12}$/.test(avatarId))return <PlayerPhoto key={avatarId} id={avatarId} name={name}/>
  const chosen=Number(avatarId?.split('-')[1]||0)
  if(name!=='·' && chosen<=9){
    const index=chosen?chosen-1:name?[...name].reduce((hash,c)=>(hash*31+c.charCodeAt(0))%9,0):(seat??0)%9
    return <span className="avatar room-portrait" data-avatar-id={avatarId??"auto"} aria-hidden="true" style={{backgroundPosition:(index%3)*50+'% '+Math.floor(index/3)*50+'%'}}/>
  }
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
  function submit(event: FormEvent) {
    event.preventDefault()
    const name=value.trim() || 'Guest ' + crypto.getRandomValues(new Uint32Array(1))[0].toString(36).toUpperCase().padStart(6,'0').slice(-6)
    void run(()=>action(name))
  }
  return <form className="form guest-entry" onSubmit={submit}>
    <label className="field">{tr('Display name')}<input autoComplete="nickname" maxLength={40} value={value} onChange={e => setValue(e.target.value)} placeholder={say('Optional nickname','නමක් යොදන්න (අත්‍යවශ්‍ය නැත)')} /></label>
    <ErrorLine error={error} />
    <button className="button primary full" disabled={busy}>{busy ? tr('Please wait…') : value.trim()?label:say('Continue as guest','අමුත්තෙකු ලෙස පිවිසෙන්න')}</button>
    <small>{say('Play online as a guest. This browser remembers you until you sign out or your session expires.','අමුත්තෙකු ලෙස ඔන්ලයින් සෙල්ලම් කරන්න. ඉවත් වන තුරු හෝ සැසිය අවසන් වන තුරු මෙහි ඔබව මතක තබා ගනී.')}</small>
  </form>
}
export function SeatFrame({ children, seat, className = '' }: { children: ReactNode; seat: number; className?: string }) {
  return <m.div initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }}
    transition={{ duration: 0.23 }} className={className} data-seat={seat}>{children}</m.div>
}

const icons = {
  sound: Volume2, mute: VolumeX, settings: Gear, menu: Menu, back: ArrowLeft,
  plus: Plus, users: UsersRound, chevron: ChevronRight, play: Play, help: CircleQuestionMark,
  info: Info, user: User, mic: Mic, 'mic-off': MicOff, 'phone-off': PhoneOff, download: Download,
}
export function Icon({ name }: { name: keyof typeof icons }) {
  const Glyph = icons[name]
  return <Glyph aria-hidden="true" className="ui-icon" strokeWidth={1.8} />
}
export function SoundButton() {
  const sound = useSoundPreferences()
  return <m.button whileTap={{ scale: .94 }} className="icon-button" type="button" aria-label={sound.enabled ? tr('Mute sound') : tr('Enable sound')}
    aria-pressed={sound.enabled} onClick={() => { setSound({ ...sound, enabled: !sound.enabled }); unlockSound() }}>
    <Icon name={sound.enabled ? 'sound' : 'mute'} />
  </m.button>
}
export function SoundSettings({grouped=false}:{grouped?:boolean}={}) {
  const sound = useSoundPreferences()
  const audio=<fieldset className="sound-settings">
    <legend>{tr('Sound')}</legend>
    <div className="inline-actions"><SoundButton />
      <label className="field volume-field">{tr('Volume')}
        <input type="range" min="0" max="100" value={Math.round(sound.volume * 100)}
          onChange={event => { setSound({ ...sound, volume: Number(event.target.value) / 100 }); unlockSound() }} />
      </label>
    </div>
    {!availableCues && <p className="muted">No sound effects are installed in this build.</p>}
  </fieldset>
  return grouped?<><details><summary><Palette/>{document.documentElement.lang==='si'?'පෙනුම':'Appearance'}</summary><Appearance/><DeckSettings/></details><details><summary><Volume2/>{tr('Sound')}</summary>{audio}</details><details><summary><Gamepad2/>{document.documentElement.lang==='si'?'ක්‍රීඩාව':'Gameplay'}</summary><HapticSettings/></details></>:<><Appearance/><DeckSettings/>{audio}<HapticSettings/></>
}
