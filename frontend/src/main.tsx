import { tr, sinhala, switchLanguage } from './lang'
import { lazy, Suspense, useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { LazyMotion, MotionConfig } from 'motion/react'
import { ApiError, explain, logout, rename, service } from './api'
import { Home, Splash } from './home'
import { Lobby } from './lobby'
import * as p from './protocol'
import { usePwa } from './pwa'
import { begin, notify, recent, restart, synchronize, useStateSlice } from './state'
import { Avatar, Dialog, ErrorLine, Icon, NameForm, SoundButton, SoundSettings, useAction } from './ui'
import { listenForSoundGesture } from './sound'
import './style.css'

const motionFeatures = () => import('motion/react').then(mod => mod.domMax)

const PracticePage = lazy(() => import('./practice').then(mod => ({ default: mod.PracticePage })))
const Table = lazy(() => import('./table').then(mod => ({ default: mod.Table })))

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
  const [intro, setIntro] = useState(() => location.pathname === '/' && !matchMedia('(prefers-reduced-motion: reduce)').matches)
  useEffect(() => {
    if (!intro) return
    const timer = setTimeout(() => setIntro(false), 1150)
    return () => clearTimeout(timer)
  }, [intro])
  const ready = useStateSlice(s => s.ready)
  const player = useStateSlice(s => s.player)
  const network = useStateSlice(s => s.network)
  const room = useStateSlice(s => s.room)
  const game = useStateSlice(s => s.game)
  const notice = useStateSlice(s => s.notice)
  const [settings, showSettings] = useState(false)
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
  if (!ready || intro) return <LazyMotion features={motionFeatures}><MotionConfig reducedMotion="user"><Splash /></MotionConfig></LazyMotion>
  const table = path === '/table' && !!player
  const historyPath = /^\/history(?:\/([0-9a-f-]{36}))?$/.exec(path)
  const practice = path === '/practice' && !room
  const playing = room?.status === 'IN_PROGRESS' || practice
  const tableScene = (table && !!game) || practice
  const home = () => go('/')
  const openTable = () => go('/table')
  const openHistory = (id?: string) => go(id ? '/history/' + id : '/history')
  return <LazyMotion features={motionFeatures}><MotionConfig reducedMotion="user">
    <div className={`app ${tableScene && playing ? 'has-game' : ''}`}>
      {!tableScene && <header className="site-header"><div className="shell header-inner">
        <button className="logo-button" onClick={home} aria-label="Omi home"><img className="home-icon" src="/icons/omi-192.png" alt="" />{sinhala ? "මුල් පිටුව" : "Home"}</button>
        <div className="header-actions">
          {!table && <button className="language-switch" onClick={switchLanguage} lang={sinhala ? 'en' : 'si'}>{sinhala ? 'English' : 'සිංහල'}</button>}
          {player && <>
            <span className={`connection connection-${network}`} role="status"><i />{network === 'online' ? tr('Connected') : network === 'offline' ? tr('Offline') : network === 'replaced' ? tr('Session moved') : tr('Connecting')}</span>
            {(!table || !playing) && <button className="text-button history-nav" onClick={() => openHistory()}>{tr('History')}</button>}
            <button className="settings-button" onClick={() => showSettings(true)} aria-label={tr('Settings')}><Avatar name={player.display_name} /><Icon name="settings" /></button>
          </>}
          <SoundButton />
          {!pwa.installed && !playing && (table || historyPath) && <button className="text-button install-nav" onClick={() => showInstall(true)}>{tr('Install app')}</button>}
        </div>
      </div></header>}
      {!tableScene && network === 'offline' && <div className="connection-banner" role="status">{tr('You’re offline. Live multiplayer needs an internet connection.')}</div>}
      {!tableScene && network === 'replaced' && <div className="connection-banner" role="status">This seat is active in another tab. <button className="text-button" onClick={restart}>{tr('Reconnect here')}</button></div>}
      {notice && <div className="connection-banner" role="status">{notice} <button className="text-button" onClick={() => notify('')}>{tr('Dismiss')}</button></div>}
      {pwa.update && <div className="update-banner">
        <button className="text-button" onClick={() => playing ? showUpdate(true) : pwa.activate()}>{tr('Update available')}</button>
      </div>}
      {practice ? <Suspense fallback={<main className="shell loading" role="status">{tr('Loading table…')}</main>}><PracticePage home={home} name={player?.display_name} /></Suspense> : table && room ? room.game_id ?
        game ? <Suspense fallback={<main className="shell loading" role="status">{tr('Loading table…')}</main>}><Table key={game.game_id} room={room} game={game} home={home} history={() => openHistory(game.game_id)} /></Suspense> :
          <main className="shell loading"><p role="status">{tr('Restoring the table…')}</p><button className="button secondary" onClick={() => void action.run(synchronize)}>{tr('Retry')}</button><ErrorLine error={action.error} /></main>
        : <Lobby key={room.room_id} room={room} home={home} />
        : historyPath && player ? <MatchHistory key={path} id={historyPath[1]} back={room ? openTable : home} open={openHistory} />
          : <Home key={player?.player_id ?? 'guest'} invite={invite} openTable={openTable} openPractice={()=>go('/practice')} installApp={pwa.installed ? undefined : () => showInstall(true)} />}
      {settings && player && <Dialog title={tr('Player settings')} close={() => showSettings(false)}>
        <NameForm initial={player.display_name} action={async name => { await rename(name); showSettings(false) }} label={tr('Save display name')} />
        <SoundSettings />
        <div className="settings-links"><button className="text-button" onClick={() => { showSettings(false); openHistory() }}>{tr('Match history')}</button>
          {!pwa.installed && <button className="text-button" onClick={() => { showSettings(false); showInstall(true) }}>{tr('Install app')}</button>}
          <button className="text-button" disabled={action.busy} onClick={() => void action.run(async () => {
            try { await logout() } catch (err) { if (!(err instanceof ApiError && err.status === 401)) notify('Signed out on this device. Server revocation could not be confirmed.') }
            showSettings(false); home()
          })}>{tr('Sign out')}</button></div>
      </Dialog>}
      {install && <Dialog title={tr('Install OMI')} close={() => showInstall(false)}>
        {pwa.canPrompt ? <button className="button primary" onClick={() => void pwa.install().then(() => showInstall(false)).catch(() => notify(sinhala ? "ස්ථාපනය සඳහා බ්‍රවුසර මෙනුව භාවිත කරන්න." : "Use your browser menu to install OMI."))}>{tr('Install on this device')}</button> :
          <><p>{sinhala ? 'Android බ්‍රවුසරයේ මෙනුවෙන් Install app හෝ Add to Home screen තෝරන්න.' : 'On Android, open your browser menu and choose Install app or Add to Home screen when available.'}</p>
            <p>{sinhala ? 'iPhone එකේ Safari හරහා ඕමි විවෘත කර Share ඔබා Add to Home Screen තෝරන්න.' : 'On iPhone, open OMI in Safari, tap Share, then choose Add to Home Screen.'}</p></>}
      </Dialog>}
      {update && <Dialog title={sinhala ? 'ඕමි යාවත්කාලීන කරමුද?' : 'Update OMI?'} close={() => showUpdate(false)}><p>{sinhala ? 'යාවත්කාලීන කිරීමේදී සම්බන්ධය මොහොතකට නැවතේ.' : 'Updating briefly disconnects you from the table.'}</p>
        <button className="button primary" onClick={pwa.activate}>{tr('Update now')}</button>
      </Dialog>}
    </div>
  </MotionConfig></LazyMotion>
}
createRoot(document.getElementById('root')!).render(<App />)
