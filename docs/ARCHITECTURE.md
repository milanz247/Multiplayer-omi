# Architecture

```mermaid
flowchart LR
  Clients[Four protocol clients] --> Proxy[TLS reverse proxy]
  Proxy --> HTTP[Chi REST]
  Proxy --> WS[WebSocket transport]
  HTTP --> Service[Shared application commands]
  WS --> Service
  Timer[Indexed deadline worker] --> Service
  Service --> Engine[Pure Omi engine]
  Service --> SQL[(MySQL)]
  Service --> Hub[Bounded per-player queues]
  Hub --> WS
```

The modular monolith keeps durable room and game state in MySQL. The application reads each room in a transaction using a row lock. A fixed-size set of room mutexes serializes commit and broadcast on this process, and a separate fixed-size set serializes commands and connection ownership per player. Unrelated rooms normally proceed independently. Rooms that hash to the same mutex share its queue. There is no in-memory room cache.

Commands operate on a newly loaded snapshot. The server commits the snapshot, public event rows and request receipt together, then queues events and sends the acknowledgment. A lost acknowledgment can be retried with the same request ID and content. A reconnect or a snapshot request restores the latest state if a client misses a broadcast. MySQL-generated absolute UTC deadlines survive process restarts. Before accepting connections, recovery clears durable socket ownership and re-evaluates deadlines. The connection hub uses a bounded outgoing queue per socket and one socket per authenticated player.

```mermaid
stateDiagram-v2
  [*] --> WAITING_FOR_PLAYERS
  WAITING_FOR_PLAYERS --> SELECTING_TEAMS: four seats occupied
  SELECTING_TEAMS --> READY_TO_START: four connected and ready
  READY_TO_START --> SELECTING_TEAMS: player unready or disconnected
  READY_TO_START --> INITIAL_DEAL: host starts
  INITIAL_DEAL --> SELECTING_TRUMP
  SELECTING_TRUMP --> FINAL_DEAL
  FINAL_DEAL --> PLAYING
  PLAYING --> TRICK_COMPLETED: fourth play
  TRICK_COMPLETED --> PLAYING: fewer than eight tricks
  TRICK_COMPLETED --> HAND_COMPLETED: eighth trick
  HAND_COMPLETED --> INITIAL_DEAL: target unmet
  HAND_COMPLETED --> MATCH_COMPLETED: target met
  SELECTING_TRUMP --> PAUSED: deadline or required seat offline
  PLAYING --> PAUSED: deadline or required seat offline
  PAUSED --> SELECTING_TRUMP: resume trump selection
  PAUSED --> PLAYING: resume a turn
  PAUSED --> ABANDONED: grace elapsed or player leaves
```

Dealing, completed-trick and completed-hand phases are transient within a transaction. A crash leaves a complete stable snapshot before or after the entire transition. Sub-events carry individual plays, trick results, hand results and deal metadata for animations. Disconnects between those sub-events converge on the next committed stable phase.

A single process holds a MySQL advisory ownership lock on its own connection. Run one backend instance against a database and stop it before starting a replacement. Horizontal scaling would require coordinated room ownership with fencing and cross-instance socket routing. The ownership lock is an operational guard for this version.
