# Deployment and operations

1. Install Docker Engine, Compose and Caddy on a Linux VPS. Set a DNS A/AAAA record to the VPS and permit ports 80 and 443 to Caddy.
2. Copy `.env.example` to `.env`. Set independent high-entropy hex secrets for the MySQL root, migrator and runtime accounts. Set `APP_ENV=production`. Add browser origins if applicable. Protect the env file with owner-only permissions.
3. Run `docker compose up --build -d`. MySQL initializes the named volume and runtime account on first boot. The migration service runs after MySQL becomes healthy. The backend starts after the migrations finish. MySQL has no published host port. The application port binds to loopback.
4. Adapt [the Caddyfile](../scripts/Caddyfile) to your domain. Caddy obtains TLS certificates and forwards the WebSocket upgrade. Keep the app on loopback when enabling `TRUST_PROXY=true`, and keep `X-Real-IP` overwritten by Caddy.
5. Check `curl -fsS https://omi.example.com/health/ready`. Inspect `docker compose ps -a` and `docker compose logs --tail=100 mysql migrate backend`.

Use `docker compose stop backend` before upgrading, then apply a backup, rebuild and run `docker compose up --build -d`. To run migrations explicitly, run `docker compose run --rm migrate`. To diagnose a failed upgrade, review the migration service exit status and inspect the schema ledger with the migration account.

## Backup and restoration

Use a dedicated backup account or the migrator to dump the application database. These commands use the root credential available inside the MySQL container and expect a shell with access to Docker.

```sh
umask 077
docker compose exec -T mysql sh -c 'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" mysqldump -uroot --single-transaction --set-gtid-purged=OFF --no-tablespaces "$MYSQL_DATABASE"' > omi-backup.sql
```

Restore into an empty database on a fresh volume or staging host with the corresponding Compose credentials. Stop the backend during the restore.

```sh
docker compose stop backend
docker compose exec -T mysql sh -c 'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" mysql -uroot "$MYSQL_DATABASE"' < omi-backup.sql
docker compose up -d backend
```

Backups include private recovery state and token digests. Restrict access, encrypt stored backups and validate restoration separately. Updating Compose env values with an existing volume does not rotate MySQL accounts; rotate the credentials in MySQL as part of an account change.

## Troubleshooting

- A failed readiness probe suggests a database outage or backend startup failure. Verify the database health and migration logs.
- A successful health request with a failed socket upgrade suggests the wrong URL, proxy settings, origin, expired access lease or consumed ticket. Request a new ticket for each attempted upgrade.
- A second backend instance exits if it cannot obtain the ownership lock. Stop the first instance and check that its database connection has closed.
- If all clients behind a reverse proxy rate-limit together, check that the proxy overwrites `X-Real-IP` and that trusted proxy mode is configured only behind that proxy.
