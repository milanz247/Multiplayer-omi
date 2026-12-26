#!/usr/bin/env bash
# Run as the dedicated deployment user, not root. The Docker daemon must be
# accessible to that account. Only the isolated OMI Compose project is changed.
set -Eeuo pipefail
umask 077
sha=${1:-}
[[ "$sha" =~ ^[0-9a-f]{40}$ ]] || { echo "Expected a full commit SHA"; exit 1; }
app="$HOME/omi-deploy"
backup="$HOME/.omi-backups"
mkdir -p "$backup"
exec 9>"$HOME/.omi-deploy.lock"
flock -n 9 || { echo "A deployment is already running"; exit 1; }
cd "$app"
test -f .env || { echo "Missing $app/.env; complete VPS bootstrap first"; exit 1; }
grep -qx 'APP_ENV=production' .env || { echo "Set APP_ENV=production in the server .env"; exit 1; }
test -z "$(git status --porcelain --untracked-files=no)" || { echo "Deployment checkout has tracked changes"; exit 1; }
docker image inspect "omi-backend:$sha" >/dev/null
git fetch origin main
[[ "$(git rev-parse FETCH_HEAD)" == "$sha" ]] || { echo "This release is no longer the latest main commit"; exit 1; }
git checkout --detach "$sha"
docker compose config --quiet
# Use an explicit project name to prevent collisions with other CloudPanel sites.
compose=(docker compose --project-name omi --env-file "$app/.env")
"${compose[@]}" up -d --wait --wait-timeout 180 mysql
# Stop the old backend before backup/migration: only one backend may own this DB.
"${compose[@]}" stop backend
snapshot="$backup/omi-$(date -u +%Y%m%dT%H%M%SZ)-${sha:0:12}.sql.gz"
partial="$snapshot.partial"
if ! "${compose[@]}" exec -T mysql sh -c 'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" mysqldump -uroot --single-transaction --set-gtid-purged=OFF --no-tablespaces --default-character-set=utf8mb4 "$MYSQL_DATABASE"' | gzip -1 > "$partial"; then
  rm -f "$partial"
  echo "Backup failed; backend remains stopped. Investigate before continuing."
  exit 1
fi
gzip -t "$partial"
mv "$partial" "$snapshot"
# Keep a previous image for manual recovery only. Never reverse a DB migration
# automatically; an older binary may not be compatible with a newer schema.
if docker image inspect omi-backend:local >/dev/null 2>&1; then
  docker tag omi-backend:local omi-backend:rollback
fi
docker tag "omi-backend:$sha" omi-backend:local
"${compose[@]}" run --rm -T --no-deps --pull never migrate
"${compose[@]}" up -d --no-build --no-deps --force-recreate --wait --wait-timeout 120 backend
"${compose[@]}" ps -a
# Check through the published loopback port as well as the container healthcheck.
endpoint=$("${compose[@]}" port backend 8080)
[[ "$endpoint" =~ ^127\.0\.0\.1:[0-9]+$ ]] || { echo "Expected loopback-only binding"; exit 1; }
for path in health/ready index.html sw.js; do
  curl --noproxy "*" -fsS --max-time 10 --retry 2 "http://$endpoint/$path" -o /dev/null
done
echo "Readiness and PWA routes verified"
echo "Deployed $sha; database backup retained at $snapshot"
if command -v crontab >/dev/null && (crontab -l >"$backup/schedule" 2>"$backup/cron-error" || grep -q 'no crontab' "$backup/cron-error"); then
  if ! grep -Fq 'omi-deploy/scripts/daily.sh' "$backup/schedule"; then
    echo '17 3 * * * bash "$HOME/omi-deploy/scripts/daily.sh" >>"$HOME/.omi-backups/daily.log" 2>&1' >>"$backup/schedule"
    crontab "$backup/schedule" || echo "Cron registration failed"
  fi
  rm -f "$backup/schedule" "$backup/cron-error"
else
  echo "Daily cron unavailable"
fi

# Print configuration presence only. Never write env or credentials to logs.
if ! "${compose[@]}" config --format json | python3 -c '
import json,sys
env=json.load(sys.stdin)["services"]["backend"]["environment"]
for name,keys in [("TURN",["VOICE_TURN_URLS","VOICE_TURN_SECRET"]),("Metrics",["METRICS_TOKEN"])]:
    print(name, "configured" if all(env.get(k) for k in keys) else "not configured")
'; then
  echo "Optional service configuration check unavailable"
fi
