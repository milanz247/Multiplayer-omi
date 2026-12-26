#!/usr/bin/env bash
set -euo pipefail
# Private, disposable test profiles only. No debug listener on the game server.
dir=$(mktemp -d)
trap 'rm -rf "$dir"' EXIT
go test ./internal/server -run '^$' -bench '^BenchmarkPresidentDelivery$' -benchtime=2s -benchmem \
  -o "$dir/server.test" -cpuprofile "$dir/cpu" -memprofile "$dir/heap"
go tool pprof -top -nodecount=6 "$dir/server.test" "$dir/cpu"
go tool pprof -top -alloc_space -nodecount=6 "$dir/server.test" "$dir/heap"
