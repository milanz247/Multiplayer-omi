import {Social} from './Social'
import { tr, sinhala } from './lang'
import { say } from './garden'
import { useEffect, useState } from 'react'
import { m } from 'motion/react'
import { playSound, stopSounds } from './sound'
import { service } from './api'
import { relativeSeat, type Room, type Settings } from './protocol'
import { clearRoom, synchronize, useStateSlice } from './state'
import { Avatar, Dialog, ErrorLine, FieldSettings, useAction } from './ui'

export function canStart(room: Room) {
  const humans = room.members.filter(p => !p.bot)
  const expected = room.mode === 'duo' ? 2 : 4
  return humans.length === expected && room.status === 'READY' && room.members.length === 4 && new Set(room.members.map(p => p.seat)).size === 4 &&
    room.members.every(p => p.bot || (p.connected && p.ready))
}

export function Lobby({ room, home }: { room: Room; home: () => void }) {
  const player = useStateSlice(s => s.player)
  const network = useStateSlice(s => s.network)
  const self = room.members.find(p => p.player_id === player?.player_id)
  const joined = useStateSlice(s => s.effects.findLast(e => e.room_id === room.room_id && e.type === 'room.player.joined'))
  useEffect(() => {
    if (joined && Date.now() - Date.parse(joined.server_time) < 2000) playSound('join', joined.event_id)
  }, [joined])
  useEffect(() => stopSounds, [])
  const host = room.host_player_id === player?.player_id
  const { busy, error, run } = useAction()
  const [panel, setPanel] = useState<'teams' | 'settings' | 'leave' | 'close' | null>(null)
  const [copied, setCopied] = useState('')
  const enabled = !busy && network === 'online' && !!self?.connected
  const full = room.members.length === 4
  const duo = room.mode === 'duo'
  const humans = room.members.filter(member=>!member.bot)
  const invite = new URL('/', location.href)
  invite.searchParams.set('join', room.room_code)
  const change = (path: Parameters<typeof service.roomCommand>[1], body?: unknown, method?: 'PATCH' | 'DELETE') => run(async () => {
    const result = await service.roomCommand(room.room_id, path, body, method)
    if (path === '/leave' || method === 'DELETE') { clearRoom(room.room_id, result.room_version); home(); return }
    await synchronize()
    setPanel(null)
  })
  async function share() {
    if (navigator.share) {
      try { await navigator.share({ title: sinhala ? 'ඕමි ගහන්න එන්න' : 'Join my Omi room', text: `Room ${room.room_code}`, url: invite.href }) }
      catch (error) { if (!(error instanceof DOMException && error.name === 'AbortError')) setCopied(invite.href) }
    } else await copy(invite.href, sinhala ? 'ඇරයුම පිටපත් කළා' : 'Invite link copied')
  }
  async function copy(value: string, label: string) {
    try { await navigator.clipboard.writeText(value); setCopied(label) } catch { setCopied(value) }
  }
  return <m.main className="shell lobby" initial={false} animate={{ opacity: 1, y: 0 }} transition={{ duration: .23 }}>
    <div className="lobby-heading"><h1>{tr('Waiting room')}</h1>
      <p className="muted">{duo ? say(`2 + 2 Bots · ${humans.length}/2 players`, `බොට්ලා 2ක් · ක්‍රීඩකයන් ${humans.length}/2`) : `${room.members.length} of 4 seated`} · {room.settings.target_tokens} {say('tokens to win','ලකුණු')}</p>
    </div>
    <div className="lobby-board">
      <Social/>
      <div className="invite-box">
        <span>{tr('Room code')}</span><strong data-testid="room-code">{room.room_code}</strong>
        <div className="inline-actions">
          <button className="text-button" onClick={() => void copy(room.room_code, tr('Room code copied'))}>{tr('Copy code')}</button>
          <button className="text-button" onClick={() => void share()}>{tr('Share invite')}</button>
        </div>
        {copied && <small role="status">{copied}</small>}
      </div>
      {[0, 1, 2, 3].map(seat => {
        const member = room.members.find(p => p.seat === seat)
        const place = relativeSeat(self?.seat ?? 0, seat)
        return <m.div key={member?.player_id ?? seat} layout="position" initial={{ opacity: 0, scale: .92 }} animate={{ opacity: 1, scale: 1 }}
          transition={{ duration: .24 }} data-seat={seat} className={`lobby-seat lobby-${place} ${member ? '' : 'is-empty'} ${member?.bot ? 'lobby-bot' : ''}`}>
          <Avatar seat={seat} name={member?.display_name ?? '·'} avatarId={member?.avatar_id} />
          <div className="seat-details">
            <strong title={member?.display_name}>{member?.display_name ?? tr('Open seat')}{member?.bot && <span className="bot-tag">BOT</span>}</strong>
            <small>{tr('Team')} {seat % 2 === 0 ? 'A' : 'B'}{member?.player_id === room.host_player_id ? tr(' · Host') : ''}</small>
            {member && <small className={member.connected ? 'seat-online' : 'seat-offline'}>
              {member.bot ? say('Auto ready','ස්වයංක්‍රීයව සූදානම්') : member.connected ? member.ready ? tr('✓ Ready') : tr('Not ready') : tr('Disconnected')}
            </small>}
          </div>
          {host && member && !member.bot && member.player_id !== room.host_player_id &&
            <button className="text-button kick" disabled={!enabled} onClick={() => void change('/kick', { player_id: member.player_id })} aria-label={`Remove ${member.display_name}`}>×</button>}
        </m.div>
      })}
    </div>
    <ErrorLine error={error} />
    {host && full && self && <div className="partner-cycle">
      {[-1,1].map(step=><button className="icon-button" key={step} aria-label={step<0?'Previous partner':'Next partner'} disabled={!enabled} onClick={()=>{
        const seats = [...room.members].sort((a,b)=>a.seat-b.seat).map(m=>m.player_id)
        const partner = (self.seat+2)%4
        const other = (partner+step+4)%4
        const saved = seats[partner]
        seats[partner] = seats[other]
        seats[other] = saved
        void change('/teams/assign',{seats})
      }}>{step<0?'‹':'›'}</button>)}
      <strong>{sinhala?'හවුල්කරු':'Partner'} · {room.members.find(m=>m.seat===(self.seat+2)%4)?.display_name}</strong>
    </div>}
    <div className="lobby-actions">
      <div className="inline-actions">
        <button className="button primary" disabled={!enabled} onClick={() => void change('/ready', { ready: !self?.ready })}>{self?.ready ? tr('Mark unready') : tr('I’m ready')}</button>
        {host && <button className="button secondary" disabled={!enabled || !canStart(room)} onClick={() => void change('/start')}>{tr('Start match')}</button>}
      </div>
      <div className="inline-actions">
        {host && <>
          <button className="text-button" disabled={!enabled || !full} onClick={() => void change('/teams/shuffle')}>{tr('Shuffle teams')}</button>
          <button className="text-button" disabled={!enabled || !full} onClick={() => setPanel('teams')}>{tr('Assign seats')}</button>
          <button className="text-button" disabled={!enabled} onClick={() => setPanel('settings')}>{tr('Room settings')}</button>
          <button className="text-button" disabled={busy} onClick={() => setPanel('close')}>{tr('Close room')}</button>
        </>}
        <button className="text-button" disabled={busy} onClick={() => setPanel('leave')}>{tr('Leave room')}</button>
      </div>
    </div>
    {panel === 'teams' && <TeamDialog room={room} close={() => setPanel(null)} busy={busy} error={error} save={seats => void change('/teams/assign', { seats })} />}
    {panel === 'settings' && <SettingsDialog value={room.settings} close={() => setPanel(null)} busy={busy} error={error} save={settings => void change('', { settings }, 'PATCH')} />}
    {(panel === 'leave' || panel === 'close') && <Dialog title={panel === 'leave' ? tr('Leave this room?') : tr('Close this room?')} close={() => setPanel(null)}>
      <p>{panel === 'leave' ? tr('Your seat will become available.') : tr('Everyone will return to the home screen.')}</p>
      <ErrorLine error={error} /><button className="button primary" disabled={busy} onClick={() => void (panel === 'leave' ? change('/leave') : change('', undefined, 'DELETE'))}>{panel === 'leave' ? tr('Leave room') : tr('Close room')}</button>
    </Dialog>}
  </m.main>
}
function TeamDialog({ room, close, busy, error, save }: { room: Room; close: () => void; busy: boolean; error: string; save: (seats: string[]) => void }) {
  const [seats, setSeats] = useState(() => [...room.members].sort((a, b) => a.seat - b.seat).map(p => p.player_id))
  return <Dialog title={tr('Assign seats')} close={close}><form className="form" onSubmit={e => { e.preventDefault(); save(seats) }}>
    {seats.map((id, seat) => <label className="field" key={seat}>{sinhala ? 'අසුන' : 'Seat'} {seat + 1} · {tr('Team')} {seat % 2 ? 'B' : 'A'}
      <select value={id} onChange={e => {
        const next = [...seats]
        const other = next.indexOf(e.target.value)
        if (other >= 0) { [next[seat], next[other]] = [next[other], next[seat]]; setSeats(next) }
      }}>{room.members.map(member => <option key={member.player_id} value={member.player_id}>{member.display_name}{member.bot ? ' · Bot' : ''}</option>)}</select>
    </label>)}
    <ErrorLine error={error} /><button className="button primary full" disabled={busy}>{tr('Save seats')}</button>
  </form></Dialog>
}
function SettingsDialog({ value, close, busy, error, save }: { value: Settings; close: () => void; busy: boolean; error: string; save: (value: Settings) => void }) {
  const [settings, setSettings] = useState(value)
  return <Dialog title={tr('Room settings')} close={close}><form className="form" onSubmit={e => { e.preventDefault(); save(settings) }}>
    <FieldSettings value={settings} change={setSettings} /><ErrorLine error={error} /><button className="button primary full" disabled={busy}>{tr('Save settings')}</button>
  </form></Dialog>
}
