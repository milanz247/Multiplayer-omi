# REST API

Base URL `https://omi.example.com/api/v1`. Use `http://127.0.0.1:8080/api/v1` locally. JSON requests use `Content-Type: application/json`. Protected requests carry `Authorization: Bearer <access_token>`. Bodyless mutation endpoints also accept an empty JSON object. For retriable room and match mutations, send an `Idempotency-Key` of 1–64 ASCII letters, digits, periods, underscores or hyphens and reuse it only for the same command.

| Method | Path under `/api/v1` | Body or result |
| --- | --- | --- |
| POST | `/auth/guest` | `{"display_name":"Nimali"}`, returns credentials, 201 |
| POST | `/auth/refresh` | `{"refresh_token":"<refresh_token>"}`, returns rotated credentials |
| POST | `/auth/logout` | Revoke session |
| GET | `/players/me` | Get own player profile |
| PATCH | `/players/me` | `{"display_name":"Nimali","avatar_id":"portrait-08"}` |
| POST | `/rooms` | Optional `{"mode":"duo","settings":{"target_tokens":5,"tie_bonus":"single"}}`, returns action and room, 201 |
| POST | `/rooms/join` | `{"room_code":"034921"}`, returns action and room |
| GET | `/rooms/current` | Current room |
| GET | `/rooms/{roomId}` | Room snapshot for a member |
| PATCH | `/rooms/{roomId}` | Host changes settings |
| DELETE | `/rooms/{roomId}` | Host closes lobby |
| POST | `/rooms/{roomId}/leave` | Release lobby seat |
| POST | `/rooms/{roomId}/ready` | `{"ready":true}` |
| POST | `/rooms/{roomId}/start` | Host starts after all human seats are connected and ready (bots are automatically ready) |
| POST | `/rooms/{roomId}/teams/assign` | `{"seats":["<seat0-id>","<seat1-id>","<seat2-id>","<seat3-id>"]}` |
| POST | `/rooms/{roomId}/teams/shuffle` | Host randomly reassigns four seats |
| POST | `/rooms/{roomId}/kick` | `{"player_id":"<member-id>"}` |
| GET | `/games/{gameId}` | Participant’s game snapshot |
| GET | `/games/{gameId}/state` | Same snapshot, suitable for recovery |
| GET | `/games/{gameId}/history?since_version=0` | Public events, `next_since_version`, `has_more` |
| POST | `/games/{gameId}/rematch` | Cast the caller’s rematch vote |
| POST | `/games/{gameId}/leave` | Leave and abandon an active match |
| POST | `/ws/ticket` | Single-use socket ticket and expiration |
| GET | `/ws` | Bearer-authenticated or ticket-authenticated upgrade |

`GET /health/live` checks the process. `GET /health/ready` checks MySQL. `GET /metrics` requires a separate operator bearer token and is disabled by default.

A successful response wraps its payload in `data`. A successful start receipt looks like this:

```json
{"data":{"room_id":"8309878e-79b6-4bb8-9fac-7da34bf8d596","game_id":"796dcf58-b657-4e76-b7a9-cdc824651427","state_version":1,"room_version":12,"duplicate":false}}
```

A conflict response contains a stable code and a server correlation identifier:

```json
{"error":{"code":"room_not_ready"},"request_id":"517d59be-02ea-4e77-8f1c-35faaa174084"}
```

Handle 400 (invalid input), 401 (authentication), 403 (permissions or `origin_not_allowed`), 404 (missing or inaccessible resource), 409 (state conflict), 413 (oversized), 415 (wrong media type), 429 (rate limited), 500 (unexpected failure) and 503 (unavailable). See the [OpenAPI contract](openapi.yaml) for schemas. The [curl collection](../scripts/api-collection.sh) exercises guest login, room creation, views, ticket issuance and cleanup.

In a `duo` room two bot seats are reserved automatically. The room mode is immutable; `classic` is the default. Each member has a `bot` flag. Bots have no client credentials, no socket and no voice channel; only two humans vote for a rematch.

Profile avatars are bundled presets (`auto` or `portrait-01` through `portrait-16`). Omitting `avatar_id` preserves the previous choice. Changes are persisted and broadcast to the waiting room. Profile editing returns 409 during an active match; completed-match names remain historical.
