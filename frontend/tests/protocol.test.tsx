import { CountdownRing, KapothiCelebration, isKapothi, sortHand, turnProgress, vibrateFeedback } from "../src/gameplay-ux"
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { game, packet, relativeSeat, roomCode, room, secondsLeft, type Game, type Room } from '../src/protocol'
import { canStart, Lobby } from '../src/lobby'
import { Home, RoomDialog } from '../src/home'
import { isAppleMobile } from '../src/pwa'
import { Hand, Pause, PlayerSeat, PlayFeedback, Results, TrumpPicker } from '../src/table'
import { applyGame, applyRoom, ingest, setTestIdentity, state } from '../src/state'

const roomId = '10000000-0000-4000-8000-000000000000'
const gameId = '20000000-0000-4000-8000-000000000000'
const rematch = '30000000-0000-4000-8000-000000000000'
const members = Array.from({ length: 4 }, (_, seat) => ({
  player_id: `40000000-0000-4000-8000-00000000000${seat}`, display_name: `Player ${seat}`,
  seat, team: (seat % 2) as 0 | 1, ready: true, connected: true, rematch_accepted: false,
}))
const settings = { target_tokens: 5 as const, tie_bonus: 'accumulate' as const }
const testRoom: Room = {
  room_id: roomId, game_id: gameId, room_version: 2, status: 'READY', phase: 'READY_TO_START',
  room_code: '034921', host_player_id: members[0].player_id, settings, members,
}
const initial: Game = {
  game_id: gameId, room_id: roomId, state_version: 2, rules_version: 'omi-1',
  started_at: '2026-12-24T12:00:00Z', players: members,
  public: {
    phase: 'SELECTING_TRUMP', dealer_seat: 3, turn_seat: 0, hand_number: 1, trick_number: 1,
    settings, card_counts: [4, 4, 4, 4], current_trick: [], tricks_won: [0, 0], scores: [0, 0], tie_bonus: 0,
  },
  private: { hand: ['AS', '7C', '10D', 'QH'], legal_cards: [], can_select_trump: true },
}
beforeEach(() => {
  setTestIdentity(members[0])
  applyRoom(testRoom)
  vi.stubGlobal('location', new URL('http://localhost:8080/'))
})
afterEach(() => vi.unstubAllGlobals())

describe('protocol and live state', () => {
  it('preserves room codes as text and validates length', () => {
    expect(roomCode.parse('034921')).toBe('034921')
    expect(roomCode.safeParse(34921).success).toBe(false)
    expect(roomCode.safeParse('34921').success).toBe(false)
  })
  it('uses server seat order and deadline with offset', () => {
    expect([2, 3, 0, 1].map(seat => relativeSeat(2, seat))).toEqual(['bottom', 'right', 'top', 'left'])
    const due = '2026-01-01T12:00:30Z'
    expect(secondsLeft(due, 2000, Date.parse('2026-01-01T12:00:10Z'))).toBe(18)
    expect(secondsLeft(due, 0, Date.parse('2026-01-01T12:00:34Z'))).toBe(0)
  })
  it('projects only the local hand and rejects a legal card absent from it', () => {
    const withUnexpectedCards = { ...initial, otherHands: [['AH']], private: { ...initial.private, deck: ['KH'] } }
    expect(game.parse(withUnexpectedCards)).toEqual(initial)
    expect(game.safeParse({ ...initial, private: { ...initial.private, legal_cards: ['KH'] } }).success).toBe(false)
  })
  it('rejects stale snapshots and resets versions on rematch', () => {
    applyGame(initial)
    applyGame({ ...initial, state_version: 1, private: { ...initial.private, hand: [] } })
    expect(state().game?.private.hand).toEqual(initial.private.hand)
    applyRoom({ ...testRoom, game_id: rematch, room_version: 3 })
    expect(state().game).toBeNull()
    applyGame(initial)
    expect(state().game).toBeNull()
    applyGame({ ...initial, game_id: rematch, state_version: 1 })
    expect(state().game?.state_version).toBe(1)
  })
  it('keeps distinct same-version events and deduplicates event IDs', () => {
    applyGame(initial)
    const first = packet.parse({ protocol_version: 1, event_id: roomId, type: 'game.hand.dealt',
      server_time: initial.started_at, room_id: roomId, game_id: gameId, room_version: 2, state_version: 2, payload: {} })
    ingest(first)
    ingest(first)
    ingest({ ...first, event_id: gameId, type: 'game.trump.required' })
    expect(state().effects.map(item => item.type)).toEqual(['game.hand.dealt', 'game.trump.required'])
  })
  it('does not start without four connected and ready players', () => {
    expect(canStart(testRoom)).toBe(true)
    expect(canStart({ ...testRoom, members: members.slice(1) })).toBe(false)
    expect(canStart({ ...testRoom, members: [{ ...members[0], connected: false }, ...members.slice(1)] })).toBe(false)
    expect(canStart({ ...testRoom, status: 'WAITING' })).toBe(false)
  })
})

describe('table controls rendered by React', () => {
  it('renders four suit choices and an initially disabled confirmation', () => {
    const html = renderToStaticMarkup(<TrumpPicker select={vi.fn()} disabled={false} />)
    expect(html.match(/<button/g)).toHaveLength(5)
    expect(html).toMatch(/class="confirm-suit" disabled=""/)
    expect(html).toContain('aria-label="Spades"')
    expect(html).toContain('aria-label="Diamonds"')
  })
  it('exposes the winner seat and announces the trick result', () => {
    const html = renderToStaticMarkup(<PlayerSeat player={members[0]} place="bottom" count={0} turn={false} dealer={false} me winner />)
    expect(html).toContain('is-winner')
    expect(html).toContain('winner-star')
    const feedback = renderToStaticMarkup(<PlayFeedback tone="winner">You won the trick</PlayFeedback>)
    expect(feedback).toContain('role="status"')
    expect(feedback).toContain('You won the trick')
  })
  it('enables only the legal cards and labels all ranks and suits', () => {
    const html = renderToStaticMarkup(<Hand hand={['AS', '10D']} legal={['AS']} disabled={false} choose={vi.fn()} />)
    expect(html.match(/disabled=""/g)).toHaveLength(1)
    expect(html).toContain('Ace of Spades')
    expect(html).toContain('10 of Diamonds')
  })
  it('offers paused-turn recovery only when available', () => {
    expect(renderToStaticMarkup(<Pause allowed={false} disabled={false} resume={vi.fn()} />)).not.toContain('<button')
    expect(renderToStaticMarkup(<Pause allowed={true} disabled={false} resume={vi.fn()} />)).toContain('Resume my turn')
  })
})

describe('lobby and results rendered by React', () => {
  it('exposes the active room on the home screen', () => {
    expect(renderToStaticMarkup(<Home invite="" openTable={vi.fn()} />)).toContain('Resume game')
  })
  it('renders an invite as a string in the join field and displays both token targets', () => {
    const join = renderToStaticMarkup(<RoomDialog mode="join" invite="034921" close={vi.fn()} joined={vi.fn()} />)
    expect(join).toContain('value="034921"')
    const create = renderToStaticMarkup(<RoomDialog mode="create" invite="" close={vi.fn()} joined={vi.fn()} />)
    expect(create).toContain('4 Players')
    expect(create.match(/class="room-team"/g)).toHaveLength(2)
    expect(create).toContain('5 tokens')
    expect(create).toContain('10 tokens')
  })
  it('exposes seat assignment and start only to the host', () => {
    const host = renderToStaticMarkup(<Lobby room={testRoom} home={vi.fn()} />)
    expect(host).toContain('Assign seats')
    expect(host).toContain('Start match')
    expect(host).toContain('Mark unready')
    setTestIdentity(members[1])
    const guest = renderToStaticMarkup(<Lobby room={testRoom} home={vi.fn()} />)
    expect(guest).not.toContain('Assign seats')
    expect(guest).not.toContain('Start match')
    expect(guest).toContain('Mark unready')
  })
  it('renders the confirmed result and recorded rematch vote', () => {
    const complete: Game = { ...initial, public: { ...initial.public, phase: 'MATCH_COMPLETED', winning_team: 0, scores: [5, 3] } }
    const votedRoom: Room = { ...testRoom, status: 'COMPLETED', members: [{ ...members[0], rematch_accepted: true }, ...members.slice(1)] }
    const html = renderToStaticMarkup(<Results game={complete} room={votedRoom} player={members[0].player_id} connected history={vi.fn()} home={vi.fn()} />)
    expect(html).toContain('Victory')
    expect(html).toContain('Vote recorded')
    expect(html).toContain('Match history')
  })
})

describe('mobile install guidance', () => {
  it('detects iPhone, iPad and iPad desktop mode without misclassifying macOS and Android', () => {
    expect(isAppleMobile('iPhone', 'iPhone', 5)).toBe(true)
    expect(isAppleMobile('iPad', 'iPad', 5)).toBe(true)
    expect(isAppleMobile('Macintosh', 'MacIntel', 5)).toBe(true)
    expect(isAppleMobile('Macintosh', 'MacIntel', 0)).toBe(false)
    expect(isAppleMobile('Android', 'Linux armv8l', 5)).toBe(false)
  })
})

describe('gameplay UX helpers', () => {
  it('sorts by suit and descending Omi rank without mutating the input', () => {
    const unsorted = ['7C', '10H', '9S', 'AH', 'KS', '7S', 'QD', 'AS']
    const original = [...unsorted]
    expect(sortHand(unsorted)).toEqual(['AS', 'KS', '9S', '7S', 'AH', '10H', 'QD', '7C'])
    expect(unsorted).toEqual(original)
    const html = renderToStaticMarkup(<Hand hand={unsorted} legal={['AS']} disabled={false} choose={vi.fn()}/>)
    expect([...html.matchAll(/data-card-id="([^"]+)"/g)].map(m => m[1])).toEqual(sortHand(unsorted))
  })
  it('computes server-offset time and the configured ring duration, clamped to zero', () => {
    const deadline = '2026-12-24T12:00:45Z'
    const now = Date.parse('2026-12-24T12:00:20Z')
    expect(turnProgress(deadline, 45000, 2500, now)).toEqual({ seconds: 23, fraction: .5 })
    expect(turnProgress(deadline, 45000, 0, now + 60000)).toEqual({ seconds: 0, fraction: 0 })
    expect(turnProgress(deadline, 45000, 0, now - 60000).fraction).toBe(1)
    const markup = renderToStaticMarkup(<CountdownRing deadline={new Date(Date.now() + 4000).toISOString()} durationMs={45000} offset={0}/>)
    expect(markup).toContain('countdown-urgent')
    expect(markup).toContain('role="timer"')
  })
  it('only celebrates an actual eight-trick sweep and distinguishes opponents', () => {
    expect(isKapothi([8,0], 0)).toBe(true)
    expect(isKapothi([0,8], 1)).toBe(true)
    expect(isKapothi([7,1], 0)).toBe(false)
    expect(isKapothi([8,0], 1)).toBe(false)
    expect(isKapothi([4,4], null)).toBe(false)
    expect(renderToStaticMarkup(<KapothiCelebration won tokens={4}/>)).toContain('Your team won all 8 tricks')
    expect(renderToStaticMarkup(<KapothiCelebration won={false} tokens={3}/>)).toContain('Opponents won all 8 tricks')
  })
  it('vibrates only when supported, visible and enabled', () => {
    const vibrate = vi.fn()
    const getItem = vi.fn(() => 'on')
    vi.stubGlobal('navigator', { vibrate })
    vi.stubGlobal('document', { visibilityState: 'visible' })
    vi.stubGlobal('localStorage', { getItem })
    vibrateFeedback('card')
    expect(vibrate).toHaveBeenCalledWith(24)
    getItem.mockReturnValue('off')
    vibrateFeedback('turn')
    expect(vibrate).toHaveBeenCalledTimes(1)
    getItem.mockReturnValue('on')
    vi.stubGlobal('document', { visibilityState: 'hidden' })
    vibrateFeedback('kapothi')
    expect(vibrate).toHaveBeenCalledTimes(1)
  })
})

describe('duo room UX', () => {
  const duoMembers = members.map(m => ({...m, bot: m.seat >= 2}))
  const duoRoom: Room = {...testRoom, mode: 'duo', members: duoMembers}
  it('requires exactly two ready humans and two reserved bots', () => {
    expect(canStart(duoRoom)).toBe(true)
    expect(canStart({...duoRoom, members: duoMembers.filter(m=>m.seat!==1)})).toBe(false)
    expect(canStart({...duoRoom, members: duoMembers.map(m=>m.seat===1?{...m,ready:false}:m)})).toBe(false)
    expect(canStart({...duoRoom, members})).toBe(false)
    expect(room.parse(duoRoom).members.filter(m=>m.bot)).toHaveLength(2)
  })
  it('offers the new mode and represents bots without kick controls', () => {
    expect(renderToStaticMarkup(<RoomDialog mode="create" invite="" close={vi.fn()} joined={vi.fn()}/>)).toContain('2 + 2 Bots')
    const html = renderToStaticMarkup(<Lobby room={duoRoom} home={vi.fn()}/>)
    expect(html).toContain('2/2 players')
    expect(html.match(/class="bot-tag"/g)).toHaveLength(2)
    expect(html).not.toContain('Remove Player 2')
    expect(html).toContain('Remove Player 1')
    const results = renderToStaticMarkup(<Results game={initial} room={{...duoRoom,status:'COMPLETED'}} player={members[0].player_id} connected history={vi.fn()} home={vi.fn()}/>)
    // No winner in the initial mock; the count appears for a completed match.
    expect(results).not.toContain('of 4 voted')
  })
})
