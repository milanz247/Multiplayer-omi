import {createPortal} from 'react-dom'
import {SlidersHorizontal, Shield, CircleHelp, Info, Accessibility, Download} from 'lucide-react'
import {downloadOffline} from './pwa'
import {BookOpen, Bot, Plus, Trophy, Settings as Gear, ArrowLeft, ChevronRight, Play, KeyRound} from 'lucide-react'
import {Progress} from './Progress'
import {switchLanguage} from './lang'
import {lazy, Suspense} from 'react'
import {Club} from './Club'
import { LeaveMatch } from './LeaveMatch'

import { say } from './garden'
import { SoundSettings } from './ui'
import { tr } from './lang'
import { useState } from 'react'

import { offlineGuest, guest, service } from './api'
import { roomCode, type RoomMode, type Settings } from './protocol'
import { applyRoom, synchronize, useStateSlice } from './state'
import { Avatar, Card, Dialog, ErrorLine, FieldSettings, Icon, NameForm, useAction } from './ui'

const President = lazy(() => import('./president').then(m => ({default:m.President})))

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
  const go=(next:string)=>{setTab(next);window.scrollTo(0,0)}
  const games=['Omi','President']
  const labels=[say('Omi','ඕමි'),say('President / Scum','ප්‍රසිඩන්ට් / ස්කම්')]
  const active=player ?? (network==='offline'?offlineGuest():null)
  const named=!!active?.display_name.trim()
  const profile=player&&<button className="home-player profile-trigger" onClick={()=>go('profile')}><Avatar name={player.display_name} avatarId={player.avatar_id}/><strong>{player.display_name}</strong><ChevronRight size={17}/></button>
  const signin=<div className="home-signin">{invite&&<p>{say('Room','කාමරය')} {invite}</p>}{!named && disabled?<p>{tr('Reconnect to the internet to take a seat.')}</p>:<NameForm action={guest} label={tr('Enter the card room')}/>}</div>
  const loading = <main className="shell loading" role="status">{tr('Loading table…')}</main>
  if(named && tab==='President')return <Suspense fallback={loading}><President initialJoin={false} name={active?.display_name} close={()=>go('games')}/></Suspense>
  return <>
    <main className="hub">
      <section className={'hub-page page-'+tab+' '+(tab==='settings'?'settings-page':'hub-'+tab)} key={tab}>
        {tab==='home'?<>
          <div className="brand-fan" aria-hidden="true"><Card card="JC"/><Card card="KH"/><Card card="AS"/></div>
          <h1>OMI</h1>
          <p className="hub-tag">{say('Sri Lankan card room','ශ්‍රී ලාංකික කාඩ් ක්‍රීඩා')}</p>
          {!named?signin:<>
          {profile}
          {current?<><button className="button primary" onClick={openTable}>{current.game_id?tr('Resume game'):tr('Return to room')}</button>
          {current.status==='IN_PROGRESS'&&current.game_id&&<>
            <button className="text-button" onClick={()=>setLeaveOpen(true)}>{tr('Leave match')}</button>
            {leaveOpen&&<Dialog title={tr('Leave this match?')} close={()=>setLeaveOpen(false)}><LeaveMatch gameId={current.game_id} roomId={current.room_id} onLeave={()=>setLeaveOpen(false)}/></Dialog>}
          </>}</>:<>
          <button className="button primary" disabled={disabled || !player} onClick={()=>setModal('join')}><KeyRound size={20}/>{tr('Join room')}</button>
          <button className="button secondary" onClick={()=>go('games')}><Play size={20}/>{say('Play games','ක්‍රීඩා කරන්න')}</button>
          </>}
          <div className="menu-pair">
            <button className="button secondary" onClick={()=>panel('2')}><Info size={18}/>{say('Credits','නිර්මාණය')}</button>
            <button className="button secondary" onClick={()=>panel('3')}><CircleHelp size={18}/>{say('Help','උදව්')}</button>
          </div>
          </>}
        </>:<>
          <div className="hub-title"><button className="icon-button" aria-label={say('Back','ආපසු')} onClick={()=>go(tab==='ranks'?'profile':games.includes(tab)?'games':'home')}><ArrowLeft/></button>
          <h1>{tab==='settings'?tr('Settings'):tab==='games'?say('Games','ක්‍රීඩා'):tab==='profile'?say('Guest profile','අමුත්තන්ගේ පැතිකඩ'):tab==='ranks'?say('Rankings','ශ්‍රේණි'):labels[games.indexOf(tab)]}</h1></div>
          {tab==='settings'?<>
            <details><summary><SlidersHorizontal/>{say('General','සාමාන්‍ය')}</summary><button className="text-button" onClick={switchLanguage}>{say('සිංහල','English')}</button>{installApp&&<button className="text-button" onClick={installApp}>{tr('Install app')}</button>}</details>
            <SoundSettings grouped/>
            <details><summary><Accessibility/>{say('Accessibility','ප්‍රවේශ්‍යතාව')}</summary><MotionSetting/></details>
            <details><summary><Download/>{say('Offline games','අන්තර්ජාලය නැතිව ක්‍රීඩා')}</summary><OfflineDownload/></details>
            <details><summary><Shield/>{say('Privacy','පෞද්ගලිකත්වය')}</summary><p>{say('This browser remembers your guest name and avatar for offline play.','බ්‍රවුසරය ඔබේ නම හා රූපය නොබැඳි ක්‍රීඩා සඳහා මතක තබා ගනී.')}</p>{player&&<button className="text-button" onClick={openSettings}>{say('Account & sign out','ගිණුම සහ ඉවත් වීම')}</button>}</details>
          </>:!named?signin:tab==='games'?current?<button className="button primary" onClick={openTable}>{tr('Return to room')}</button>:<>
            <div className="game-grid">{games.map((game,i)=><button key={game} aria-label={labels[i]} onClick={()=>go(game)}>
              <span aria-hidden="true"><Card card={game==='Omi'?'AS':'2H'}/><Card card={game==='Omi'?'KH':'3C'}/></span>
              <strong>{labels[i]}</strong><small>{game==='Omi'?'4':'3–10'} {say('players','දෙනෙක්')} · {say('Online + offline','තනිව / සමඟ')}</small></button>)}</div>
          </>:tab==='Omi'?<>
            <button className="button primary" disabled={!player||disabled} onClick={()=>setModal('create')}><Plus/>{tr('Create room')}</button>
            <button className="button secondary" disabled={!player||disabled} onClick={()=>setModal('join')}><KeyRound/>{tr('Join room')}</button>
            <button className="button secondary practice-entry" onClick={openPractice}><Bot/>{say('Practice with bots','බොට් සමඟ පුහුණු වන්න')}</button>
            <button className="button secondary" onClick={()=>panel('1')}><BookOpen/>{say('How to play','සෙල්ලම් කරන හැටි')}</button>
          </>:!player?signin:tab==='ranks'?<Club/>:<>
            <div className="guest-id"><Avatar name={player.display_name} avatarId={player.avatar_id}/><strong>{player.display_name}</strong><small>Guest ID · {player.player_id}</small></div>
            <button className="button primary" onClick={openProfile}>{tr('Edit profile')}</button>
            <Progress/>
            <button className="button secondary" onClick={()=>go('ranks')}><Trophy/>{say('Rankings','ශ්‍රේණි')}</button>
            <button className="button secondary" onClick={history}>{tr('Match history')}</button>
            <button className="text-button" onClick={openSettings}>{say('Account & sign out','ගිණුම සහ ඉවත් වීම')}</button>
          </>}
        </>}
        {info && <Dialog title={[say('Settings','සැකසුම්'),say('How to play','සෙල්ලම් කරන හැටි'),say('Credits','නිර්මාණය'),say('Help','උදව්')][Number(info)]} close={()=>panel('')}>
          {info==='3'? <>
            <p>{say('Join room opens the six-digit Omi code. Keep any leading zeros. For President, open Play games → President and choose Join room.','ඕමි කාමරයට එක්වීමට මුල ඇති බිංදු සමඟ ඉලක්ක හයම දාන්න. ප්‍රසිඩන්ට් සඳහා ක්‍රීඩා කරන්න → ප්‍රසිඩන්ට් තෝරන්න.')}</p>
            <p>{say('For a solo game choose Play games → Omi → Practice with bots. Tap your name to edit your photo or see rankings.','තනිව පුහුණු වීමට ක්‍රීඩා කරන්න → ඕමි → බොට් සමඟ පුහුණු වන්න තෝරන්න. රූපය වෙනස් කිරීමට හෝ ශ්‍රේණි බලන්න නම ඔබන්න.')}</p>
            <p>{say('Lost connection? Reopen on the same device and browser, then resume. Signing out can lose access to your guest profile.','සම්බන්ධතාව බිඳුණොත් එම උපාංගයේ එම බ්‍රවුසරය නැවත විවෘත කරන්න. ඉවත් වුණොත් පැතිකඩට නැවත පිවිසීමට නොහැකි විය හැක.')}</p>
          </> : info==='1'? <>
            <p>{say('Two teams of two play counterclockwise. Each suit ranks A, K, Q, J, 10, 9, 8, 7. Choose 5 or 10 tokens to win. In duo mode two bots fill the table.','දෙදෙනා බැගින් පිල් දෙකක් වාමාවර්තව ක්‍රීඩා කරයි. බල අනුපිළිවෙළ A, K, Q, J, 10, 9, 8, 7. ඉලක්කය ලකුණු 5 හෝ 10යි. දෙදෙනාගේ ක්‍රමයේ බොට් දෙදෙනෙක් එක්වෙති.')}</p>
            <p>{say('The player to the dealer’s right calls trump and leads after everyone receives four more cards. Tap a legal card on your turn. The winner leads next.','බෙදන්නාට දකුණේ ක්‍රීඩකයා තුරුම්පු කියයි. තව කාඩ් හතර බැගින් ලැබුණු පසු ඔහු මුලින්ම දමයි. වාරයේදී සුදුසු කාඩ් එක ඔබන්න. ඊළඟ වටය දිනූ අය අරඹයි.')}</p>
            <p>{say('Share the six-digit code with three friends. Sit opposite your partner. Everyone taps Ready, then the host starts.','යහළුවන් තිදෙනාට අංක හයේ කේතය යවන්න. හවුල්කරු ඉදිරිපස අසුනේ ඉඳිය යුතුයි. සැම දෙනා සූදානම් වූ පසු හිමිකරු තරගය අරඹයි.')}</p>
            <p>{say('Choose trump after the first four cards. Follow the led suit if possible. Otherwise play any card. Highest trump wins, or the highest card of the led suit.','මුල් කාඩ් හතර බලා තුරුම්පු තෝරන්න. මුලින් දැමූ වර්ගය අතේ ඇත්නම් එයම දමන්න. නැත්නම් ඕනෑම කාඩ් එකක් දමන්න. වැඩිම තුරුම්පුව හෝ මුල් වර්ගයේ වැඩිම කාඩ් එක දිනයි.')}</p>
            <p>{say('Win 5–7 tricks for 1 token as trump callers or 2 as defenders. All eight earns 3. A tie carries over.','වට 5–7ක් දිනුවොත් තුරුම්පු කී පිලට ලකුණක් හෝ අනෙක් පිලට දෙකක්. කපෝතියට තුනක්. සම වුණොත් ඊළඟ අතට ගෙන යයි.')}</p>
          </> : <>
            <strong>{say('Developed by','නිර්මාණය කළේ')} Milan Madusanka · December 2026</strong>
            <div className="stars" aria-label="Personal rating">{[1,2,3,4,5].map(n=><button key={n} aria-label={String(n)} onClick={()=>{rate(n);try{localStorage.setItem('omi.rating',String(n))}catch{/* session */}}}>{rating>=n?'★':'☆'}</button>)}</div>
            <small>{say('Your rating stays on this device.','ඔබේ ඇගයීම මේ උපාංගයේ පමණක් තබා ගනී.')}</small>
            <button className="button primary" onClick={async()=>{const url=location.origin;try{if(navigator.share) await navigator.share({title:'OMI',url});else {await navigator.clipboard.writeText(url);report(say('Link copied','සබැඳිය පිටපත් කළා'))}}catch{report(url)}}}>{say('Share game','බෙදාගන්න')}</button>
            {message && <small>{message}</small>}
            <details><summary>{say('Privacy','පෞද්ගලිකත්වය')}</summary>{say('Players see your name, avatar and moves. The server stores guest sessions and match history. Only share room codes with friends.','නම, රූපය සහ ක්‍රීඩා කළ කාඩ් අන් අයට පෙනේ. සේවාදායකය සැසි හා තරග ඉතිහාසය තබා ගනී. කේතය මිතුරන්ට පමණක් දෙන්න.')}</details>
            <details><summary>{say('Play terms','ක්‍රීඩා කොන්දේසි')}</summary>{say('Play fairly. Keep your room code private.','සාධාරණව ක්‍රීඩා කරන්න. කාමර කේතය ආරක්ෂා කරගන්න.')}</details>
          </>}
          <button className="button secondary" onClick={()=>panel('')}>{say('Back','ආපසු')}</button>
        </Dialog>}
      </section>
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
