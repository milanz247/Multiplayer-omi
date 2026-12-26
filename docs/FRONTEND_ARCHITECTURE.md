# Frontend architecture

The React and strict TypeScript app runs under Vite in development and is embedded in the Go binary for production. Its Fetch requests and native WebSockets use the same origin as the frontend. The Vite development server forwards both HTTP requests and upgrades to the existing Go process on port 8080.

| Module | Responsibility |
| --- | --- |
| `protocol.ts` | Zod validation for backend envelopes, room/game DTOs and presentation event bodies |
| `api.ts` | Access token in memory, persistable refresh secret, coordinated token renewal, checked Fetch and idempotent REST mutations |
| `state.ts` | Focused auth, network, room, game, action and presentation slices with selector subscriptions |
| `home.tsx`, `lobby.tsx`, `table.tsx` | Room flows and table rendering from server-authoritative snapshots |
| `worker.js`, `vite.config.ts`, `pwa.ts` | Build-versioned public asset allowlist, offline shell, install prompt and user-controlled updates |
| `frontend/embed.go` | Exact SPA routes and cache headers, while the existing API and health paths are delegated to Go |

The CSS uses Tailwind’s local build pipeline and responsive component styles. Motion renders state-driven animation on top of snapshots. The table code is loaded when a user opens a match.

## State and action flow

```mermaid
sequenceDiagram
  participant Player
  participant App
  participant Go
  App->>Go: POST /ws/ticket with access lease
  App->>Go: Upgrade with fresh ticket
  Go-->>App: connection.established
  App->>Go: GET /rooms/current and game state if present
  Player->>App: Choose a legal card
  App->>Go: game.card.play with game ID, version and request ID
  Go-->>App: Public game events and recipient-only snapshot
  Go-->>App: action.ack with request ID
```

A second server event at the same version remains eligible for presentation. A 384-entry event ID set deduplicates recent packets. The room’s game ID authorizes current snapshot selection and resets game-version tracking across rematches. A 16-event presentation buffer drops old events without delaying the latest snapshot. Card back counts come from public state. Every face-up local card and allowed action comes from the private snapshot. The app never computes trick winners, scoring or legal cards.

A single pending game action is sent at a time. An uncertain acknowledgment can trigger one identical retry on the same live socket. Reconnecting or changing the socket discards that attempt and asks for authoritative state before further input. Status-only and partial room events never overwrite complete snapshots. Room mutation retries use the same idempotency key.

## Identity and storage

The browser holds access credentials in memory and saves the guest profile, opaque refresh secret and expiry in origin-scoped local storage. This permits guest restoration after a browser restart. XSS, malicious extensions or access to the device profile can expose local storage. Keep production on HTTPS and deploy the integrated app on a dedicated origin. Logout clears local credentials even if revocation is unavailable. Use supported clients with Web Locks for cross-tab refresh serialization; refresh always uses a single in-flight operation per tab. A socket replaced by another tab stays disconnected until the player explicitly reconnects it.

The app stores a small local list of recent match IDs and summaries for each guest ID. It fetches history events with authorization and pagination. The API has no historical match-list endpoint, so the list contains matches observed on this device that finished while signed in.

## Dependency decisions and limitations

The offline npm cache did not contain Zustand, React Router, Vite PWA Plugin or React Testing Library and the registry was unavailable. The app uses React’s `useSyncExternalStore`, a small History API router, a Vite build plugin with a versioned service worker, and React server-rendered component checks with Playwright interaction coverage. These are explicit substitutions for the unavailable packages. See the frontend test report for what ran.
