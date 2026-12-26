#!/usr/bin/env bash
set -euo pipefail
: "${OMI_TEST_MYSQL_DSN:?Use only a disposable test schema}"
go test -race -count=3 -v -timeout=20m ./internal/server -run 'TestIndependentPresidentWrites|TestMySQLConcurrentRooms'
