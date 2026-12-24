import { say } from './garden'
import { SoundSettings } from './ui'
import { tr } from './lang'
import { useState } from 'react'
import { m } from 'motion/react'
import { guest, service } from './api'
import { roomCode, type Settings } from './protocol'
import { applyRoom, synchronize, useStateSlice } from './state'
import { Avatar, Card, Dialog, ErrorLine, FieldSettings, Mark, NameForm, useAction } from './ui'

const defaults: Settings = { target_tokens: 10, tie_bonus: 'accumulate' }

export function Splash() {
  return <div className="splash" role="status" aria-label="Restoring your table">
    <m.div initial={{ opacity: 0, scale: .86 }} animate={{ opacity: 1, scale: 1 }} className="splash-content">
      <div className="splash-cards"><Card /><Card card="AS" /></div><Mark />
    </m.div>
  </div>
}
export function Home({ invite, openTable, openPractice }: { invite: string; openTable: () => void; openPractice?: () => void }) {
  const [info, panel] = useState('')
  const [message, report] = useState('')
  const [rating, rate] = useState(() => { try { return Number(localStorage.getItem('omi.rating')) || 0 } catch { return 0 } })
  const player = useStateSlice(s => s.player)
  const current = useStateSlice(s => s.room)
  const network = useStateSlice(s => s.network)
  const [modal, setModal] = useState<'create' | 'join' | null>(player && invite && !current ? 'join' : null)
  const disabled = network === 'offline' || network === 'replaced'
  return <>
    <m.main className="home shell" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: .23 }}>
      <section className="home-panel">
        <div className="home-heading">
          <div>
            <h1>{player ? tr('Play Omi') : tr('Welcome to Omi')}</h1>
            {player && <div className="home-player"><Avatar name={player.display_name} /><strong>{player.display_name}</strong></div>}
          </div>
          <m.div className="menu-deck" aria-hidden="true" initial={{ rotate: 8, scale: .91 }} animate={{ rotate: 0, scale: 1 }}
            transition={{ type: 'spring', stiffness: 190, damping: 22 }}>
            <Card /><Card card="AH" /><Card card="AS" />
          </m.div>
        </div>
        {player ? <div className="home-actions">
          {current && <button className="button primary full" onClick={openTable}>{current.game_id ? tr('Resume game') : tr('Return to room')} <span aria-hidden="true">→</span></button>}
          <div className="action-row">
            <button className={`button ${current ? 'secondary' : 'primary'}`} disabled={disabled || !!current} onClick={() => setModal('create')}>{tr('Create room')}</button>
            <button className="button secondary" disabled={disabled || !!current} onClick={() => setModal('join')}>{tr('Join room')}</button>
          </div>
        </div> : <div className="home-signin">
          {invite && <p className="invite-note">You’re invited to room <strong>{invite}</strong>.</p>}
          {disabled ? <p>{tr('Reconnect to the internet to take a seat.')}</p> : <NameForm action={guest} label={tr('Enter the card room')} />}
        </div>}
        {openPractice && !current && <button className="button practice-entry full" onClick={openPractice}>{say("Test Play · Play with 3 bots","පුහුණු තරගය · බොට්ලා 3ක් සමඟ")}</button>}<nav className="garden-links">{[say('Settings','සැකසුම්'),say('Help','උදව්'),say('Credits','නිර්මාණය')].map((label,i)=><button className="button secondary" key={label} onClick={()=>panel(String(i))}>{label}</button>)}</nav>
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
  const [code, setCode] = useState(invite)
  const { busy, error, run } = useAction()
  const valid = roomCode.safeParse(code).success
  return <Dialog title={mode === 'join' ? tr('Join a room') : tr('Create a room')} close={close}>
    <form className="form" onSubmit={e => {
      e.preventDefault()
      void run(async () => {
        const result = mode === 'join' ? await service.join(code) : await service.create(settings)
        if (result.room) applyRoom(result.room, true)
        else await synchronize()
        close()
        joined()
      })
    }}>
      {mode === 'create' ? <FieldSettings value={settings} change={setSettings} /> :
        <label className="field">{tr('Six-digit room code')}<input className="code-input" inputMode="numeric"
          autoComplete="off" required pattern="[0-9]{6}" value={code} placeholder="000000"
          onChange={e => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))} /></label>}
      <ErrorLine error={error} />
      <button className="button primary full" disabled={busy || (mode === 'join' && !valid)}>{busy ? tr('Please wait…') : mode === 'join' ? tr('Join room') : tr('Create room')}</button>
    </form>
  </Dialog>
}
