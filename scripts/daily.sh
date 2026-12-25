#!/usr/bin/env bash
set -euo pipefail
umask 077
cd "$HOME/omi-deploy"
exec 9>"$HOME/.omi-deploy.lock"
flock -w 600 9
dir="$HOME/.omi-backups"
mkdir -p "$dir"
out="$dir/daily-$(date -u +%F).sql.gz"
trap 'rm -f "$out.part"' EXIT
docker compose --project-name omi exec -T mysql sh -c 'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" mysqldump -uroot --single-transaction --set-gtid-purged=OFF --no-tablespaces "$MYSQL_DATABASE"' | gzip >"$out.part"
gzip -t "$out.part"
mv "$out.part" "$out"
find "$dir" -name 'daily-????-??-??.sql.gz' -type f -mtime +14 -delete
