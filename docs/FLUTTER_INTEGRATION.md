# Flutter integration

Use `https://omi.example.com/api/v1` for REST and `wss://omi.example.com/api/v1/ws` for the real-time connection. Configure different base URLs per build flavor. Persist both tokens in platform secure storage. Serialize refreshes so two requests do not race with the one-time refresh credential.

```mermaid
sequenceDiagram
 participant App
 participant API
 participant Socket
 App->>API: POST /auth/guest
 API-->>App: Identity and credentials
 App->>API: POST /ws/ticket with access token
 API-->>App: One-time ticket
 App->>Socket: Upgrade
 Socket-->>App: connection.established
 App->>API: Create or join room
 Socket-->>App: room.updated
 App->>API: Ready and host starts after all ready
 Socket-->>App: Public action events and private snapshot
 App->>Socket: Play using latest game state_version
 Socket-->>App: Committed events, snapshot and action.ack
```

### Authentication and presence

`POST /auth/guest` accepts `{"display_name":"Nimali"}`. A response has this shape:

```json
{"data":{"player":{"player_id":"5ee80fc0-b3e9-40de-b6db-166604489032","display_name":"Nimali"},"access_token":"<access_token>","refresh_token":"<refresh_token>","access_expires_at":"2026-12-24T12:15:00Z","refresh_expires_at":"2027-01-23T12:00:00Z"}}
```

On app restart, use the persisted access token while valid. When expiry approaches, call `POST /auth/refresh` with `{"refresh_token":"<refresh_token>"}` and atomically store the returned pair, then reopen the WebSocket to renew its lease. Native clients can use a bearer header. Clients without custom handshake headers call `POST /ws/ticket`, receive `{"data":{"ticket":"<ticket>","expires_at":"2026-12-24T12:02:30Z"}}`, and connect using that ticket once. Always request a fresh ticket after a failed upgrade.

### Lobby

Create a room with `POST /rooms` and optional settings, then share its six-digit `data.room.room_code` as text to preserve leading zeroes. Other players call `POST /rooms/join` with `{"room_code":"034921"}`. These endpoints return `data.action` and `data.room`. Render members by seat, teams, host and connection state from room snapshots. The host can shuffle or place the four player IDs in seat order with `teams/assign`. Ready flags reset when seating or settings change. After each connected player calls `ready` with `{"ready":true}`, the host calls `start`. The receipt contains the new `game_id`.

### Gameplay

A recipient’s initial deal snapshot looks like this:

```json
{
  "protocol_version": 1,
  "type": "game.state.snapshot",
  "event_id": "81c93cc7-7df8-41dc-b31f-d46166ab78e4",
  "server_time": "2026-12-24T12:08:00Z",
  "game_id": "796dcf58-b657-4e76-b7a9-cdc824651427",
  "room_id": "8309878e-79b6-4bb8-9fac-7da34bf8d596",
  "state_version": 1,
  "room_version": 12,
  "payload": {
    "game_id": "796dcf58-b657-4e76-b7a9-cdc824651427",
    "room_id": "8309878e-79b6-4bb8-9fac-7da34bf8d596",
    "state_version": 1,
    "rules_version": "omi-1",
    "started_at": "2026-12-24T12:08:00Z",
    "turn_deadline": "2026-12-24T12:08:30Z",
    "turn_duration_ms": 30000,
    "players": [
      {"player_id":"5ee80fc0-b3e9-40de-b6db-166604489032","display_name":"Nimali","seat":0,"team":0,"ready":false,"connected":true,"rematch_accepted":false},
      {"player_id":"24a55c57-cb0b-46f4-8788-e97c67835086","display_name":"Amal","seat":1,"team":1,"ready":false,"connected":true,"rematch_accepted":false},
      {"player_id":"83a3593b-b9b0-4012-9aac-e15df564c276","display_name":"Kavi","seat":2,"team":0,"ready":false,"connected":true,"rematch_accepted":false},
      {"player_id":"bd29b3c1-855b-4dce-8ac1-a12bebbceace","display_name":"Devi","seat":3,"team":1,"ready":false,"connected":true,"rematch_accepted":false}
    ],
    "public": {
      "phase":"SELECTING_TRUMP","dealer_seat":3,"turn_seat":0,"hand_number":1,
      "card_counts":[4,4,4,4],"current_trick":[],"trick_number":1,"tricks_won":[0,0],
      "scores":[0,0],"tie_bonus":0,"settings":{"target_tokens":5,"tie_bonus":"accumulate"}
    },
    "private":{"hand":["AS","10S","KH","7C"],"legal_cards":[],"can_select_trump":true}
  }
}
```

The visible hand is only the local player’s. Animate four cards to each player in order using `game.hand.dealt.first_seat`, showing face-up art only for local cards. Use `private.can_select_trump` and `private.legal_cards` to enable input. Send the action using the current game ID and latest version:

```json
{"protocol_version":1,"type":"game.trump.select","request_id":"trump-001","game_id":"796dcf58-b657-4e76-b7a9-cdc824651427","state_version":1,"payload":{"suit":"S"}}
```

After trump selection the second deal event uses the same batch size. Animate plays and winners using `game.card.played` and `game.trick.completed`, highlight `public.turn_seat`, and display `public.tricks_won`, `public.scores`, and the carry. Derive countdowns from the UTC deadlines and the observed server clock offset. Snapshots must take effect regardless of animation progress. Freeze controls on `PAUSED` and show the grace deadline. Use `game.completed` and its winning team for victory animations.

### Reconnect and rematch

Retry with bounded exponential backoff and jitter. Reauthenticate as the same player, then reconnect. The server sends the current room and game snapshots. If a timeout paused the game while the same socket stayed open, send `game.reconnect` with the game ID to resume the required seat’s turn. If state is stale, use `game.state.request` or REST before submitting a new action. Resend a command with its original request ID only when its acknowledgment is missing. Keep version counters separate per game ID and ignore superseded snapshots.

After completion, each of the four players votes using rematch REST or WebSocket request/accept. Each event records only the caller’s own vote. Host team changes before the final vote reset the votes. With four connected votes, the same room receives a new match ID, starting version, score and deck. Use the prior game ID to read history. For more fields and statuses, see the [WebSocket protocol](WEBSOCKET_PROTOCOL.md) and [REST API](API.md).
