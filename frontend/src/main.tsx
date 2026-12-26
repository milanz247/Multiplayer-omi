import {say} from "./garden"
import { tr, sinhala, switchLanguage } from './lang'
import { lazy, Suspense, useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { LazyMotion, MotionConfig } from 'motion/react'
import { offlineGuest, ApiError, explain, logout, service } from './api'
import { Home, Splash } from './home'
import { Lobby } from './lobby'
import * as p from './protocol'
import { usePwa } from './pwa'
import { begin, notify, recent, restart, synchronize, useStateSlice } from './state'
import { Avatar, Dialog, ErrorLine, Icon, SoundButton, SoundSettings, useAction } from './ui'
import { listenForSoundGesture } from './sound'
import { ProfileEditor } from './profile'
import '@fontsource-variable/dm-sans'
import '@fontsource-variable/noto-sans-sinhala'
import './styles/style.css'
import './styles/premium.css'
import './styles/guest.css'

const motionFeatures = () => import('motion/react').then(mod => mod.domMax)

const PracticePage = lazy(() => import('./practice').then(mod => ({ default: mod.PracticePage })))
const Table = lazy(() => import('./table').then(mod => ({ default: mod.Table })))

function InstallGuide({ appleMobile }: { appleMobile: boolean }) {
  const [apple, setApple] = useState(appleMobile)
  const steps = [
    { icon: 'safari', text: sinhala ? 'Safari එකෙන් OMI විවෘත කරන්න.' : 'Open OMI in Safari.' },
    { icon: 'share', text: sinhala ? 'Share බොත්තම ඔබන්න. අවශ්‍ය නම් Page Menu එකෙන් Share තෝරන්න.' : 'Tap Share. If needed, find Share in the Page Menu.' },
    { icon: 'add', text: sinhala ? 'Add to Home Screen තෝරන්න.' : 'Choose Add to Home Screen.' },
    { icon: 'done', text: sinhala ? 'Open as Web App තිබේ නම් ON කර Add ඔබන්න.' : 'Enable Open as Web App if shown, then tap Add.' },
  ]
  return <section className="install-guide">
    <div className="install-preview"><img src="/icons/omi-192.png" alt="" width="56" height="56"/><div><strong>OMI</strong><small>{sinhala ? 'මුල් තිරයට එක් කරන්න' : 'Add to your Home Screen'}</small></div></div>
    <div className="segments install-platform" role="group" aria-label={sinhala?'දුරකථනය':'Device'}>
      <button type="button" aria-pressed={apple} onClick={()=>setApple(true)}>iPhone / iPad</button>
      <button type="button" aria-pressed={!apple} onClick={()=>setApple(false)}>Android</button>
    </div>
    {apple ? <ol className="install-steps">{steps.map(step=><li key={step.icon}>
      <span className={`install-step-icon step-${step.icon}`} aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
        {step.icon==='safari' ? <><circle cx="12" cy="12" r="9"/><path d="m15.5 8.5-2 5-5 2 2-5z"/></> : step.icon==='share' ? <><path d="M8 8H5v13h14V8h-3M12 15V3m-4 4 4-4 4 4"/></> : step.icon==='add' ? <><rect x="3" y="3" width="18" height="18" rx="4"/><path d="M12 7v10M7 12h10"/></> : <path d="m5 12 4 4L19 6"/>}
      </svg></span><span>{step.text}</span>
    </li>)}</ol> : <ol className="install-steps android-steps"><li>{sinhala ? 'Chrome එකේ OMI විවෘත කරන්න.' : 'Open OMI in Chrome.'}</li><li>{sinhala ? 'බ්‍රවුසර මෙනුවෙන් Install app හෝ Add to Home screen තෝරන්න.' : 'Open the browser menu and choose Install app or Add to Home screen.'}</li><li>{sinhala ? 'Install ඔබා තහවුරු කරන්න.' : 'Confirm by tapping Install.'}</li></ol>}
    <p className="install-tip">{sinhala ? 'App Store එකක් අවශ්‍ය නැහැ. ඊළඟ වතාවේ OMI icon එකෙන් විවෘත කරන්න.' : 'No app store needed. Open OMI from its icon next time.'}</p>
  </section>
}

function usePage() {
  const [path, setPath] = useState(location.pathname)
  useEffect(() => {
    const pop = () => setPath(location.pathname)
    addEventListener('popstate', pop)
    return () => removeEventListener('popstate', pop)
  }, [])
  const go = (to: string) => {
    if (location.pathname !== to || location.search) history.pushState(null, '', to)
    setPath(to)
    window.scrollTo(0, 0)
  }
  return { path, go }
}
import {Card} from './deck'

function Replay({events}:{events:p.Packet[]}){
  const [index,seek]=useState(0)
  const [running,play]=useState(false)
  const tricks=events.flatMap(event=>{
    if(event.type!=='game.trick.completed')return []
    const result=p.trickDone.safeParse(event.payload)
    return result.success?[result.data]:[]
  })
  const total=tricks.length*4
  useEffect(()=>{
    if(!running||index>=total-1)return
    const timer=setTimeout(()=>seek(index+1),850)
    return ()=>clearTimeout(timer)
  },[running,index,total])
  const trick=tricks[Math.floor(index/4)]
  if(!trick)return null
  return <section className="omi-replay">
    <strong>{tr('Hand')} {trick.hand_number} · {tr('trick')} {trick.trick_number}</strong>
    <div>{trick.plays.slice(0,index%4+1).map(move=><span key={move.seat}><Card card={move.card_id}/>{move.seat+1}{index%4===3&&move.seat===trick.winning_seat?' ★':''}</span>)}</div>
    <input aria-label="Replay position" type="range" min={0} max={total-1} value={index} onChange={e=>{play(false);seek(Number(e.target.value))}}/>
    <button className="button secondary" onClick={()=>{if(index===total-1){seek(0);play(true)}else play(!running)}}>{running&&index<total-1?(sinhala?'නවත්වන්න':'Pause'):(sinhala?'නැවත බලන්න':'Replay')}</button>
  </section>
}
function MatchHistory({ id, back, open }: { id?: string; back: () => void; open: (id: string) => void }) {
  const [item, setItem] = useState<p.Game>()
  const [events, setEvents] = useState<p.Packet[]>([])
  const [cursor, setCursor] = useState(0)
  const [more, setMore] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(!!id)
  useEffect(() => {
    if (!id) return
    const operation = new AbortController()
    Promise.all([service.snapshot(id, operation.signal), service.history(id, 0, operation.signal)])
      .then(([game, page]) => { if (!operation.signal.aborted) {
        setItem(game); setEvents(page.events); setCursor(page.next_since_version); setMore(page.has_more)
      } })
      .catch(err => { if (!operation.signal.aborted) setError(explain(err)) })
      .finally(() => { if (!operation.signal.aborted) setBusy(false) })
    return () => operation.abort()
  }, [id])
  const { run, busy: loading, error: pageError } = useAction()
  return <main className="shell history-page"><button className="text-button" onClick={back}>← Back</button>
    <p className="eyebrow"><span /> {sinhala ? 'පසුගිය තරග' : 'Past tables'}</p><h1>{tr('Match history')}</h1>
    {busy && <p role="status">{sinhala ? 'තරගය විවෘත වෙමින්…' : 'Loading match…'}</p>}
    <ErrorLine error={error || pageError} />
    {id ? item && <>
      <p className="lede">Team A {item.public.scores[0]} · Team B {item.public.scores[1]} tokens</p>
      <Replay events={events}/>
      <ol className="history-list">
        {events.flatMap(event => {
          if (event.type === 'game.hand.completed') {
            const hand = p.handDone.safeParse(event.payload)
            if (hand.success) return [<li key={event.event_id}><strong>{tr('Hand')} {hand.data.hand_number}</strong><span>{hand.data.tricks_won.join('–')} tricks · {hand.data.tokens_earned} tokens awarded</span></li>]
          }
          if (event.type === 'game.trick.completed') {
            const trick = p.trickDone.safeParse(event.payload)
            if (trick.success) return [<li key={event.event_id}><strong>{tr('Hand')} {trick.data.hand_number} {tr(' · Trick')} {trick.data.trick_number}</strong><span>{trick.data.plays.map(play => play.card_id).join(' · ')} · Seat {trick.data.winning_seat + 1} won</span></li>]
          }
          return []
        })}
      </ol>
      {more && <button className="button secondary" disabled={loading} onClick={() => void run(async () => {
        const page = await service.history(id, cursor)
        setEvents(previous => [...previous.slice(-900), ...page.events])
        setCursor(page.next_since_version)
        setMore(page.has_more)
      })}>{tr('Load more')}</button>}
    </> : <div className="history-list">
      {recent().map(match => <button className="history-row" key={match.id} onClick={() => open(match.id)}>
        <strong>{match.result}</strong><span>{new Date(match.at).toLocaleDateString()} &nbsp; ↗</span>
      </button>)}
      {recent().length === 0 && <p>{tr('Your completed matches will appear here on this device.')}</p>}
    </div>}
  </main>
}
function App() {
  const ready = useStateSlice(s => s.ready)
  const player = useStateSlice(s => s.player)
  const network = useStateSlice(s => s.network)
  const room = useStateSlice(s => s.room)
  const game = useStateSlice(s => s.game)
  const notice = useStateSlice(s => s.notice)
  const [settings, showSettings] = useState(false)
  const [profileOpen, showProfile] = useState(false)
  const [install, showInstall] = useState(false)
  const [update, showUpdate] = useState(false)
  const [invite] = useState(() => {
    const result = p.roomCode.safeParse(new URLSearchParams(location.search).get('join'))
    return result.success ? result.data : ''
  })
  const { path, go } = usePage()
  const pwa = usePwa()
  const action = useAction()
  useEffect(begin, [])
  useEffect(listenForSoundGesture, [])
  const [reduceMotion,setReduceMotion]=useState(()=>{
    try{return localStorage.getItem('omi.motion')==='reduce'}catch{return false}
  })
  useEffect(()=>{
    document.documentElement.dataset.motion=reduceMotion?'reduce':''
    const update=()=>setReduceMotion(document.documentElement.dataset.motion==='reduce')
    window.addEventListener('omi-motion',update)
    return ()=>window.removeEventListener('omi-motion',update)
  },[reduceMotion])
  const [tools,setTools]=useState<HTMLDivElement|null>(null)
  if (!ready) return <LazyMotion features={motionFeatures}><MotionConfig reducedMotion={reduceMotion?"always":"user"}><Splash /></MotionConfig></LazyMotion>
  const table = path === '/table' && !!player
  const historyPath = /^\/history(?:\/([0-9a-f-]{36}))?$/.exec(path)
  const guestPlayer = player ?? (network === 'offline' ? offlineGuest() : null)
  const practice = path === '/practice' && !room && !!guestPlayer?.display_name.trim()
  const playing = room?.status === 'IN_PROGRESS' || practice
  const tableScene = (table && !!game) || practice
  const onHome = !table && !historyPath
  const home = () => go('/')
  const openTable = () => go('/table')
  const openHistory = (id?: string) => go(id ? '/history/' + id : '/history')
  return <LazyMotion features={motionFeatures}><MotionConfig reducedMotion={reduceMotion?"always":"user"}>
    <div className={`app ${tableScene && playing ? 'has-game' : ''}`}>
      {!tableScene && <header className="site-header"><div className="shell header-inner">
        {onHome ? <img className="home-icon" src="/icons/omi-192.png" alt="OMI" /> :
        <button className="logo-button" onClick={home} aria-label="Omi home"><img className="home-icon" src="/icons/omi-192.png" alt="" />{sinhala ? "මුල් පිටුව" : "Home"}</button>}
        <div className="header-actions">
          {!table && <button className="language-switch" onClick={switchLanguage} lang={sinhala ? 'en' : 'si'}>{sinhala ? 'English' : 'සිංහල'}</button>}
          {player && <>
            <span className={`connection connection-${network}`} role="status"><i />{network === 'online' ? tr('Connected') : network === 'offline' ? tr('Offline') : network === 'replaced' ? tr('Session moved') : tr('Connecting')}</span>
            {(!onHome && !playing) && <button className="text-button history-nav" onClick={() => openHistory()}>{tr('History')}</button>}
            {!onHome && <button className="settings-button profile-header" onClick={() => showProfile(true)} aria-label={tr('Edit profile')}><Avatar name={player.display_name} avatarId={player.avatar_id}/></button>}
            {!onHome && <button className="settings-button" onClick={() => showSettings(true)} aria-label={tr('Settings')}><Icon name="settings" /></button>}
          </>}
          <SoundButton />
          {onHome&&<div className="home-tools" ref={setTools}/>}
          {!pwa.installed && !playing && (table || historyPath) && <button className="text-button install-nav" onClick={() => showInstall(true)}>{tr('Install app')}</button>}
        </div>
      </div></header>}
      {!tableScene && network === 'offline' && <div className="connection-banner" role="status">{tr('You’re offline. Live multiplayer needs an internet connection.')}</div>}
      {!tableScene && network === 'replaced' && <div className="connection-banner" role="status">This seat is active in another tab. <button className="text-button" onClick={restart}>{tr('Reconnect here')}</button></div>}
      {notice && <div className="connection-banner" role="status">{notice} <button className="text-button" onClick={() => notify('')}>{tr('Dismiss')}</button></div>}
      {pwa.update && <div className="update-banner">
        <button className="text-button" onClick={() => playing ? showUpdate(true) : pwa.activate()}>{tr('Update available')}</button>
      </div>}
      {practice ? <Suspense fallback={<main className="shell loading" role="status">{tr('Loading table…')}</main>}><PracticePage home={home} name={guestPlayer?.display_name} avatarId={guestPlayer?.avatar_id} /></Suspense> : table && room ? room.game_id ?
        game ? <Suspense fallback={<main className="shell loading" role="status">{tr('Loading table…')}</main>}><Table key={game.game_id} room={room} game={game} home={home} history={() => openHistory(game.game_id)} /></Suspense> :
          <main className="shell loading"><p role="status">{tr('Restoring the table…')}</p><button className="button secondary" onClick={() => void action.run(synchronize)}>{tr('Retry')}</button><ErrorLine error={action.error} /></main>
        : <Lobby key={room.room_id} room={room} home={home} />
        : historyPath && player ? <MatchHistory key={path} id={historyPath[1]} back={room ? openTable : home} open={openHistory} />
          : <Home tools={tools} history={()=>openHistory()} openSettings={player ? () => showSettings(true) : undefined} key={player?.player_id ?? 'guest'} invite={invite} openTable={openTable} openPractice={()=>go('/practice')} openProfile={()=>showProfile(true)} installApp={pwa.installed ? undefined : () => showInstall(true)} />}
      {settings && player && <Dialog title={tr('Player settings')} close={() => showSettings(false)}>
        <button className="button secondary full" onClick={() => { showSettings(false); showProfile(true) }}>{tr('Edit profile')}</button>
        {!onHome && <SoundSettings grouped/>}
        <p>{say("Guest profile · Signing out or clearing browser data may permanently remove your access to this profile.", "අමුත්තෙකු ලෙස පිවිසී ඇත. ඉවත් වුණොත් හෝ බ්‍රවුසරයේ දත්ත මකා දැමුවොත් මෙම පැතිකඩට නැවත පිවිසීමට නොහැකි විය හැක.")}</p>

        <div className="settings-links"><button className="text-button" onClick={() => { showSettings(false); openHistory() }}>{tr('Match history')}</button>
          {!pwa.installed && <button className="text-button" onClick={() => { showSettings(false); showInstall(true) }}>{tr('Install app')}</button>}
          <button className="text-button" disabled={action.busy} onClick={() => void action.run(async () => {
            try { await logout() } catch (err) { if (!(err instanceof ApiError && err.status === 401)) notify('Signed out on this device. Server revocation could not be confirmed.') }
            showSettings(false); home()
          })}>{tr('Sign out')}</button></div>
      </Dialog>}
      {profileOpen && player && <Dialog title={tr('Edit profile')} close={() => showProfile(false)} dismissOnBackdrop={false}><ProfileEditor player={player} locked={room?.status === 'IN_PROGRESS'} close={() => showProfile(false)}/></Dialog>}
      {install && <Dialog title={tr('Install OMI')} close={() => showInstall(false)}>
        {pwa.canPrompt && !pwa.appleMobile ? <button className="button primary" onClick={() => void pwa.install().then(() => showInstall(false)).catch(() => notify(sinhala ? "ස්ථාපනය සඳහා බ්‍රවුසර මෙනුව භාවිත කරන්න." : "Use your browser menu to install OMI."))}>{tr('Install on this device')}</button> :
          <InstallGuide appleMobile={pwa.appleMobile}/>}
      </Dialog>}
      {update && <Dialog title={sinhala ? 'ඕමි යාවත්කාලීන කරමුද?' : 'Update OMI?'} close={() => showUpdate(false)}><p>{sinhala ? 'යාවත්කාලීන කිරීමේදී සම්බන්ධය මොහොතකට නැවතේ.' : 'Updating briefly disconnects you from the table.'}</p>
        <button className="button primary" onClick={pwa.activate}>{tr('Update now')}</button>
      </Dialog>}
    </div>
  </MotionConfig></LazyMotion>
}
createRoot(document.getElementById('root')!).render(<App />)
