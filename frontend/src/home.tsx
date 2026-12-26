import {createPortal} from 'react-dom'
import {SlidersHorizontal, Shield, CircleHelp, Info, Accessibility, Download, RotateCcw} from 'lucide-react'
import {downloadOffline} from './pwa'
import {House, Layers, Users, Trophy, CircleUser, Settings as Gear, ArrowLeft, ChevronRight, Play, KeyRound} from 'lucide-react'
import {Progress} from './Progress'
import {saved} from './offline'
import {switchLanguage} from './lang'
import {lazy, Suspense} from 'react'
import {InviteBadge,Social} from './Social'
import {Club} from './Club'
import { LeaveMatch } from './LeaveMatch'

import { say } from './garden'
import { SoundSettings } from './ui'
import { tr } from './lang'
import { useState } from 'react'

import { guest, service } from './api'
import { roomCode, type RoomMode, type Settings } from './protocol'
import { applyRoom, synchronize, useStateSlice } from './state'
import { Avatar, Card, Dialog, ErrorLine, FieldSettings, Icon, NameForm, useAction } from './ui'

const Higanna = lazy(() => import('./higanna').then(m => ({default:m.Higanna})))
const Extra = lazy(() => import('./Extra').then(m => ({default:m.Extra})))

function OfflineDownload(){
  const [state,setState]=useState<'idle'|'saving'|'saved'|'failed'>('idle')
  if(!import.meta.env.PROD||!('serviceWorker' in navigator))return null
  return <button className="text-button" disabled={state==='saving'||state==='saved'} onClick={()=>{
    setState('saving')
    void downloadOffline().then(()=>setState('saved'),()=>setState('failed'))
  }}>{state==='saved'?say('Ready offline','අන්තර්ජාලය නැතුව සෙල්ලම් කරන්න සූදානම්'):state==='saving'?say('Downloading…','බාගත වෙමින්…'):state==='failed'?say('Download failed · Retry','බාගත වුණේ නැහැ · නැවත උත්සාහ කරන්න'):say('Download for offline play','අන්තර්ජාලය නැතුව සෙල්ලම් කරන්න බාගන්න')}</button>
}

function MotionSetting(){
  const [less,change]=useState(document.documentElement.dataset.motion==='reduce')
  return <label className="toggle-row">{say('Reduce motion','චලන අඩු කරන්න')}<input type="checkbox" checked={less} onChange={e=>{
    const on=e.target.checked
    change(on)
    document.documentElement.dataset.motion=on?'reduce':''
    try{localStorage.setItem('omi.motion',on?'reduce':'')}catch{/* session only */}
    window.dispatchEvent(new Event('omi-motion'))
  }}/></label>
}

const defaults: Settings = { target_tokens: 10, tie_bonus: 'accumulate' }

export function Splash() {
  return <div className="splash" role="status" aria-label={say('Loading OMI','ඕමි විවෘත වෙමින්')}>
    <div className="splash-content">
      <img className="brand-seal" src="/icons/omi.svg" alt="" width="100" height="100" />
      <strong>OMI</strong><span className="intro-line"/>
    </div>
  </div>
}
export function Home({ tools, invite, openTable, openPractice, installApp, openProfile, openSettings, history }: { tools?:HTMLElement|null; history?:()=>void; openSettings?: () => void; invite: string; openTable: () => void; openPractice?: () => void; installApp?: () => void; openProfile?: () => void }) {
  const [info, panel] = useState('')
  const [message, report] = useState('')
  const [rating, rate] = useState(() => { try { return Number(localStorage.getItem('omi.rating')) || 0 } catch { return 0 } })
  const player = useStateSlice(s => s.player)
  const current = useStateSlice(s => s.room)
  const network = useStateSlice(s => s.network)
  const [modal, setModal] = useState<'create' | 'join' | null>(player && invite && !current ? 'join' : null)
  const disabled = network === 'offline' || network === 'replaced'
  const [leaveOpen,setLeaveOpen]=useState(false)
  const [tab,setTab]=useState('home')
  const [joining,join]=useState(false)
  const go=(next:string)=>{setTab(next);window.scrollTo(0,0)}
  const games=['Omi','Higanna','304','29','28','Bluff','Crazy Eights','Rummy']
  const labels=[say('Omi','ඕමි'),say('Higanna','හිඟන්නා'),...games.slice(2)]
  const tabs=[say('Home','මුල් පිටුව'),say('Games','ක්‍රීඩා'),say('Friends','මිතුරන්'),say('Rankings','ශ්‍රේණි'),say('Profile','පැතිකඩ')]
  const keys=['home','games','friends','ranks','profile']
  const profile=player&&<button className="home-player profile-trigger" onClick={openProfile}><Avatar name={player.display_name} avatarId={player.avatar_id}/><strong>{player.display_name}</strong><ChevronRight size={17}/></button>
  const signin=<div className="home-signin">{invite&&<p>{say('Room','කාමරය')} {invite}</p>}{disabled?<p>{tr('Reconnect to the internet to take a seat.')}</p>:<NameForm action={guest} label={tr('Enter the card room')}/>}</div>
  const library=(inviteOnly=false)=>{join(inviteOnly);go('games')}
  const loading = <main className="shell loading" role="status">{tr('Loading table…')}</main>
  if(tab==='Higanna')return <Suspense fallback={loading}><Higanna initialJoin={joining} name={player?.display_name} close={()=>go('games')}/></Suspense>
  if(games.indexOf(tab)>1&&player)return <Suspense fallback={loading}><Extra initial={tab} joinOnly={joining} close={()=>go('games')}/></Suspense>
  return <>
    <main className="hub">
      <section className={'hub-page page-'+tab+' '+(tab==='settings'?'settings-page':'hub-'+tab)} key={tab}>
        {tab==='home'?<>
          <div className="brand-fan" aria-hidden="true"><Card card="JC"/><Card card="KH"/><Card card="AS"/></div>
          <h1>OMI</h1>
          <p className="hub-tag">{say('Sri Lankan card room','ශ්‍රී ලාංකික කාඩ් ක්‍රීඩා')}</p>
          {player?<>{profile}<Progress compact/></>:signin}
          {current?<><button className="button primary" onClick={openTable}>{current.game_id?tr('Resume game'):tr('Return to room')}</button>
          {current.status==='IN_PROGRESS'&&current.game_id&&<>
            <button className="text-button" onClick={()=>setLeaveOpen(true)}>{tr('Leave match')}</button>
            {leaveOpen&&<Dialog title={tr('Leave this match?')} close={()=>setLeaveOpen(false)}><LeaveMatch gameId={current.game_id} roomId={current.room_id} onLeave={()=>setLeaveOpen(false)}/></Dialog>}
          </>}</>:<>
          <button className="button primary hub-play" onClick={()=>library()}><Play size={20} fill="currentColor"/>{say('Play games','ක්‍රීඩා කරන්න')}</button>
          {player?<button className="button secondary" onClick={()=>library(true)}><KeyRound size={19}/>{say('Join room','කාමරයකට එක්වන්න')}</button>:<button className="text-button practice-entry" aria-label={say('Test Play · Practice with bots','පුහුණු තරගය')} onClick={openPractice}>{say('Practice with bots','පුහුණු තරගය')}</button>}
          {((player&&saved('practice'))||saved('higanna'))?<section className="continue-list"><strong>{say('Continue playing','දිගටම සෙල්ලම් කරන්න')}</strong>
          {player&&!!saved('practice')&&<button className="text-button" onClick={openPractice}><RotateCcw size={17}/>{say('Resume Omi practice','ඕමි පුහුණුව දිගටම')}</button>}
          {!!saved('higanna')&&<button className="text-button" onClick={()=>{join(false);go('Higanna')}} ><RotateCcw size={17}/>{say('Resume Higanna','හිඟන්නා දිගටම')}</button>}
          </section>:null}
          </>}
        </>:<>
          <div className="hub-title"><button className="icon-button" aria-label={say('Back','ආපසු')} onClick={()=>go(games.includes(tab)?'games':'home')}><ArrowLeft/></button>
          <h1>{tab==='settings'?tr('Settings'):tab==='games'&&joining?say('Join room','කාමරයකට එක්වන්න'):tabs[keys.indexOf(tab)]??labels[games.indexOf(tab)]}</h1></div>
          {tab==='settings'?<>
            <details><summary><SlidersHorizontal/>{say('General','සාමාන්‍ය')}</summary><button className="text-button" onClick={switchLanguage}>{say('සිංහල','English')}</button>{installApp&&<button className="text-button" onClick={installApp}>{tr('Install app')}</button>}</details>
            <SoundSettings grouped/>
            <details><summary><Accessibility/>{say('Accessibility','ප්‍රවේශ්‍යතාව')}</summary><MotionSetting/></details>
            <details><summary><Download/>{say('Offline games','අන්තර්ජාලය නැතිව ක්‍රීඩා')}</summary><OfflineDownload/></details>
            <details><summary><Shield/>{say('Privacy','පෞද්ගලිකත්වය')}</summary><button className="text-button" onClick={()=>go('friends')}>{say('Mute or block players','මිතුරන් නිහඬ හෝ අවහිර කරන්න')}</button>{player&&<button className="text-button" onClick={openSettings}>{say('Account & sign out','ගිණුම සහ ඉවත් වීම')}</button>}</details>
            <button className="hub-link" onClick={()=>library()}><CircleHelp/>{say('Help · Choose a game for its rules','උදව් · නීති බලන්න ක්‍රීඩාව තෝරන්න')}</button>
            <button className="hub-link" onClick={()=>panel('2')}><Info/>{say('About OMI','OMI ගැන')}</button>
          </>:tab==='games'?current?<button className="button primary" onClick={openTable}>{tr('Return to room')}</button>:<>
            {joining&&<small>{say('Choose the game on your invitation','ඇරයුමේ ඇති ක්‍රීඩාව තෝරන්න')}</small>}
            <div className="game-grid">{games.map((game,i)=><button key={game} aria-label={labels[i]} onClick={()=>game==='Omi'&&joining&&player?setModal('join'):go(game)}>
              <span aria-hidden="true"><Card card={['AS','2H','JC','9D','JS','QC','8H','7S'][i]}/><Card card={['KH','3C','9H','JH','9C','QS','8S','8S'][i]}/></span>
              <strong>{labels[i]}</strong><small>{['4','3–10','4','4','4','3–8','2–6','2–6'][i]} {say('players','දෙනෙක්')} · {i<2?say('Online + offline','තනිව / සමඟ'):say('Online','ඔන්ලයින්')}</small></button>)}</div>
          </>:tab==='Omi'?<>
            {player?<><button className="button primary" disabled={disabled} onClick={()=>setModal('create')}>{tr('Create room')}</button>
            <button className="button secondary" disabled={disabled} onClick={()=>setModal('join')}>{tr('Join room')}</button>
            <Club me={player.player_id} open={openTable} play/></>:signin}
            <button className="button secondary practice-entry" onClick={openPractice}>{say('Practice with bots','පුහුණු තරගය')}</button>
            <button className="text-button" onClick={()=>panel('1')}>{say('How to play','සෙල්ලම් කරන හැටි')}</button>
          </>:!player?signin:tab==='friends'?<Social inline open={openTable}/>:tab==='ranks'?<Club me={player.player_id} open={openTable}/>:<>
            {profile}<Progress/><button className="button secondary" onClick={history}>{tr('Match history')}</button>
            <button className="text-button" onClick={openSettings}>{say('Account & sign out','ගිණුම සහ ඉවත් වීම')}</button>
          </>}
        </>}
        {info && <Dialog title={[say('Settings','සැකසුම්'),say('How to play','සෙල්ලම් කරන හැටි'),say('Credits','නිර්මාණය')][Number(info)]} close={()=>panel('')}>
          {info==='0'? <SoundSettings /> : info==='1'? <>
            <p>{say('Share the six-digit code with three friends. Sit opposite your partner. Everyone taps Ready, then the host starts.','යහළුවන් තිදෙනාට අංක හයේ කේතය යවන්න. හවුල්කරු ඉදිරිපස අසුනේ ඉඳිය යුතුයි. සැම දෙනා සූදානම් වූ පසු හිමිකරු තරගය අරඹයි.')}</p>
            <p>{say('Choose trump after the first four cards. Follow the led suit if possible. Otherwise play any card. Highest trump wins, or the highest card of the led suit.','මුල් කාඩ් හතර බලා තුරුම්පු තෝරන්න. මුලින් දැමූ වර්ගය අතේ ඇත්නම් එයම දමන්න. නැත්නම් ඕනෑම කාඩ් එකක් දමන්න. වැඩිම තුරුම්පුව හෝ මුල් වර්ගයේ වැඩිම කාඩ් එක දිනයි.')}</p>
            <p>{say('Win 5–7 tricks for 1 token as trump callers or 2 as defenders. All eight earns 3. A tie carries over.','වට 5–7ක් දිනුවොත් තුරුම්පු කී පිලට ලකුණක් හෝ අනෙක් පිලට දෙකක්. කපෝතියට තුනක්. සම වුණොත් ඊළඟ අතට ගෙන යයි.')}</p>
          </> : <>
            <strong>OMI · Milan Madusanka</strong>
            <div className="stars" aria-label="Personal rating">{[1,2,3,4,5].map(n=><button key={n} aria-label={String(n)} onClick={()=>{rate(n);try{localStorage.setItem('omi.rating',String(n))}catch{/* session */}}}>{rating>=n?'★':'☆'}</button>)}</div>
            <small>{say('Your rating stays on this device.','ඔබේ ඇගයීම මේ උපාංගයේ පමණක් තබා ගනී.')}</small>
            <button className="button primary" onClick={async()=>{const url=location.origin;try{if(navigator.share) await navigator.share({title:'OMI',url});else {await navigator.clipboard.writeText(url);report(say('Link copied','සබැඳිය පිටපත් කළා'))}}catch{report(url)}}}>{say('Share game','බෙදාගන්න')}</button>
            {message && <small>{message}</small>}
            <details><summary>{say('Privacy','පෞද්ගලිකත්වය')}</summary>{say('Players see your name and moves. The server stores guest sessions and match history. Only share room codes with friends.','නම සහ ක්‍රීඩා කළ කාඩ් අන් අයට පෙනේ. සේවාදායකය සැසි හා තරග ඉතිහාසය තබා ගනී. කේතය මිතුරන්ට පමණක් දෙන්න.')}</details>
            <details><summary>{say('Play terms','ක්‍රීඩා කොන්දේසි')}</summary>{say('Play fairly. Keep your room code private.','සාධාරණව ක්‍රීඩා කරන්න. කාමර කේතය ආරක්ෂා කරගන්න.')}</details>
          </>}
          <button className="button secondary" onClick={()=>panel('')}>{say('Back','ආපසු')}</button>
        </Dialog>}
      </section>
      <nav className="hub-tabs">{[House,Layers,Users,Trophy,CircleUser].map((Symbol,i)=><button key={keys[i]} aria-current={tab===keys[i]?'page':undefined} onClick={()=>i===1?library():go(keys[i])}><Symbol size={21}/>{tabs[i]}{player&&i===2&&tab==="home"&&<InviteBadge/>}</button>)}</nav>
      {tools&&tab!=='settings'&&createPortal(<button className="hub-settings icon-button" aria-label={tr('Settings')} onClick={()=>go('settings')}><Gear size={20}/></button>,tools)}
    </main>
    {modal && player && <RoomDialog mode={modal} invite={invite} close={() => setModal(null)} joined={openTable} />}
  </>
}
export function RoomDialog({ mode, invite, close, joined }: { mode: 'create' | 'join'; invite: string; close: () => void; joined: () => void }) {
  const [settings, setSettings] = useState(defaults)
  const [roomType, setRoomType] = useState<RoomMode>('classic')
  const [code, setCode] = useState(invite)
  const { busy, error, run } = useAction()
  const valid = roomCode.safeParse(code).success
  return <Dialog title={mode === 'join' ? tr('Join a room') : tr('Create a room')} close={close}>
    <form className="form room-setup-form" onSubmit={e => {
      e.preventDefault()
      void run(async () => {
        const result = mode === 'join' ? await service.join(code) : await service.create(settings, roomType)
        if (result.room) applyRoom(result.room, true)
        else await synchronize()
        close()
        joined()
      })
    }}>
      {mode === 'create' ? <>
        <div className="room-mode" role="group" aria-label={say('Room type','කාමර වර්ගය')}>
          <div className="room-mode-options">
            <button type="button" className="room-mode-choice" aria-pressed={roomType==='classic'} onClick={()=>setRoomType('classic')}>
              <Icon name="users"/><strong>{say('4 Players','ක්‍රීඩකයන් 4ක්')}</strong><small>{say('Invite 3 friends','යහළුවන් 3ක්')}</small>
            </button>
            <button type="button" className="room-mode-choice" aria-pressed={roomType==='duo'} onClick={()=>setRoomType('duo')}>
              <Icon name="user"/><strong>{say('2 + 2 Bots','2ක් + බොට්ලා 2ක්')}</strong><small>{say('Invite 1 friend','එක් යහළුවෙක්')}</small>
            </button>
          </div>
          <div className="room-teams" aria-hidden="true">{[0,1].map(team=><div key={team} className="room-team"><span>{tr('Team')} {team===0?'A':'B'}</span><div><span><Icon name="user"/></span><span>{roomType==='duo'?<span className="mode-bot-label">BOT</span>:<Icon name="user"/>}</span></div></div>)}</div>
        </div>
        <FieldSettings value={settings} change={setSettings} />
      </> :
        <label className="field">{tr('Six-digit room code')}<input className="code-input" inputMode="numeric"
          autoComplete="off" required pattern="[0-9]{6}" value={code} placeholder="000000"
          onChange={e => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))} /></label>}
      <ErrorLine error={error} />
      <button className="button primary full" disabled={busy || (mode === 'join' && !valid)}>{busy ? tr('Please wait…') : mode === 'join' ? tr('Join room') : tr('Create room')}</button>
    </form>
  </Dialog>
}
