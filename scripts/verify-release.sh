#!/usr/bin/env bash
# Read-only smoke checks. Does not create a guest, room, or voice session.
set -euo pipefail
base=${1:-https://omi.satahan.wiki}
dir=$(mktemp -d)
trap 'rm -rf "$dir"' EXIT
get() { curl -fsS --compressed --max-time 20 --retry 2 "$base/$1" -o "$dir/$2"; }
get health/ready ready
get '' home
get sw.js worker
grep -q 'OMI_OFFLINE' "$dir/worker"
entry=$(grep -oE 'assets/index-[A-Za-z0-9_-]+\.js' "$dir/home" | head -1)
grep -Fq "/$entry" "$dir/worker"
get "$entry" app
grep -q 'omi.play' "$dir/app" || {
  state=$(grep -oE 'assets/state-[A-Za-z0-9_-]+\.js' "$dir/home" | head -1)
  get "$state" state
  grep -q 'omi.play' "$dir/state"
}
engine=$(grep -oE 'assets/president-[A-Za-z0-9_-]+\.wasm' "$dir/worker" | head -1)
get "$engine" engine
test "$(od -An -tx1 -N4 "$dir/engine" | tr -d ' ')" = 0061736d
echo "Verified readiness, shell, multiplayer timing and offline engine: $entry"
