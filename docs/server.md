# Server guide

The server is a small Node program with the web app on top. It holds your account, your list of calendars and your settings.

- [Install with Docker](#install-with-docker)
- [First sign-in](#first-sign-in)
- [HTTPS](#https)
- [Settings](#settings)
- [Sign in through a login proxy](#sign-in-through-a-login-proxy)
- [Find CalDAV servers in Docker](#find-caldav-servers-in-docker)
- [Update](#update)
- [Upgrading from 0.4.37 or older](#upgrading-from-0437-or-older)
- [Backup and restore](#backup-and-restore)
- [Without Docker](#without-docker)

## Install with Docker

You need Git and Docker with Compose. There is no ready-made image to pull: the first start builds one from the code.

```sh
git clone https://github.com/userofit123/calendar.git
cd calendar
docker compose up -d --build
```

Calendar now answers on port 8080. Its data is in `./data`, which belongs to user 1000, the user it runs as.

Put your own settings in a file named `docker-compose.override.yml` beside `docker-compose.yml`. Compose reads both, and an
update can't collide with your changes:

```yaml
services:
  calendar:
    environment:
      CALENDAR_SETUP_CODE: a-code-only-you-know
```

Run `docker compose up -d` after each change.

## First sign-in

Open `http://<server>:8080` and choose a name and a password of at least 8 characters.

The first account is the owner's, and nobody else can be added. If others can reach the server before you sign up, set
`CALENDAR_SETUP_CODE` before the first start: the first account must then give that code.

Next, add your calendars: Settings → Calendars, or [the guide](calendars.md).

## HTTPS

Signing in sends your password, and every request after it carries a sign-in key. Use HTTPS for anything other than
your own computer. Browsers also allow notifications and installing the web app only over https (or on `localhost`).
On plain http the app shows a warning on the sign-in screen and in Settings.

### Behind a reverse proxy

Caddy, Traefik, nginx or Nginx Proxy Manager can do HTTPS in front of Calendar. With the proxy on the same machine, open
port 8080 to that machine only, in `docker-compose.override.yml`:

```yaml
services:
  calendar:
    ports: !override
      - "127.0.0.1:8080:8080"
    environment:
      BEHIND_HTTPS_PROXY: "1"
```

`!override` needs Docker Compose 2.24.4 or newer. `BEHIND_HTTPS_PROXY` hushes the plain-http warning in the log.

Caddy:

```
calendar.example.com {
	reverse_proxy 127.0.0.1:8080
}
```

nginx, inside your `server` block:

```nginx
location / {
    proxy_pass http://127.0.0.1:8080;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_buffering off;        # changes show at once on your other devices
    client_max_body_size 12m;   # wallpaper photos and calendar files
}
```

If the proxy runs in a container, put both on one Docker network and send it to `calendar:8080`.

Behind a proxy, every sign-in seems to come from the proxy's address. Set `TRUSTED_PROXIES` to that address and Calendar
reads the visitor's own address from `X-Forwarded-For`, for the log and for its limit on wrong passwords.

### With its own certificate

Calendar can serve HTTPS itself, on the same port. Put the certificate and its key (PEM files) in a `certs` folder:

```yaml
services:
  calendar:
    environment:
      TLS_CERT: /certs/cert.pem
      TLS_KEY: /certs/key.pem
    volumes:
      - ./certs:/certs:ro
```

User 1000 must be able to read both files. Calendar reads them when it starts, so restart it after renewing:
`docker compose restart calendar`.

## Settings

All are optional environment variables.

| Name | What it does |
|---|---|
| `CALENDAR_SETUP_CODE` | A code the first account must give |
| `CALENDAR_SECRET_KEY` | The key that encrypts saved passwords: 64 hex characters, for example from `openssl rand -hex 32`. Unset: Calendar makes one in `data/secret.key` |
| `BEHIND_HTTPS_PROXY` | `1`: a proxy does HTTPS, so don't warn about plain http |
| `TLS_CERT`, `TLS_KEY` | The certificate and key for serving HTTPS itself |
| `TRUSTED_PROXIES` | Addresses of your proxies, such as `172.30.0.10` or `172.18.0.0/16` |
| `AUTH_HEADER` | The header a login proxy puts the person's name in, such as `Remote-User` |
| `AUTH` | `"off"` (with the quotes, in YAML) turns sign-in off. Only when something else already protects Calendar |
| `ALLOWED_HOSTS` | With sign-in off: the names Calendar answers to, with commas, such as `calendar.example.com`. IP addresses and home network names (one word, or ending in `.local`, `.lan`, `.home`, `.home.arpa` or `.internal`) always work |
| `DOCKER_HOST` | A Docker socket proxy, for [finding CalDAV servers](#find-caldav-servers-in-docker) |
| `HOST_NAME` | This machine's name or address, tried too when looking for those CalDAV servers by their published port, and shown in the addresses for your other devices |
| `HOME_LINKS` | `all`: anyone who can sign in may add links on your home network. Unset: only the owner may |
| `PUSH_SUBJECT` | The contact address given to browsers' push services, as `mailto:` or `https:`. Unset: this project's page |
| `RELEASE_TOKEN` | A GitHub token for looking up new versions, needed only if the releases are in a private repository. A fine-grained one that can only read that repository's contents is enough |
| `PORT`, `LISTEN_HOST`, `DATA_DIR` | Port (8080), address to listen on (all), and data folder. For running [without Docker](#without-docker) |
| `WEB_DIR` | The folder with the built web app (`dist`). For running without Docker |
| `CALENDAR_IN_CONTAINER` | `1` or `0`: whether Calendar runs in a container. It finds out by itself, and the Docker image sets it |

## Sign in through a login proxy

With Authelia, Authentik or a similar service in front, Calendar can take the person's name from its header:

```yaml
services:
  calendar:
    environment:
      AUTH_HEADER: Remote-User
      TRUSTED_PROXIES: 172.30.0.10
```

- Both are needed: Calendar believes the header only when it comes from an address in `TRUSTED_PROXIES`.
- Set this up before making an account. The first name that comes through becomes the owner. An account made with a
  password keeps using its password.
- Make sure Calendar can be reached only through the proxy.
- The proxy must pass on the `Host` header, or send the name you open Calendar by in `X-Forwarded-Host`. Otherwise Calendar
  takes its own page for another website and refuses it.

## Find CalDAV servers in Docker

Calendar can suggest the CalDAV servers that run in other containers on the same host. It reads Docker's container list
through a read-only socket proxy. In [`docker-compose.yml`](../docker-compose.yml), remove the `#` in front of the `socket-proxy`
lines and of `DOCKER_HOST`, then run `docker compose up -d`.

When Docker is there but doesn't answer or refuses, admins see why in Settings → Calendars, under Calendar server. If the
proxy refuses, check that it has `CONTAINERS: 1`.

If such a server uses a certificate of its own, Calendar trusts it the first time you use it, and from then on accepts only
that certificate. A CalDAV server on the host itself can be reached at `http://host.docker.internal:<port>`.

## Update

Settings → About says when a newer version is out. In the `calendar` folder:

```sh
git pull
docker compose up -d --build
```

Your data stays in `./data`. Make a [copy of it](#the-whole-server) first if you want a way back. To go to a particular
version, use its tag: `git checkout v0.4.37`, then build as above. `git checkout main` returns to the newest.

## Upgrading from 0.4.37 or older

Update as above. Your account, sign-ins, calendars, saved passwords and settings carry over. Check these:

- **Sign-in off** (`AUTH: "off"`): Calendar now answers only to IP addresses and home network names. If you open it by
  another name, set `ALLOWED_HOSTS` first. See [Settings](#settings).
- **Sign-in through a login proxy:** the proxy must pass on the `Host` header or send `X-Forwarded-Host`. See
  [Sign in through a login proxy](#sign-in-through-a-login-proxy).
- **Backups of `data`:** only the user Calendar runs as can read the files. Use `sudo` or that user.
- **A CalDAV server that keeps your calendars on a second server:** that second server needs a valid certificate.
- **Without Docker:** you need Node 22.13 or newer. Run `npm ci` and `npm run build` again after `git pull`.

## Backup and restore

### The whole server

Copy the `data` folder while Calendar is stopped:

```sh
docker compose stop calendar
sudo tar czf calendar-data.tar.gz data
docker compose start calendar
```

If you made a `docker-compose.override.yml` or a `certs` folder, add their names at the end of the `tar` line.

To restore, on the same server or a new one, in the `calendar` folder:

```sh
docker compose down
sudo mv data data-old                  # only if there is one
sudo tar xzf calendar-data.tar.gz
docker compose up -d --build
```

- **Keep the copy private.** It holds your account, your sign-ins and the addresses of your calendars.
- **Saved passwords** (CalDAV passwords and Priore keys) are encrypted with `data/secret.key`, or with `CALENDAR_SECRET_KEY`
  if you set it. Without that key they can't be used, but they stay saved and work again once it is back. A `CALENDAR_SECRET_KEY` isn't in `data`: copy the file you
  keep it in too, such as `docker-compose.override.yml`.
- **Events in CalDAV calendars** live on your CalDAV server. Back that up too.

### From inside the app

Settings → Backup → **Download a backup** saves one file with your calendars' events, your usual reminders and your holiday
lists. It leaves out passwords, keys and Priore tasks. CalDAV events go from 5 years back to 5 years ahead.

To put it back:

1. In Settings → Backup, choose **Put a backup back** and pick the file.
2. Press **Put back** to restore your usual reminders and holiday lists.
3. Under **Where the events go**, keep **A calendar of its own**, or pick one of your CalDAV calendars. The choice shows
   once you have added a CalDAV calendar in Settings → Calendars.
4. Press **Add its events** for each calendar.
5. Add your links, Priore accounts and CalDAV servers again: the file has no passwords or addresses.

The same page saves one calendar as an `.ics` file, and adds the events of an `.ics` file.

## Without Docker

You need Node 24 (22.13 or newer works too). The server itself has no other dependencies; building the web app does.

```sh
git clone https://github.com/userofit123/calendar.git
cd calendar
npm ci
npm run build
npm start
```

It listens on port 8080 and keeps its data in `./data`. Set the variables above to change that, for example
`PORT=9000 DATA_DIR=/srv/calendar npm start`.

To skip the build, unpack `calendar-web-x.y.z.zip` from the release of the same version into a folder and start with
`WEB_DIR=<that folder> npm start`.
