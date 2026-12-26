#!/usr/bin/env bash
set -euo pipefail
: "${OMI_TEST_MYSQL_DSN:?Use a disposable local schema}"
[[ "$OMI_TEST_MYSQL_DSN" == *'@tcp(127.0.0.1:'*')/omi_integration?'* ]] || { echo "Expected isolated CI schema"; exit 1; }
if [[ $(ulimit -Sn) != unlimited ]] && (( $(ulimit -Sn) < 4096 )); then ulimit -Sn 4096; fi
OMI_DISPOSABLE_LOAD=1 go test -count=1 -timeout=5m -v ./internal/server -run '^TestMySQLSocketLoad$'

# Exercise actual rooms separately from the connected-client ping test.
if [[ "${GITHUB_EVENT_NAME:-}" == pull_request ]]; then
  bash scripts/stability-load.sh 50
  if [[ "${GITHUB_HEAD_REF:-}" == phase16/stability ]]; then
    for size in 100 250 500; do
      bash scripts/stability-load.sh "$size"
    done
  fi
fi
