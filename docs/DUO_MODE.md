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

The existing indexed deadline worker schedules bot turns (about 0.8 seconds,
longer for trick/deal animations) and commits moves through the same room
lock and transaction used for human commands. Its due time survives a
restart; overdue bot turns are actions, not human timeouts. Human disconnect
and grace-period behavior is unchanged. Bot-only rooms close when the last
human leaves. A bot cannot become host, be removed individually, or be
impersonated through the public API.

Tests: game strategy legality, bot turn scheduling, human host transfer,
and a MySQL two-client protocol match with restart recovery, third-player
rejection, real indexed scheduling, accelerated subsequent bot turns, and
two-human rematch. Frontend practice mode and four-human matches remain
available.
