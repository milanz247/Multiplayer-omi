# WebSocket protocol v1

Connect to `wss://omi.example.com/api/v1/ws` with an access-token bearer header or `?ticket=<single-use-ticket>`. Keep one connection per player. The latest connection replaces the previous one. The server sends RFC 6455 ping frames. Clients should let their WebSocket libraries respond with control-frame pongs. The optional JSON `ping` is a separate application message.

Each request is a JSON text object with `protocol_version: 1`, `type`, a fresh ASCII `request_id` of 1–64 characters, and the fields in the table. Use `[A-Za-z0-9._-]` for request IDs. Payload defaults to an empty object on commands that take no fields.

| Client event | Scope | Payload |
| --- | --- | --- |
| ping | Connection | `{}` |
| room.join | Connection | `{"room_code":"034921"}` |
| room.leave | room_id | `{}` |
| room.ready | room_id | `{"ready":true}` |
| room.start | room_id | `{}` |
| room.team.assign | room_id | `{"seats":["p0","p1","p2","p3"]}` using actual player UUIDs |
| room.team.shuffle | room_id | `{}` |
| game.trump.select | game_id, state_version | `{"suit":"S"}` |
| game.card.play | game_id, state_version | `{"card_id":"AS"}` |
| game.state.request | game_id | `{}` |
| game.reconnect | Optional game_id | `{}` |
| game.rematch.request | game_id | `{}` |
| game.rematch.accept | game_id | `{}` |

```json
{"protocol_version":1,"type":"game.card.play","request_id":"play-cd56a211","game_id":"796dcf58-b657-4e76-b7a9-cdc824651427","state_version":42,"payload":{"card_id":"AS"}}
```

Server envelopes include `event_id`, UTC `server_time` and `payload`. Scoped events include `room_id`, `game_id`, `room_version` or `state_version` where applicable. Replies echo the request ID. The server can emit multiple events for a single version. Deduplicate by event ID and render authoritative snapshots by version.

| Server event | Payload |
| --- | --- |
| connection.established | connection_id, player_id, access_expires_at, heartbeat_interval_ms |
| connection.replaced | Empty object followed by WebSocket close |
| connection.closing | Empty object followed by WebSocket close |
| room.created | Room snapshot |
| room.updated | Room snapshot, settings or status change, or removal reason |
| room.player.joined / room.player.left / room.player.ready | Member DTO |
| room.player.disconnected / room.player.reconnected | Member DTO |
| room.host.changed | host_player_id |
| team.updated | Member DTO array with new seats |
| game.started | Null; game_id is in the envelope |
| game.hand.dealt | hand_number, dealer_seat, first_seat, batch_size |
| game.trump.required | hand_number and selector seat |
| game.trump.selected | hand_number, seat and suit |
| game.turn.changed | hand_number, trick_number and next seat |
| game.card.played | hand_number, trick_number, play_order, play containing seat and card_id |
| game.trick.completed | hand_number, trick_number, plays, winning_seat, winning_team, tricks_won |
| game.hand.completed | hand_number, dealer_seat, trump_suit, trump_team, tricks_won, winning_team or null, tokens_earned |
| game.score.updated | scores and tie_bonus |
| game.paused | reason, seat and recovery_deadline |
| game.resumed | turn_deadline |
| game.completed | winning_team and scores |
| game.abandoned | reason |
| game.state.snapshot | Public game and exactly one recipient’s private hand/options |
| game.rematch.updated | Member DTO array containing rematch votes |
| action.ack | Durable receipt with room_id, room_version, game_id and state_version when applicable, and duplicate |
| error | Machine-readable code |
| pong | Empty object |

```json
{"protocol_version":1,"type":"game.card.played","event_id":"81c93cc7-7df8-41dc-b31f-d46166ab78e4","server_time":"2026-12-24T12:08:30Z","room_id":"8309878e-79b6-4bb8-9fac-7da34bf8d596","room_version":57,"game_id":"796dcf58-b657-4e76-b7a9-cdc824651427","state_version":43,"payload":{"hand_number":2,"trick_number":1,"play_order":1,"play":{"seat":0,"card_id":"AS"}}}
```

For mutations, snapshots and public events can arrive before the acknowledgment. Repeat the original request ID and content if its result is uncertain. A duplicate returns the original receipt, while differing content for that ID returns `request_id_reused`. A new card or trump command with an old or future version returns `stale_state` and a snapshot. Apply newer snapshots immediately. Recover from a missing event, version gap, timeout or socket replacement by requesting the latest snapshot over WS or REST.

Common gameplay errors include `out_of_turn`, `wrong_phase`, `must_follow_suit`, `card_not_owned`, `invalid_trump`, `inactive_game`, `deadline_elapsed`, `room_not_ready`, `room_full` and `connection_required`. The request envelope is limited to 8 KiB. Flooding or falling behind the outgoing queue can close the socket.

### Reconnect synchronization barrier

After `connection.established`, the server commits presence, queues the
current room/game snapshots, then emits `connection.ready` (with the
current room ID/version if seated; otherwise no room ID). Clients should
wait for this marker before enabling gameplay controls or replaying an
unacknowledged action. The marker is additive to protocol v1.
A foreground client can measure RTT with the existing JSON ping/pong
request ID and reopen with a fresh ticket if the application is unresponsive.
Reconnect retries must preserve the original command request ID and payload.
