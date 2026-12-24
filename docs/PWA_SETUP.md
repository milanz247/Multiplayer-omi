# Install and deploy the Omi PWA

Use Node.js 22.12 or later, npm, Go 1.26, and MySQL 8. Production uses the Go binary alone for application traffic. MySQL remains on the private service network.

## Development

1. Configure the database as described in [deployment](DEPLOYMENT.md). Use the migration user with `go run ./cmd/server migrate`, then the restricted runtime account for `make backend-dev`.
2. Use one loopback hostname per page and relative API URLs. Same-origin requests through Vite or directly to Go do not require an allowlist entry. For a direct cross-origin client, set `ALLOWED_ORIGINS` to its exact origin and restart Go.
3. Run `make frontend-install`. In a separate terminal run `make dev` and open `http://localhost:5173`.

Vite proxies `/api/v1` and socket upgrades to `http://127.0.0.1:8080`, preserving the browser-facing `Host` and `Origin`. Go owns API preflight and CORS responses. Restart both Vite and Go after changing either configuration. Use one Go instance for the database. The development server does not register the service worker.

### Guest sign-in returns HTTP 403

In the previous policy, `internal/server/http.go` rejected a browser-origin request whenever its exact `Origin` was absent from `ALLOWED_ORIGINS`. A browser posting to Vite can send `Host: 127.0.0.1:5173` and `Origin: http://127.0.0.1:5173` with `Sec-Fetch-Site: same-origin`. Go rejected that request before guest validation if the allowlist was missing the origin. Vite’s old default development CORS middleware could add `Access-Control-Allow-Origin` before proxying, so the header alone did not show that Go had accepted the origin.

The shared HTTP and WebSocket policy now accepts a single matching loopback origin using the request’s actual Host and transport scheme. Other origins require an explicit entry. Forwarded headers, Referer and Sec-Fetch headers do not grant access. Caddy’s public HTTPS origin still needs an exact allowlist entry when it terminates TLS. A rejection returns `origin_not_allowed`, while room permission failures retain `forbidden`.

For a local probe that creates no guest or credentials, post a blank display name. Expect HTTP 400 with `invalid_display_name` through the matching frontend URL, or HTTP 403 with `origin_not_allowed` if the origin is untrusted.

```sh
curl -sS -i -H 'Origin: http://127.0.0.1:5173' -H 'Content-Type: application/json' \
  -d '{"display_name":" "}' http://127.0.0.1:5173/api/v1/auth/guest
```

## Integrated build

Run `make frontend-install`, then `make build` and `make run` with the runtime database environment in the shell. Open `http://localhost:8080`. Vite writes the app, manifest, icons and worker under `frontend/embed/dist` before Go embeds it. The generated directory is ignored in Git. Go can still build and serve the API when the directory is absent.

For Docker, configure the same MySQL secrets and mount points as in [deployment](DEPLOYMENT.md), then run `docker compose up --build -d`. The image builds the frontend with npm, embeds it in Go and runs as a non-root user. On a VPS, use the existing Caddy configuration and set `ALLOWED_ORIGINS` to your exact HTTPS app origin, such as `https://omi.example.com`. Apply environment changes to the backend container before sharing invite links.

## Install

- Android Chrome and compatible browsers can expose an install command from the app or browser menu. Menus vary with browser version and device.
- On iPhone, open the app in Safari, tap **Share**, then **Add to Home Screen**.
- Desktop browsers that support PWA installation display an install option in their toolbar or menu.
- Access production over HTTPS. Localhost is treated as secure by supported development browsers. A phone visiting a development machine’s plain HTTP LAN address typically cannot register a worker. Use a trusted HTTPS development origin when testing installation on a phone.

## Updates and offline behavior

The worker caches a versioned allowlist of bundled styles, scripts, artwork, icons and the HTML shell. Network routes, including API, metrics, WebSockets and health, are outside the cache. After an installation succeeds, the shell opens offline and displays a connection message. Live multiplayer needs a network and a backend. A waiting service-worker update offers a button and asks for confirmation during an active match.

If the shell loads but actions fail, check `/health/ready`, the browser’s allowed origin and WSS upgrades. If an old build remains active, use the update button outside a match. If a page was installed from Vite instead of the integrated build, reopen the integrated origin first.
