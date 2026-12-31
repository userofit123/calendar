# Development

Watch Calendar at **https://calendar.local** while you work on it. Saved changes show at once: the page reloads the parts
that changed, and the server restarts by itself.

## Start and stop

Needs Docker, and once per computer the shared network: `docker network create proxy`.

```sh
docker compose -f docker-compose.dev.yml up -d      # start (installs packages first)
docker compose -f docker-compose.dev.yml logs -f    # watch the logs
docker compose -f docker-compose.dev.yml down       # stop
docker compose -f docker-compose.dev.yml down -v    # stop, and empty its accounts and calendars
```

Without the proxy below, the same app is at http://127.0.0.1:8797.

| Container | What it does |
|---|---|
| `calendar-dev` | Vite (`src/`, live reload) and the server (`server/`, started again by `scripts/dev-server.mjs`) |
| `calendar-dev-volumes-1` | Gets the volumes ready on every `up`, then exits |

- **Its data is its own.** The first visit asks you to make an account; it and its calendars are kept in the Docker volume
  `calendar-dev_data`. It never sees `./data`.
- **Only the app's own files are in the container**, read only. Vite gives any file in its folder to whoever asks, so don't
  mount the whole checkout: `data/` holds real accounts and keys.
- After changing `index.html`, `vite.config.js`, `package.json` or `package-lock.json`, run
  `docker compose -f docker-compose.dev.yml restart web`. These are mounted one by one, and an editor that saves by
  replacing the file leaves the container with the old one.

## Name and HTTPS

- **Name** (once, needs sudo): `echo '127.0.0.1 calendar.local' | sudo tee -a /etc/hosts`
- **HTTPS** comes from a Caddy proxy on the external `proxy` network, with a certificate from mkcert. In the proxy's
  `certs` folder:

  ```sh
  mkcert -cert-file calendar.pem -key-file calendar-key.pem calendar.local
  ```

  In its Caddyfile:

  ```
  https://calendar.local {
  	tls /etc/caddy/certs/calendar.pem /etc/caddy/certs/calendar-key.pem
  	encode zstd gzip
  	reverse_proxy calendar-dev:5173
  }
  ```

  Check the file and load it, without restarting the proxy that other sites use:

  ```sh
  docker exec caddy-proxy caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile
  docker exec caddy-proxy caddy reload   --config /etc/caddy/Caddyfile --adapter caddyfile
  ```

Notifications and installing the app need https or `localhost`. The service worker is only in the built app, so check
offline use and Web Push with `npm run build` and `npm start`.

## Checks

```sh
npm test
npm run build
npm run build:demo && npm run build:android   # when src/ or server/ code they share changed
```

Screen checks run on the built app, with a server of their own and data that is thrown away. They use
Playwright, which `npm install` brings; its browser is installed once with `npx playwright install chromium`:

```sh
D=$(mktemp -d)
AUTH=off DATA_DIR="$D" PORT=8099 node server/index.js & SERVER=$!
CALENDAR_URL=http://localhost:8099/ node e2e/smoke.cjs
kill "$SERVER"; rm -rf "$D"
```

The Release workflow gives that server one calendar that can't be reached, so the month shows instead of the first-visit
welcome. Copy its `calendar.json` line from `.github/workflows/release.yml` to check the same way.
