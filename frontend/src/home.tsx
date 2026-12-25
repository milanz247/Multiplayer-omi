import {Extra} from './Extra'
import {Social} from './Social'
import {Club} from './Club'
import { LeaveMatch } from './LeaveMatch'
import { Higanna } from "./higanna"
import { say } from './garden'
import { SoundSettings } from './ui'
import { tr } from './lang'
import { useState } from 'react'
import { m } from 'motion/react'
import { guest, service } from './api'
import { roomCode, type RoomMode, type Settings } from './protocol'
import { applyRoom, synchronize, useStateSlice } from './state'
import { Avatar, Card, Dialog, ErrorLine, FieldSettings, Icon, NameForm, useAction } from './ui'

const defaults: Settings = { target_tokens: 10, tie_bonus: 'accumulate' }

export function Splash() {
  return <div className="splash" role="status" aria-label={say('Loading OMI','ඕමි විවෘත වෙමින්')}>
    <div className="splash-content">
      <img className="brand-seal" src="/icons/omi.svg" alt="" width="100" height="100" />
      <strong>OMI</strong><span className="intro-line"/>
    </div>
  </div>
}
export function Home({ invite, openTable, openPractice, installApp, openProfile, openSettings }: { openSettings?: () => void; invite: string; openTable: () => void; openPractice?: () => void; installApp?: () => void; openProfile?: () => void }) {
  const [info, panel] = useState('')
  const [message, report] = useState('')
  const [rating, rate] = useState(() => { try { return Number(localStorage.getItem('omi.rating')) || 0 } catch { return 0 } })
  const player = useStateSlice(s => s.player)
  const current = useStateSlice(s => s.room)
  const network = useStateSlice(s => s.network)
  const [modal, setModal] = useState<'create' | 'join' | null>(player && invite && !current ? 'join' : null)
  const disabled = network === 'offline' || network === 'replaced'
  const [leaveOpen,setLeaveOpen]=useState(false)
  const [higanna, openHiganna] = useState(false)
  const [extra,showExtra]=useState(false)
  if(extra)return <Extra close={()=>showExtra(false)}/>
  if (higanna) return <Higanna name={player?.display_name} close={()=>openHiganna(false)} />
  return <>
    <m.main className="home shell" initial={false} animate={{ opacity: 1, y: 0 }} transition={{ duration: .23 }}>
      <section className="home-panel">
        <div className="home-heading">
          <div>
            <h1>OMI</h1><div className="suit-rule" aria-hidden="true">♣ <i>♦ ♥</i> ♠</div>
            <p className="home-subtitle"><span lang="si">ඕමි</span> · {say('Sri Lankan card game','ශ්‍රී ලාංකික කාඩ් ක්‍රීඩාව')}</p>
            {player && (openProfile ? <button type="button" className="home-player profile-trigger" aria-label={tr("Edit profile")} onClick={openProfile}><Avatar name={player.display_name} avatarId={player.avatar_id} /><strong>{player.display_name}</strong><Icon name="chevron"/></button> : <div className="home-player"><Avatar name={player.display_name} avatarId={player.avatar_id} /><strong>{player.display_name}</strong></div>)}
          </div>
          <m.div className="menu-deck" aria-hidden="true" initial={false} animate={{ rotate: 0, scale: 1 }}
            transition={{ type: 'spring', stiffness: 190, damping: 22 }}>
            <Card card="JC" /><Card card="KH" /><Card card="AS" />
          </m.div>
        </div>
        {player ? <div className="home-actions">
          {current && <button className="button primary full" onClick={openTable}>{current.game_id ? tr('Resume game') : tr('Return to room')} <span aria-hidden="true">→</span></button>}
          {current?.status==='IN_PROGRESS'&&current.game_id&&<>
            <button className="text-button" disabled={disabled} onClick={()=>setLeaveOpen(true)}>{tr('Leave match')}</button>
            {leaveOpen&&<Dialog title={tr('Leave this match?')} close={()=>setLeaveOpen(false)}>
              <LeaveMatch gameId={current.game_id} roomId={current.room_id} onLeave={()=>setLeaveOpen(false)}/>
            </Dialog>}
          </>}
          {!current && <div className="home-online-menu">
            <button className="button primary full menu-action" aria-label={tr('Create room')} disabled={disabled} onClick={() => setModal('create')}><Icon name="plus"/><span>{tr('Create room')}<small>{say('Invite friends to your table','යහළුවන් සමඟ ඔන්ලයින්')}</small></span><Icon name="chevron"/></button>
            <button className="button secondary full menu-action" aria-label={tr('Join room')} disabled={disabled} onClick={() => setModal('join')}><Icon name="users"/><span>{tr('Join room')}<small>{say('Enter a room code','කාමර කේතය ඇතුළත් කරන්න')}</small></span><Icon name="chevron"/></button>
          </div>}
        </div> : <div className="home-signin">
          {invite && <p className="invite-note">You’re invited to room <strong>{invite}</strong>.</p>}
          {disabled ? <p>{tr('Reconnect to the internet to take a seat.')}</p> : <NameForm action={guest} label={tr('Enter the card room')} />}
        </div>}
        {player&&!current&&<button className="button secondary full" onClick={()=>showExtra(true)}>304 · 29 · 28 · Bluff · Eights · Rummy</button>}
        {player&&!current&&<Social open={openTable}/>}
        {player&&!current&&<Club me={player.player_id} open={openTable}/>}
        {openPractice && !current && <button className="button practice-entry full menu-action" aria-label={say("Test Play · Practice with bots","පුහුණු තරගය · බොට්ලා 3ක් සමඟ")} onClick={openPractice}><Icon name="play"/><span>{say('Practice with bots','පුහුණු තරගය')}<small>{say('Play a hand offline','අන්තර්ජාලය නැතිවත් සෙල්ලම් කරන්න')}</small></span><Icon name="chevron"/></button>}
        {!current && <button className="button secondary full menu-action" onClick={()=>openHiganna(true)}><Icon name="users"/><span>{say("Higanna","හිඟන්නා")}<small>{say("3–10 players · Online or offline","3–10 දෙනෙක් · තනිව හෝ යාළුවන් සමඟ")}</small></span><Icon name="chevron"/></button>}
        {installApp && <button type="button" className="phone-install" onClick={installApp}>
          <Icon name="download" />{say('Install OMI','ඕමි ස්ථාපනය කරන්න')}
        </button>}
        <nav className="garden-links">{[say('Settings','සැකසුම්'),say('Help','උදව්'),say('Credits','නිර්මාණය')].map((label,i)=><button className="button secondary" key={label} onClick={()=>i === 0 && openSettings ? openSettings() : panel(String(i))}><Icon name={(['settings','help','info'] as const)[i]}/>{label}</button>)}</nav>
        {info && <Dialog title={[say('Settings','සැකසුම්'),say('How to play','සෙල්ලම් කරන හැටි'),say('Credits','නිර්මාණය')][Number(info)]} close={()=>panel('')}>
          {info==='0'? <SoundSettings /> : info==='1'? <>
            <p>{say('Share the six-digit code with three friends. Sit opposite your partner. Everyone taps Ready, then the host starts.','යහළුවන් තිදෙනාට අංක හයේ කේතය යවන්න. හවුල්කරු ඉදිරිපස අසුනේ ඉඳිය යුතුයි. සැම දෙනා සූදානම් වූ පසු හිමිකරු තරගය අරඹයි.')}</p>
            <p>{say('Choose trump after the first four cards. Follow the led suit if possible. Otherwise play any card. Highest trump wins, or the highest card of the led suit.','මුල් කාඩ් හතර බලා තුරුම්පු තෝරන්න. මුලින් දැමූ වර්ගය අතේ ඇත්නම් එයම දමන්න. නැත්නම් ඕනෑම කාඩ් එකක් දමන්න. වැඩිම තුරුම්පුව හෝ මුල් වර්ගයේ වැඩිම කාඩ් එක දිනයි.')}</p>
            <p>{say('Win 5–7 tricks for 1 token as trump callers or 2 as defenders. All eight earns 3. A tie carries over.','වට 5–7ක් දිනුවොත් තුරුම්පු කී පිලට ලකුණක් හෝ අනෙක් පිලට දෙකක්. කපෝතියට තුනක්. සම වුණොත් ඊළඟ අතට ගෙන යයි.')}</p>
          </> : <>
            <strong>OMI · Milan Madusanka</strong><p>React · Motion · Go · MySQL</p>
            <div className="stars" aria-label="Personal rating">{[1,2,3,4,5].map(n=><button key={n} aria-label={String(n)} onClick={()=>{rate(n);try{localStorage.setItem('omi.rating',String(n))}catch{/* session */}}}>{rating>=n?'★':'☆'}</button>)}</div>
            <small>{say('Your rating stays on this device.','ඔබේ ඇගයීම මේ උපාංගයේ පමණක් තබා ගනී.')}</small>
            <button className="button primary" onClick={async()=>{const url=location.origin;try{if(navigator.share) await navigator.share({title:'OMI',url});else {await navigator.clipboard.writeText(url);report(say('Link copied','සබැඳිය පිටපත් කළා'))}}catch{report(url)}}}>{say('Share game','බෙදාගන්න')}</button>
            {message && <small>{message}</small>}
            <details><summary>{say('Privacy','පෞද්ගලිකත්වය')}</summary>{say('Players see your name and moves. The server stores guest sessions and match history. Only share room codes with friends.','නම සහ ක්‍රීඩා කළ කාඩ් අන් අයට පෙනේ. සේවාදායකය සැසි හා තරග ඉතිහාසය තබා ගනී. කේතය මිතුරන්ට පමණක් දෙන්න.')}</details>
            <details><summary>{say('Play terms','ක්‍රීඩා කොන්දේසි')}</summary>{say('Play fairly. Leaving an active match ends it for everyone.','සාධාරණව ක්‍රීඩා කරන්න. අතරමඟ ඉවත් වුණොත් සියල්ලන්ට තරගය අවසන් වේ.')}</details>
          </>}
          <button className="button secondary" onClick={()=>panel('')}>{say('Back','ආපසු')}</button>
        </Dialog>}
      </section>
    </m.main>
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
