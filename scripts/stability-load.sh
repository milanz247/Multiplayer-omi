#!/usr/bin/env bash
# Only run against a disposable local integration database.
set -euo pipefail
[[ "${OMI_TEST_MYSQL_DSN:-}" == *'@tcp(127.0.0.1:'*')/omi_integration?'* ]] || exit 2
rooms=${1:-50}
case "$rooms" in 50|100|250|500) ;; *) exit 2;; esac
if [[ $(ulimit -Sn) != unlimited ]] && (( $(ulimit -Sn) < 8192 )); then ulimit -Sn 8192; fi
export OMI_LOAD_ROOMS="$rooms"
go test -timeout=30m -parallel="$rooms" -count=1 -v ./internal/server -run '^TestMySQLConcurrentRooms$'
