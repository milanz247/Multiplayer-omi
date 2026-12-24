# GitHub Actions → CloudPanel VPS

The existing Dockerfile embeds React in the Go executable. This pipeline tests
the frontend, Go packages, and real HTTP/WebSocket integration against a disposable
MySQL 8 container, then builds that existing Docker image. On authorized deploys
it transfers the verified image over SSH, not a source build on the VPS. MySQL
persists in the existing Compose named volume. No separate frontend container
or Node.js runtime on the VPS is required.

## One-time VPS bootstrap

1. Confirm `uname -m`, Ubuntu/Debian version, and `docker version` plus
   `docker compose version`. Use a recent Compose v2 supporting `--wait`.
   Install Docker from its official instructions if missing. Do not replace
   CloudPanel's Nginx or expose port 3306. This stack deliberately uses its own
   MySQL 8 container, separate from CloudPanel's existing database service.
2. Provision a dedicated, trusted deployment user with an SSH key and access
   to Docker. Docker daemon access is effectively root-equivalent; only grant
   it to a trusted dedicated account, not other CloudPanel site users. Do not
   weaken SSH authentication, enable password login, or use a personal root
   credential in GitHub Actions.
3. As that deployment user:

   ```bash
   git clone https://github.com/milanz247/Multiplayer-omi.git "$HOME/omi-deploy"
   cd "$HOME/omi-deploy"
   umask 077
   cp -n .env.example .env
   chmod 600 .env
   nano .env
   ```

   Set these values with unique strong passwords (run `openssl rand -hex 24`
   three times). Never put the example passwords or real secrets in Git.

   ```dotenv
   APP_ENV=production
   SERVER_PORT=8080
   MYSQL_DATABASE=omi_game
   MYSQL_PASSWORD=<unique-runtime-password>
   MYSQL_MIGRATOR_PASSWORD=<unique-migrator-password>
   MYSQL_ROOT_PASSWORD=<unique-database-root-password>
   ALLOWED_ORIGINS=https://700.lk
   TRUST_PROXY=false
   ```

   Replace 700.lk with the actual site domain. The existing Compose file maps
   the backend to 127.0.0.1:8080 and connects to its internal mysql service.
   If 8080 is already occupied, choose a free host port and update the proxy.
   Keep the same Compose project name `omi` and the same database secrets on
   every deployment. Never use `docker compose down -v` on this installation.
   Do not copy the local dev .env or old root password into production.

4. CloudPanel: Sites → Add Site → Create a Reverse Proxy; set domain to the
   real domain, upstream to `http://127.0.0.1:8080` (or chosen port). Configure
   its DNS record, then issue SSL/TLS → New Let's Encrypt Certificate. Verify
   the site vhost passes the original Host, WebSocket Upgrade/Connection,
   and a suitable proxy timeout. Leave CloudPanel's other sites untouched.
   Keep `TRUST_PROXY=false` initially; enabling it requires Nginx to overwrite
   X-Real-IP and the backend to be accessible only through the trusted proxy.

## GitHub settings

Repository Settings → Environments → create `production`. Create these
environment secrets directly in GitHub:

| Secret | Value |
|---|---|
| OMI_SSH_HOST | VPS public IP or SSH hostname |
| OMI_SSH_USER | Dedicated deployment user |
| OMI_SSH_PRIVATE_KEY | Dedicated private SSH key (never send in chat) |
| OMI_SSH_KNOWN_HOSTS | Verified complete known_hosts line for the VPS |

Generate a dedicated key on a trusted computer (`ssh-keygen -t ed25519 -f ~/.ssh/omi_ci`).
Install only its public key in the chosen user's authorized_keys. Verify the
server host key using a trusted existing SSH session/server console, then save
the matching known_hosts line in GitHub. Do not trust an unverified ssh-keyscan
result or disable StrictHostKeyChecking. The private key must be usable by
the unattended job; protect it as an environment secret and rotate when needed.

Set repository Actions variables:
- OMI_ARCH = amd64 for x86_64 (default) or arm64 for aarch64.
- OMI_SSH_PORT = 22 (default) or the actual SSH port.
- OMI_AUTO_DEPLOY = false initially.

## First deployment and subsequent pushes

After this patch is reviewed and merged to main, the verify job runs on pull
requests and main pushes. It consults no production secrets on PRs.

In Actions → OMI CI and CloudPanel deployment → Run workflow, choose main
and check deploy. This only deploys when all automated checks pass and the
production environment permits the job. The first deployment pulls MySQL,
creates the database volume, backs up the database, runs migrations, starts
the prebuilt OMI image and checks container readiness.

Verify the public site, guest sign-in, WebSocket connection and a four-device
match. A browser/HTTPS live end-to-end test is still required; CI's four-client
protocol test is not that live test.

After successful verification, set OMI_AUTO_DEPLOY=true to deploy automatically
on successful main pushes. Set it false to pause automatic deployment.
Use a protected production environment and require approval if desired.

## Operations

From `~/omi-deploy` on the VPS:
```bash
docker compose -p omi ps -a
docker compose -p omi logs --tail=100 backend
curl -fsS http://127.0.0.1:8080/health/ready
curl -fsS https://700.lk/health/ready
```

Deployments are serialized; brief application downtime is expected during
backup and migration. Protected backups are retained in ~/.omi-backups and
contain sensitive recovery state. Restrict them, copy to encrypted backup
storage, and establish a retention policy. An image tagged
omi-backend:rollback is kept, but do not automatically downgrade to it after
a migration: review schema compatibility and restore a verified backup if
necessary. Keep the production database persistent and avoid exposing it.

The pipeline has not been executed against the actual VPS until you complete
the bootstrap and trigger it. If Docker, package installation or integration
tests fail, CI blocks deployment.
