#!/bin/sh
# Smoke collection. Requires curl and jq and creates one guest and private room.
set -eu
base=${OMI_API_URL:-http://127.0.0.1:8080/api/v1}
call() {
  curl --fail-with-body --silent --show-error -H 'Content-Type: application/json' "$@"
}
session=$(call -X POST "$base/auth/guest" -d '{"display_name":"API smoke"}')
access=$(printf '%s' "$session" | jq -er '.data.access_token')
auth="Authorization: Bearer $access"
room=$(call -H "$auth" -X POST "$base/rooms" -d '{"settings":{"target_tokens":5,"tie_bonus":"accumulate"}}')
id=$(printf '%s' "$room" | jq -er '.data.room.room_id')
call -H "$auth" "$base/players/me" | jq -e '.data.player_id'
call -H "$auth" "$base/rooms/current" | jq -e '.data.room_id'
call -H "$auth" "$base/rooms/$id" | jq -e '.data.status'
call -H "$auth" -X POST "$base/ws/ticket" | jq -e '.data.ticket | length'
call -H "$auth" -X DELETE "$base/rooms/$id" | jq -e '.data.room_id'
call -H "$auth" -X POST "$base/auth/logout" | jq -e '.data'
