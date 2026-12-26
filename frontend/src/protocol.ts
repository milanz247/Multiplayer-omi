import { z } from 'zod'

const id = z.uuid()
const time = z.iso.datetime({ offset: true })
const version = z.number().int().positive()
const seat = z.number().int().min(0).max(3)
const team = z.union([z.literal(0), z.literal(1)])
const count = z.number().int().nonnegative()
const pair = z.tuple([count, count])
export const suit = z.enum(['S', 'H', 'D', 'C'])
export const card = z.string().regex(/^(A|K|Q|J|10|9|8|7)[SHDC]$/)
export const roomCode = z.string().regex(/^\d{6}$/)
export const settings = z.object({
  target_tokens: z.union([z.literal(5), z.literal(10)]),
  tie_bonus: z.enum(['single', 'accumulate']),
})
export const avatarChoices = ['auto', ...Array.from({ length: 16 }, (_, i) => 'portrait-' + String(i + 1).padStart(2, '0'))]
export const profile = z.object({ player_id: id, display_name: z.string(), avatar_id: z.string().regex(/^(auto|pic_[A-Za-z0-9_-]{12}|portrait-(0[1-9]|1[0-6]))$/).optional() })
export const credentials = z.object({
  player: profile, access_token: z.string().min(1), refresh_token: z.string().min(1),
  access_expires_at: time, refresh_expires_at: time,
})
export const roomMode = z.enum(['classic', 'duo'])
export type RoomMode = z.infer<typeof roomMode>
export const member = profile.extend({
  bot: z.boolean().optional(), substitute: z.boolean().optional(), seat, team, ready: z.boolean(), connected: z.boolean(), rematch_accepted: z.boolean(),
})
const seats = z.array(member).max(4).refine(entries =>
  new Set(entries.map(p => p.seat)).size === entries.length &&
  new Set(entries.map(p => p.player_id)).size === entries.length &&
  entries.every(p => p.team === p.seat % 2))
const phase = z.enum([
  'WAITING_FOR_PLAYERS', 'SELECTING_TEAMS', 'READY_TO_START', 'INITIAL_DEAL', 'SELECTING_TRUMP',
  'FINAL_DEAL', 'PLAYING', 'TRICK_COMPLETED', 'HAND_COMPLETED', 'MATCH_COMPLETED', 'PAUSED', 'ABANDONED',
])
export const room = z.object({
  room_id: id, mode: roomMode.optional(), room_code: roomCode, host_player_id: id, room_version: version,
  status: z.enum(['WAITING', 'READY', 'IN_PROGRESS', 'COMPLETED', 'CLOSED', 'EXPIRED']),
  phase, settings, members: seats, game_id: id.optional(),
})
export const play = z.object({ seat, card_id: card })
export const game = z.object({
  game_id: id, room_id: id, state_version: version, rules_version: z.string(),
  started_at: time, completed_at: time.optional(),
  turn_deadline: time.optional(), turn_duration_ms: z.number().int().positive().optional(), recovery_deadline: time.optional(), players: seats,
  public: z.object({
    phase, dealer_seat: seat, turn_seat: seat, hand_number: version, trick_number: version,
    trump_suit: suit.optional(), winning_team: team.optional(), settings,
    card_counts: z.tuple([count.max(8), count.max(8), count.max(8), count.max(8)]),
    current_trick: z.array(play).max(4), tricks_won: pair, scores: pair, tie_bonus: count,
  }),
  private: z.object({
    hand: z.array(card).max(8), legal_cards: z.array(card).max(8), can_select_trump: z.boolean(),
  }).refine(p => new Set(p.hand).size === p.hand.length && p.legal_cards.every(c => p.hand.includes(c))),
})
export const receipt = z.object({
  room_id: id, game_id: id.optional(), room_version: version, state_version: version.optional(), duplicate: z.boolean(),
})
export const roomAction = z.object({ action: receipt, room: room.optional() })
export const ticket = z.object({ ticket: z.string().min(1), expires_at: time })
export const packet = z.object({
  protocol_version: z.literal(1), type: z.string(), event_id: id, server_time: time,
  request_id: z.string().optional(), room_id: id.optional(), game_id: id.optional(),
  room_version: version.optional(), state_version: version.optional(), payload: z.unknown(),
})
export const historyPage = z.object({ events: z.array(packet), next_since_version: count, has_more: z.boolean() })
export const presence = z.object({ player_id: id, access_expires_at: time, heartbeat_interval_ms: version })
export const removal = z.object({ room_id: id, reason: z.enum(['CLOSED', 'EXPIRED', 'membership_ended']) })
export const fault = z.object({ code: z.string() })
export const dealt = z.object({ hand_number: version, first_seat: seat, dealer_seat: seat, batch_size: count.max(8) })
export const pauseNotice = z.object({ reason: z.string(), seat, recovery_deadline: time })
export const played = z.object({ hand_number: version, trick_number: version, play_order: version, play })
export const trickDone = z.object({ plays: z.array(play).length(4), winning_seat: seat, hand_number: version, trick_number: version })
export const handDone = z.object({ hand_number: version, tricks_won: pair, winning_team: team.nullable(), tokens_earned: count })
export type Credentials = z.infer<typeof credentials>
export type Profile = z.infer<typeof profile>
export type Room = z.infer<typeof room>
export type Game = z.infer<typeof game>
export type Settings = z.infer<typeof settings>
export type Suit = z.infer<typeof suit>
export type Packet = z.infer<typeof packet>
export type GameCommand = 'game.card.play' | 'game.trump.select' | 'game.reconnect' | 'game.rematch.accept' | 'game.rematch.request'
export type RoomCommand = 'room.join' | 'room.leave' | 'room.ready' | 'room.start' | 'room.team.assign' | 'room.team.shuffle'
export const relativeSeat = (local: number, other: number) => ['bottom', 'right', 'top', 'left'][(other - local + 4) % 4]
export const secondsLeft = (deadline: string, offset: number, now = Date.now()) => Math.max(0, Math.ceil((Date.parse(deadline) - now - offset) / 1000))
