import {visibleInterval} from './visible'
import {Crown} from 'lucide-react'
import { LeaveMatch } from './LeaveMatch'
import { tr, sinhala } from './lang'
import { memo, useMemo, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode, type PointerEvent, type KeyboardEvent } from 'react'
import { AnimatePresence, m, useReducedMotion } from 'motion/react'
import * as p from './protocol'
import { service } from './api'
import { clearRoom, gameplay, restart, synchronize, useStateSlice } from './state'
import { playSound, stopSounds } from './sound'
import { useVoice, VoiceControls } from './voice'
import { CountdownRing, KapothiCelebration, isKapothi, sortHand, useTurnHaptic, vibrateFeedback, type TurnTiming } from './gameplay-ux'
import { say } from './garden'
import { Avatar, Card, Dialog, ErrorLine, Icon, Mark, SoundButton, SoundSettings, cardName, suits, useAction } from './ui'

const slideTime = 165
const collectionDelay = 255
const collectionTime = 155
const dealOrigins: Record<string, readonly [number, number]> = { left: [-62, 0], right: [62, 0], top: [0, -48], bottom: [0, 48] }
const tableEase = [.2, .65, .26, 1] as const

const Clock = memo(function Clock({ deadline, offset, recovery }: { deadline: string; offset: number; recovery?: boolean }) {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    return visibleInterval(() => setNow(Date.now()), 250)
  }, [])
  return <span className="turn-clock" aria-label={recovery ? 'Recovery time remaining' : 'Turn time remaining'}>
    {p.secondsLeft(deadline, offset, now)}<small>s</small>
  </span>
})

export function PlayFeedback({ tone, children }: { tone: 'turn' | 'waiting' | 'connection' | 'winner' | 'paused'; children: ReactNode }) {
  return <div className={`hand-label play-feedback feedback-${tone}`} role="status" aria-live="polite"><span className="feedback-dot" aria-hidden="true">{tone==='winner'?'★':''}</span><span>{children}</span></div>
}

// Keep the existing relative-seat animation as a fallback before layout is available.
export function useTrickCollection(winner?: number) {
  const ref = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const trick = ref.current
    if (!trick || winner === undefined) return
    const target = trick.closest('.game-page')?.querySelector(`.table-seat[data-seat="${winner}"] .avatar`)
    if (!target) return
    const dest = target.getBoundingClientRect()
    trick.querySelectorAll<HTMLElement>('.trick-card').forEach(card => {
      const bounds = card.getBoundingClientRect()
      // Convert screen-space movement to the rotated card's local axes.
      const angle = parseFloat(getComputedStyle(card).rotate) || 0
      const rad = -angle * Math.PI / 180
      const x = dest.x + dest.width / 2 - bounds.x - bounds.width / 2
      const y = dest.y + dest.height / 2 - bounds.y - bounds.height / 2
      card.style.setProperty('--collect-x', `${x*Math.cos(rad)-y*Math.sin(rad)}px`)
      card.style.setProperty('--collect-y', `${x*Math.sin(rad)+y*Math.cos(rad)}px`)
    })
    return () => trick.querySelectorAll<HTMLElement>('.trick-card').forEach(card => {
      card.style.removeProperty('--collect-x')
      card.style.removeProperty('--collect-y')
    })
  }, [winner])
  return ref
}

export function TrumpPicker({ select, disabled }: { select: (suit: p.Suit) => void; disabled: boolean }) {
  const [choice, pick] = useState<p.Suit>()
  return <m.div className="trump-picker" initial={{ opacity: 0, scale: .88, y: 12 }} animate={{ opacity: 1, scale: 1, y: 0 }} transition={{ type: "spring", stiffness: 315, damping: 24 }}>
    <strong>{tr('Choose trump')}</strong>
    <div className="trump-suits" role="group" aria-label={tr('Choose trump')}>{Object.entries(suits).map(([suit, data]) => <m.button whileTap={{ scale: .93 }} key={suit} type="button" data-silent disabled={disabled}
      aria-pressed={choice===suit} onClick={() => {pick(suit as p.Suit); playSound("select")}} aria-label={tr(data.name)} className={'HD'.includes(suit) ? 'suit-red' : ''}>
      <span className="suit-symbol" aria-hidden="true">{data.symbol}</span><small>{tr(data.name)}</small>{choice===suit && <span className="suit-check" aria-hidden="true">✓</span>}
    </m.button>)}</div>
    <button type="button" className="confirm-suit" disabled={disabled || !choice} onClick={()=>{if(choice) select(choice)}}>{sinhala ? 'තහවුරු කරන්න' : 'Confirm'}{choice ? ' '+suits[choice].symbol : ''}</button>
  </m.div>
}

export const Hand = memo(function Hand({ hand, legal, selected, disabled, choose, dealKey, dealDelay = 0, dealFrom = [0, -34] }: {
  hand: string[]; legal: string[]; selected?: string; disabled: boolean; choose: (card: string) => void; dealKey?: string; dealDelay?: number; dealFrom?: readonly [number, number]
}) {
  const ordered = useMemo(() => sortHand(hand), [hand])
  const [preview, setPreview] = useState<string>()
  const hold = useRef<{ card: string; x: number; y: number; pointer: number; timer: ReturnType<typeof setTimeout> } | undefined>(undefined)
  const swallowed = useRef(false)
  const clearHold = () => { if (hold.current) clearTimeout(hold.current.timer); hold.current = undefined }
  useEffect(() => () => { if (hold.current) clearTimeout(hold.current.timer) }, [])
  const begin = (event: PointerEvent, card: string) => {
    if (!event.isPrimary || event.button !== 0) return
    clearHold()
    swallowed.current = false
    hold.current = { card, x: event.clientX, y: event.clientY, pointer: event.pointerId,
      timer: setTimeout(() => { swallowed.current = true; hold.current = undefined; setPreview(card) }, 450) }
  }
  const move = (event: PointerEvent) => {
    const gesture = hold.current
    if(!gesture||gesture.pointer!==event.pointerId)return
    const x=event.clientX-gesture.x,y=event.clientY-gesture.y
    if(!swallowed.current&&Math.hypot(x,y)<12)return
    swallowed.current=true
    clearTimeout(gesture.timer)
    if(disabled||!legal.includes(gesture.card))return
    const el=event.currentTarget as HTMLElement
    el.setPointerCapture(event.pointerId)
    el.style.translate=x+'px '+y+'px'
    el.classList.add('dragging')
  }
  function release(event:PointerEvent,cancel=false){
    const el=event.currentTarget as HTMLElement
    const target=el.closest('.game-page')?.querySelector('.felt-table')?.getBoundingClientRect()
    const card=hold.current?.card
    el.style.translate=''
    el.classList.remove('dragging')
    clearHold()
    if(!cancel&&swallowed.current&&card&&target&&!disabled&&legal.includes(card)&&event.clientY>=target.top&&event.clientY<=target.bottom&&event.clientX>=target.left&&event.clientX<=target.right)choose(card)
  }
  const closePreview = () => { swallowed.current = false; setPreview(undefined) }
  const previewKey = (event: KeyboardEvent, card: string, enabled: boolean) => {
    if ((event.key === 'Enter' || event.key === ' ') && (event.shiftKey || !enabled)) {
      event.preventDefault(); event.stopPropagation(); clearHold(); setPreview(card)
    }
  }
  return <>
    <div className="hand" style={{ "--gaps": Math.max(1, ordered.length - 1) } as CSSProperties} aria-label={tr('Your hand')}>
      <AnimatePresence mode="popLayout" initial={!!dealKey}>
        {ordered.map((card, i) => {
          const pivot = i - (ordered.length - 1) / 2
          const enabled = legal.includes(card) && !disabled
          return <m.div key={card} layout="position" className={`hand-slot ${selected === card ? 'is-selected' : ''}`}
            data-card-id={card}
            style={{ '--fan-y': `${pivot * pivot * 1.25}px`, '--angle': `${pivot * 3.6}deg` } as CSSProperties}
            transition={{ layout: { type: 'spring', stiffness: 390, damping: 35 } }}
            exit={{ y: -22, scale: .78, transition: { duration: .13 } }}>
            <m.div className="hand-deal"
              initial={dealKey ? { x: dealFrom[0], y: dealFrom[1], scale: .68, rotate: -18 } : false}
              animate={{ y: 0, x: 0, scale: 1, rotate: 0 }}
              transition={{ duration: .17, ease: tableEase, delay: dealKey ? dealDelay + (i % 4) * .065 : 0 }}>
              <div className="card-gesture" onPointerDown={event => begin(event, card)} onPointerMove={move}
                onPointerUp={e=>release(e)} onPointerCancel={e=>release(e,true)} onPointerLeave={e=>{if(!e.currentTarget.hasPointerCapture(e.pointerId))clearHold()}}
                onContextMenu={event => { event.preventDefault(); clearHold(); swallowed.current = true; setPreview(card) }}
                tabIndex={enabled ? undefined : 0} role={enabled ? undefined : 'button'}
                aria-label={enabled ? undefined : say(`Preview ${cardName(card)}`, `කාඩ්පත බලන්න ${cardName(card)}`)}
                onKeyDown={event => previewKey(event, card, enabled)}>
                <m.button className={`hand-button ${enabled ? 'legal' : ''} ${selected === card ? 'selected' : ''}`}
                  whileTap={enabled ? { scale: 1.025 } : undefined}
                  type="button" data-silent aria-label={cardName(card)} aria-pressed={selected === card}
                  disabled={!enabled} onClick={() => { if (swallowed.current) { swallowed.current = false; return }; choose(card) }}>
                  <Card card={card} />
                </m.button>
              </div>
            </m.div>
          </m.div>
        })}
      </AnimatePresence>
    </div>
    {preview && hand.includes(preview) && <Dialog title={cardName(preview)} close={closePreview} dismissOnBackdrop={false}>
      <div className="card-preview-art"><Card card={preview}/></div>
      <button className="button secondary full" onClick={closePreview}>{say('Done', 'හරි')}</button>
    </Dialog>}
  </>
})

export const PlayerSeat = memo(function PlayerSeat({ player, place, count, turn, dealer, me, bot, winner, speaking, deal, dealDelay, dealFrom = [0, 14], clock, timing }: {
  player: p.Game['players'][number]; place: string; count: number; turn: boolean; dealer: boolean; me?: boolean; bot?: boolean; winner?: boolean; speaking?: boolean; deal?: string; dealDelay?: number; dealFrom?: readonly [number, number]; clock?: ReactNode; timing?: TurnTiming
}) {
  return <div className={`table-seat seat-${place} ${turn ? 'is-turn' : ''} ${player.connected ? '' : 'is-away'} ${winner ? 'is-winner' : ''} ${speaking ? 'is-speaking' : ''}`} data-seat={player.seat}>
    {!me && <div className="opponent-hand">
      <div className="backs" aria-label={`${count} cards`}>
        {Array.from({ length: count }, (_, i) => <m.span key={i}
          style={{ '--back-angle': `${(i - (count - 1) / 2) * 2}deg` } as CSSProperties}
          initial={deal ? { x: dealFrom[0], y: dealFrom[1], scale: .85 } : false}
          animate={{ x: 0, y: 0, scale: 1, rotate: 0 }}
          transition={{ delay: deal ? (dealDelay ?? 0) + (i % 4) * .03 : 0, duration: .17, ease: tableEase }}>
          <Card />
        </m.span>)}
      </div><span className="card-count" aria-hidden="true">{count}</span>
    </div>}
    <div className={`table-person team-person-${player.team}`} title={`${player.display_name} · ${tr('Team')} ${player.team ? 'B' : 'A'}`}>
      <span className="seat-portrait"><Avatar seat={player.seat} name={player.display_name} avatarId={player.avatar_id}/>{turn && timing && <CountdownRing {...timing} />}{winner && <span className="winner-star" aria-hidden="true">★</span>}</span>
      <span className="person-copy">
        <strong title={player.display_name}>{player.display_name}</strong>
        <small><span className="team-dot" aria-hidden="true"/>{tr('Team')} {player.team ? 'B' : 'A'}{bot&&<span className="omi-bot" title={say('Bot','බොට්')}> · {say('Bot','බොට්')}</span>}{bot && turn && <span className="bot-thinking" aria-label={say('Thinking','සිතමින්')}>•••</span>}</small>{!player.connected && <small className="seat-offline">{player.substitute ? say(' · Bot substitute',' · බොට් ආදේශකය') : tr(' · Offline')}</small>}
      </span>
      {dealer && <span className="dealer" aria-label="Dealer" title="Dealer">D</span>}
      {clock}
    </div>
  </div>
})

export const Score = memo(function Score({ tokens, tricks, target, carry, mine, final = false }: {
  tokens: p.Game['public']['scores']; tricks: p.Game['public']['tricks_won']; target: number; carry: number; mine?: number; final?: boolean
}) {
  const teams = mine === 1 ? [1, 0] : [0, 1]
  const label = (team: number) => final ? `${tr('Team')} ${team === 0 ? 'A' : 'B'}`
    : team === mine ? say('Us', 'අපි') : say('Them', 'එයාලා')
  return <div className="scoreboard" aria-live="polite" aria-atomic="true">
    <table aria-label={final ? say('Final score', 'අවසන් ලකුණු') : say('Match score', 'තරග ලකුණු')}>
      <thead><tr>
        <td />
        {teams.map(team => <th key={team} scope="col">{label(team)}</th>)}
      </tr></thead>
      <tbody>
        {!final && <tr className="live-tricks">
          <th scope="row">{say('Tricks', 'වට')}</th>
          {teams.map(team => <td key={team} data-testid={`tricks-${team}`}>
            <strong key={tricks[team]}>{tricks[team]}</strong>
          </td>)}
        </tr>}
        <tr>
          <th scope="row">{say('Tokens', 'ලකුණු')}</th>
          {teams.map(team => <td key={team} data-testid={`score-${team}`}>
            <strong key={tokens[team]}>{tokens[team]}</strong>
          </td>)}
        </tr>
      </tbody>
    </table>
    {!final && <small className="score-target">
      {say(`First to ${target}`, `ඉලක්කය ${target}`)}
      {carry > 0 && say(` · +${carry} carry`, ` · +${carry} ඉතිරි`)}
    </small>}
  </div>
})

export function Pause({ allowed, resume, disabled, who, cause, clock }: {
  allowed: boolean; resume: () => void; disabled: boolean; who?: string; cause?: string; clock?: ReactNode
}) {
  const reason = cause==='bot_pending'? (sinhala?'කාලය අවසන් වුණාම බොට් කෙනෙක් ගහනවා.':'A bot will take over when the timer ends.') : who ? cause === 'turn_timeout' ? (sinhala ? `${who}ගේ වාරය අවසන්` : `${who} ran out of turn time.`) :
    cause === 'player_disconnected' ? (sinhala ? `${who} යළි සම්බන්ධ වන තුරු රැඳී සිටින්න` : `${who} disconnected. Waiting to reconnect.`) : (sinhala ? `${who} එනතුරු රැඳී සිටින්න` : `Waiting for ${who}.`) : tr('Waiting for the current player')
  return <div className="pause-note">
    <div role="status"><strong>{tr('Play paused')}</strong><span>{reason}</span></div>
    {clock}
    {allowed && <button className="button primary compact" disabled={disabled} onClick={resume}>{tr('Resume my turn')}</button>}
  </div>
}

export function Results({ game, room, player, connected, history, home, kapothi }: {
  game: p.Game; room: p.Room; player: string; connected: boolean; history: () => void; home: () => void; kapothi?: { won: boolean; tokens: number }
}) {
  const { busy, error, run } = useAction()
  const winner = game.public.winning_team
  const self = room.members.find(p => p.player_id === player)
  const ownTeam = game.players.find(p => p.player_id === player)?.team
  const humans = room.members.filter(p => !p.bot)
  const votes = humans.filter(p => p.rematch_accepted).length
  const humanTarget = room.mode === 'duo' ? 2 : 4
  const canVote = connected && room.members.length === 4 && humans.length === humanTarget && humans.every(p => p.connected)
  const victory = winner !== undefined && winner === ownTeam
  return <m.main className="shell result-page" data-victory={victory} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: .24 }}>
    <div className="result-tools"><Mark /><SoundButton /></div>
    <m.div className="result-mark" aria-hidden="true" initial={{ rotate: -9, scale: .82 }} animate={{ rotate: 0, scale: 1 }}
      transition={{ type: 'spring', stiffness: 170, damping: 21 }}><Card card={victory ? 'AS' : undefined} /></m.div>
    {victory&&<Crown className="victory-crown" aria-hidden="true"/>}
    {winner !== undefined && <p className="result-winner">{tr('Team')} {winner === 0 ? 'A' : 'B'} {sinhala ? 'දිනුවා' : 'wins'}</p>}
    {kapothi && <KapothiCelebration {...kapothi} persistent />}
    <h1>{winner === undefined ? tr('Match ended') : victory ? tr('Victory') : tr('Defeat')}</h1>
    <Score tokens={game.public.scores} tricks={game.public.tricks_won} target={game.public.settings.target_tokens} carry={0} final />
    {winner !== undefined && <p className="rematch-status" role="status">{sinhala ? `${votes}/${humanTarget} නැවත තරගයට සූදානම්` : `${votes} of ${humanTarget} voted for a rematch`}</p>}
    <div className="inline-actions">
      {winner !== undefined && <button className="button primary" disabled={!canVote || busy || self?.rematch_accepted}
        onClick={() => void run(async () => { await service.rematch(game.game_id); await synchronize() })}>
        {self?.rematch_accepted ? tr('Vote recorded') : tr('Vote for rematch')}</button>}
      <button className="button secondary" onClick={history}>{tr('Match history')}</button>
      <button className="text-button" onClick={home}>{tr('Return home')}</button>
      <button className="text-button" disabled={busy} onClick={() => void run(async () => {
        const result = await service.gameLeave(game.game_id)
        clearRoom(room.room_id, result.room_version)
        home()
      })}>{tr('Leave room')}</button>
    </div>
    <ErrorLine silent error={error} />
  </m.main>
}

function useBriefEvent(event: p.Packet | undefined, offset: number, duration: number) {
  const [visible, show] = useState<p.Packet>()
  useEffect(() => {
    if (!event) return
    const remaining = duration - Math.max(0, Date.now() + offset - Date.parse(event.server_time))
    if (remaining <= 0) return
    const frame = requestAnimationFrame(() => show(event))
    const hide = setTimeout(() => show(undefined), remaining)
    return () => { cancelAnimationFrame(frame); clearTimeout(hide) }
  }, [event, offset, duration])
  return event?.event_id === visible?.event_id ? visible : undefined
}

function Latency() {
  const latency = useStateSlice(s => s.latency)
  const jitter = useStateSlice(s => s.jitter ?? 0)
  return latency === null ? null : <small className={`game-latency ${latency >= 250 ? "latency-slow" : ""}`} title={say("Latency variation","ප්‍රමාදයේ වෙනස") + ": " + jitter + " ms"}>{latency} ms{latency >= 250 ? " · "+say("Slow","මන්දගාමී") : jitter > 80 ? " · "+say("Unstable","අස්ථාවරයි") : ""}</small>
}

export function Table({ game, room, home, history }: { game: p.Game; room: p.Room; home: () => void; history: () => void }) {
  const player = useStateSlice(s => s.player)
  const effects = useStateSlice(s => s.effects)
  const offset = useStateSlice(s => s.offset)
  const network = useStateSlice(s => s.network)
  const pending = useStateSlice(s => s.pending)
  const reduced = useReducedMotion()
  const [selected, setSelected] = useState<string>()
  const [review, inspect] = useState(false)
  const [menu, setMenu] = useState<'settings' | 'leave'>()
  const { busy, error, run } = useAction()
  const current = game.public
  const local = game.players.find(ply => ply.player_id === player?.player_id)
  const connected = network === 'online' && room.members.some(ply => ply.player_id === player?.player_id && ply.connected)
  const disabled = !connected || !!pending || busy
  const latest = useMemo(() => {
    const events = new Map<string, p.Packet>()
    for (const event of effects) if (event.game_id === game.game_id) events.set(event.type, event)
    return events
  }, [effects, game.game_id])
  const getEffect = (type: string) => latest.get(type)
  const playingEvent = getEffect('game.card.played')
  const trickEvent = getEffect('game.trick.completed')
  const handEvent = getEffect('game.hand.completed')
  const recentDeal = getEffect('game.hand.dealt')
  const matchStart = getEffect('game.started')
  const turnEvent = getEffect('game.turn.changed')
  const trumpEvent = getEffect('game.trump.selected')
  const matchEnd = getEffect('game.completed')
  const currentSeat = current.turn_seat
  const wonEvent = useBriefEvent(trickEvent, offset, collectionDelay + collectionTime + 25)
  const summaryEvent = useBriefEvent(handEvent, offset, 2600)
  const handOutcome = useMemo(() => p.handDone.safeParse(summaryEvent?.payload), [summaryEvent])
  const kapothi = handOutcome.success && isKapothi(handOutcome.data.tricks_won, handOutcome.data.winning_team) ? { won: handOutcome.data.winning_team === local?.team, tokens: handOutcome.data.tokens_earned } : undefined
  useTurnHaptic(connected && local?.seat === currentSeat && ['PLAYING','SELECTING_TRUMP'].includes(current.phase) && game.turn_deadline ? `${game.game_id}:${game.turn_deadline}` : undefined)
  const liveDeal = useBriefEvent(recentDeal, offset, 520)
  const shuffle = useBriefEvent(matchStart ?? (current.phase === 'SELECTING_TRUMP' ? recentDeal : undefined), offset, 460)
  useEffect(() => stopSounds, [game.game_id, connected])
  useEffect(() => {
    if (!connected) return
    const fresh = (event: p.Packet | undefined) => event && Math.abs(Date.now() + offset - Date.parse(event.server_time)) < 1200
    const shuffling = matchStart ?? (current.phase === 'SELECTING_TRUMP' ? recentDeal : undefined)
    if (fresh(shuffling)) playSound('shuffle', shuffling?.event_id)
    if (fresh(recentDeal)) playSound('deal', recentDeal?.event_id, fresh(shuffling) ? 170 : 0)
    if (fresh(playingEvent)) {
      playSound('slide', playingEvent?.event_id)
      playSound('land', playingEvent?.event_id, reduced ? 0 : slideTime - 24)
    }
    if (fresh(trickEvent)) playSound('collect', trickEvent?.event_id, reduced ? 0 : collectionDelay)
    if (fresh(turnEvent) && local?.seat === currentSeat) playSound('turn', turnEvent?.event_id, playingEvent ? 200 : 0)
    if (fresh(trumpEvent)) playSound('select', trumpEvent?.event_id)
    if (fresh(matchEnd) && current.phase === 'MATCH_COMPLETED') playSound('finish', matchEnd?.event_id)
  }, [connected, current.phase, currentSeat, local?.seat, matchEnd, matchStart, offset, playingEvent, recentDeal, reduced, trickEvent, trumpEvent, turnEvent])
  const won = useMemo(() => p.trickDone.safeParse(wonEvent?.payload), [wonEvent])
  const showWin = won.success && current.current_trick.length === 0 &&
    ((won.data.hand_number === current.hand_number && won.data.trick_number + 1 === current.trick_number) ||
      (won.data.trick_number === 8 && won.data.hand_number + 1 === current.hand_number))
  const voice = useVoice(room.room_id,player?.player_id??'',connected && !['MATCH_COMPLETED','ABANDONED'].includes(current.phase),room.members.filter(m=>!m.bot).map(m=>m.player_id))
  useEffect(()=>{if(current.phase==='MATCH_COMPLETED'||current.phase==='ABANDONED')voice.mesh.stop()},[current.phase,voice.mesh])
  const winnerSeat = showWin ? won.data.winning_seat : undefined
  const trickRef = useTrickCollection(winnerSeat)
  if (!local || !player) return null
  if (current.phase === 'MATCH_COMPLETED' || current.phase === 'ABANDONED') return <Results game={game} room={room} player={player.player_id} connected={connected} history={history} home={home} kapothi={kapothi} />
  const dealing = p.dealt.safeParse(liveDeal?.payload)
  const dealApplies = dealing.success && dealing.data.hand_number === current.hand_number
  const dealerPlace = p.relativeSeat(local.seat, current.dealer_seat)
  const travelFromDealer = (recipient: string): readonly [number, number] => [
    (dealOrigins[dealerPlace][0] - dealOrigins[recipient][0]) * .78,
    (dealOrigins[dealerPlace][1] - dealOrigins[recipient][1]) * .75,
  ]
  const dealDelay = (seat: number) => dealApplies ? ((seat - dealing.data.first_seat + 4) % 4) * .085 : 0
  const previous = p.trickDone.safeParse(trickEvent?.payload)
  const summary = handOutcome
  const isTurn = currentSeat === local.seat
  // Preview the tap without committing a move or advancing the turn.
  const preview = connected && selected && isTurn && game.private.legal_cards.includes(selected)
    && !current.current_trick.some(play => play.seat === local.seat)
  const visible = preview ? [...current.current_trick, { seat:local.seat, card_id:selected! }]
    : showWin ? won.data.plays : current.current_trick
  const lastPlay = p.played.safeParse(playingEvent?.payload)
  const animated = (seat: number, card: string) => playingEvent && Date.now() + offset - Date.parse(playingEvent.server_time) < 750 &&
    lastPlay.success && lastPlay.data.hand_number === (showWin ? won.data.hand_number : current.hand_number) &&
    lastPlay.data.trick_number === (showWin ? won.data.trick_number : current.trick_number) && lastPlay.data.play.seat === seat && lastPlay.data.play.card_id === card
  const active = connected && (current.phase === 'PLAYING' || current.phase === 'SELECTING_TRUMP')
  const trump = current.phase === 'SELECTING_TRUMP'
  const paused = current.phase === 'PAUSED'
  const pause = p.pauseNotice.safeParse(getEffect('game.paused')?.payload)
  const activePlayer = game.players.find(ply => ply.seat === currentSeat)
  const turnTiming = active && game.turn_deadline ? { deadline: game.turn_deadline, offset, durationMs: game.turn_duration_ms ?? 30000 } : undefined
  const choose = (card: string) => {
    if (disabled || !game.private.legal_cards.includes(card)) return
    setSelected(card)
    vibrateFeedback('card')
    const key = `${game.game_id}:${game.state_version}:${card}`
    void run(async () => {
      try { await gameplay('game.card.play', { card_id: card }); playSound('select', key) }
      finally { setSelected(undefined) }
    })
  }
  return <m.main className="shell game-page" data-phase={current.phase} initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: .22 }}>
    <div className="game-top">
      <div className="game-info">
        <span>{tr('Hand')} {current.hand_number} {tr(' · Trick')} {current.trick_number}/8</span>
        <div className="trump-label">{current.trump_suit ?
          <><strong className={'HD'.includes(current.trump_suit) ? 'suit-red' : ''} aria-hidden="true">{suits[current.trump_suit].symbol}</strong>{tr(suits[current.trump_suit].name)}</>
          : tr('Trump pending')}</div>
        {connected && <Latency />}
      </div>
      <Score mine={local.team} tokens={current.scores} tricks={current.tricks_won} target={current.settings.target_tokens} carry={current.tie_bonus} />
      <div className="game-right"><SoundButton /><button className="icon-button" aria-label={tr('Table menu')} onClick={() => setMenu('settings')}><Icon name="menu" /></button></div>
    </div>
    <div className="felt-table">
      <div className="felt-ring" aria-hidden="true" />
      <button className="board-tool board-back" aria-label={tr('Leave match')} onClick={()=>setMenu('leave')}><Icon name="back"/></button>
      <button className="board-tool board-eye" disabled={!previous.success} aria-label={sinhala?'පසුගිය වටය':'Last trick'} onClick={()=>inspect(true)}>
        <svg viewBox="0 0 32 24" width="26" fill="none" stroke="currentColor" strokeWidth="2.3"><path d="M2 12Q16 -7 30 12Q16 31 2 12Z"/><circle cx="16" cy="12" r="4"/></svg>
      </button>
      <VoiceControls names={Object.fromEntries(room.members.map(m=>[m.player_id,m.display_name]))} voice={voice} capacity={room.mode==='duo'?2:4}/>
      {review && previous.success && <Dialog title={sinhala?'පසුගිය වටය':'Last trick'} close={()=>inspect(false)}>
        <div className="last-cards">{previous.data.plays.map(play=><div key={play.seat}><Card card={play.card_id}/><small>{previous.data.winning_seat===play.seat?'★ ':''}{game.players.find(person=>person.seat===play.seat)?.display_name}</small></div>)}</div>
      </Dialog>}
      {game.players.filter(ply => ply.seat !== local.seat).map(ply => <PlayerSeat key={ply.player_id} player={ply}
        bot={ply.bot} place={p.relativeSeat(local.seat, ply.seat)} count={current.card_counts[ply.seat]} turn={active && ply.seat === currentSeat}
        dealer={ply.seat === current.dealer_seat} winner={winnerSeat === ply.seat} speaking={voice.snapshot.speaking.includes(ply.player_id)} deal={!reduced && dealApplies ? liveDeal?.event_id : undefined}
        dealDelay={dealDelay(ply.seat)} dealFrom={travelFromDealer(p.relativeSeat(local.seat, ply.seat))} timing={ply.seat === currentSeat && !ply.bot ? turnTiming : undefined} />)}
      {shuffle && !reduced && <div className={`shuffle-stock stock-${dealerPlace}`} aria-hidden="true">
        <m.div initial={{ x: -9, rotate: -12 }} animate={{ x: [-9,-22,8,-12,0], rotate: [-12, 4, 0] }} transition={{ duration: .4, ease: tableEase }}><Card /></m.div>
        <m.div initial={{ x: 9, rotate: 10 }} animate={{ x: [9,22,-8,12,1], rotate: [10, -4, 0] }} transition={{ duration: .4, ease: tableEase }}><Card /></m.div>
      </div>}
      <div ref={trickRef} className={`trick ${showWin ? `collect-to-${p.relativeSeat(local.seat, won.data.winning_seat)}` : ''}`} aria-label="Cards in the current trick">
        {visible.map(({ seat, card_id }) => <div key={`${game.game_id}:${showWin ? won.data.hand_number : current.hand_number}:${card_id}`}
          className={`trick-card trick-${p.relativeSeat(local.seat, seat)} ${showWin && won.data.winning_seat === seat ? 'winner-card' : ''}`}>
          <div className={preview && seat === local.seat ? 'sending-card' : seat !== local.seat && animated(seat, card_id) ? 'fly-card' : ''}><Card card={card_id} /></div>
        </div>)}
      </div>
      {trump && <div className={`trump-overlay ${showWin ? 'trump-after-trick' : ''}`}>
        {game.private.can_select_trump ? <TrumpPicker disabled={disabled} select={suit => void run(() => gameplay('game.trump.select', { suit }))} />
          : <div className="table-message" role="status"><strong>{tr('Choosing trump')}</strong><small>{activePlayer?.display_name}</small></div>}
      </div>}
      {paused && <Pause disabled={disabled} allowed={isTurn && connected} who={activePlayer?.display_name}
        cause={activePlayer?.bot?'bot_pending':pause.success ? pause.data.reason : undefined}
        clock={game.recovery_deadline && <Clock deadline={game.recovery_deadline} offset={offset} recovery />}
        resume={() => void run(() => gameplay('game.reconnect'))} />}
      {!paused && kapothi && <KapothiCelebration key={summaryEvent?.event_id} {...kapothi} />}
      {!paused && !kapothi && summary.success && <m.div role="status" className="hand-summary" initial={{ opacity: 0, y: 5 }} animate={{ opacity: 1, y: 0 }}>
        {summary.data.tricks_won.includes(8) ? tr('Kapothi · All 8 tricks') : summary.data.winning_team === null ? tr('Hand tied · 4–4') :
          `${tr('Team')} ${summary.data.winning_team ? 'B' : 'A'} ${sinhala ? 'අත දිනුවා' : 'wins the hand'} · +${summary.data.tokens_earned}`}
      </m.div>}
    </div>
    <div className="hand-area">
      <div className="local-rail">
        <PlayerSeat player={local} place="bottom" me count={0} turn={active && isTurn} winner={winnerSeat === local.seat} speaking={voice.snapshot.speaking.includes(local.player_id)} dealer={local.seat === current.dealer_seat}
          timing={isTurn ? turnTiming : undefined} />
        <PlayFeedback tone={!connected?'connection':paused?'paused':showWin?'winner':isTurn?'turn':'waiting'}>{network === 'replaced' ? <button className="text-button" onClick={restart}>{tr('Reconnect here')}</button> :
          !connected ? network === 'offline' ? say('Offline · reconnecting when online','අන්තර්ජාලය නැත · නැවත සම්බන්ධ වේ') : tr('Reconnecting…') : paused ? tr('Play paused') : showWin ? winnerSeat===local.seat ? (sinhala?'ඔබ වටය දිනුවා':'You won the trick') :
            `${game.players.find(ply=>ply.seat===winnerSeat)?.display_name ?? ''} ${sinhala?'වටය දිනුවා':'won the trick'}` :
          selected ? (sinhala?'කාඩ්පත දමමින්…':'Playing card…') : trump ? isTurn ? tr('Choose trump') : tr('Waiting for trump') :
          current.phase === 'PLAYING' && isTurn ? tr('Your turn') : activePlayer ? `${activePlayer.display_name} ${sinhala?'ගහනවා':'is playing'}` : tr('Your hand')}</PlayFeedback>
      </div>
      <div className="hand-error"><ErrorLine silent error={error} /></div>
      <Hand hand={game.private.hand} legal={game.private.legal_cards} disabled={disabled} selected={selected} choose={choose}
        dealKey={!reduced && dealApplies ? liveDeal?.event_id : undefined} dealDelay={dealDelay(local.seat)} dealFrom={travelFromDealer('bottom')} />
    </div>
    {menu && <Dialog title={menu === 'settings' ? tr('Table menu') : tr('Leave this match?')} close={() => setMenu(undefined)}>
      {menu === 'settings' ? <><small>{sinhala?"මෙනුව විවෘත කළත් වාරයේ කාලය ගෙවේ.":"The turn timer continues while this menu is open."}</small><SoundSettings /><div className="inline-actions">
        <button className="button secondary" onClick={home}>{tr('Return home')}</button>
        <button className="text-button" onClick={() => setMenu('leave')}>{tr('Leave match')}</button>
      </div></> : <>
        <LeaveMatch gameId={game.game_id} roomId={room.room_id} onLeave={home}/>
      </>}
    </Dialog>}
  </m.main>
}
