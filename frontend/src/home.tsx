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
export function Home({ invite, openTable }: { invite: string; openTable: () => void }) {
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
