# Online two-player + two-bot Omi

1. Create room → select **2 + 2 Bots** → choose the match target.
2. Invite one friend with the usual room code. The other two seats are reserved
   for server-controlled bots. By default the humans are on opposite teams
   with one bot partner each. The host can assign seats to play together
   against two bots, or shuffle the four seats.
3. Both humans connect and tap Ready. The host starts. The exact same 32-card
   partnership Omi engine handles the deal, trump, legal cards, trick winners
   and scoring.
4. Go determines each bot move from that bot's private hand and the public
   state only. Its normal validated move is committed and broadcast with the
   existing versioned snapshots. No AI API, hidden-card inspection or client
   bot authority is used.
5. Both humans vote for a rematch; the bots join automatically. Voice chat
   includes only the two real players.

The new repeatable migration creates `room_modes` and `bot_players`
tables without altering existing room/player tables. Existing rooms remain
classic. The unique membership and seat constraints still apply. The room's
two bot identities are created atomically within its creation transaction and
persist in match history. Bot seats have no credentials or socket ownership.

The existing indexed deadline worker schedules bot turns (about 0.3 seconds,
longer for trick/deal animations) and commits moves through the same room
lock and transaction used for human commands. Its due time survives a
restart; overdue bot turns are actions, not human timeouts. A disconnected human can reconnect during the grace period; after that the server temporarily substitutes a bot while another human remains connected. Bot-only rooms close when the last
human leaves. A bot cannot become host, be removed individually, or be
impersonated through the public API.

Tests: game strategy legality, bot turn scheduling, human host transfer,
and a MySQL two-client protocol match with restart recovery, third-player
rejection, real indexed scheduling, accelerated subsequent bot turns, and
two-human rematch. Frontend practice mode and four-human matches remain
available.

## Faster online play and network handover

Bot think time is 300 ms for ordinary moves, 650 ms after a trick, and
750 ms after a deal. The indexed deadline worker polls every 100 ms (previously
250 ms). These are server scheduling targets, not guaranteed internet RTTs.
Card flight and trick collection animations are shortened and don't hold
the next input. The active game displays measured WebSocket round-trip latency.

The PWA probes its authenticated connection every three seconds during
visible live gameplay (ten seconds outside a game). A missing pong after
4.5 seconds triggers reconnect even if the operating system never sends
an offline event. Network changes, foregrounding and online events also
trigger a probe or reconnect. Fresh tickets are issued for each socket.
The server emits connection.ready after durable presence and current
snapshots have been queued. No repeated REST bootstrap requests are
necessary in the normal case. Outstanding commands have a bounded
20-second recovery window and are retransmitted with their original
request ID; the server returns the existing durable receipt when committed.
Existing server grace-period rules remain unchanged.
