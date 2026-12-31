FROM node:22-alpine AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci --no-audit --no-fund
COPY . .
RUN npm run build

# The server has no npm dependencies: it needs only Node, the built app (dist) and its own files.
FROM node:22-alpine
WORKDIR /app
# su-exec: the start script hands over from root to the "node" user once /data belongs to it
RUN apk add --no-cache su-exec && mkdir -p /data && chown node:node /data
COPY package.json ./
COPY --from=build /app/dist ./dist
COPY server ./server
COPY --chmod=755 <<'SH' /usr/local/bin/start-calendar
#!/bin/sh
# Calendar runs as the unprivileged "node" user. The data folder is handed over to it first, so a folder
# made by root (a fresh bind mount) doesn't leave Calendar unable to save.
set -e
if [ "$(id -u)" = "0" ]; then
  mkdir -p "${DATA_DIR:-/data}"
  [ "$(stat -c %U "${DATA_DIR:-/data}")" = "node" ] && [ -z "$(find "${DATA_DIR:-/data}" ! -user node -print -quit)" ] || chown -R node:node "${DATA_DIR:-/data}"
  exec su-exec node "$@"
fi
exec "$@"
SH
ENV PORT=8080 DATA_DIR=/data NODE_ENV=production CALENDAR_IN_CONTAINER=1
EXPOSE 8080
# https when the server has a certificate of its own (TLS_CERT and TLS_KEY). That certificate is for the server's own name,
# not 127.0.0.1, so this one request, which never leaves the container, takes any.
HEALTHCHECK --interval=60s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "require(process.env.TLS_CERT&&process.env.TLS_KEY?'https':'http').get({host:'127.0.0.1',port:process.env.PORT||8080,path:'/api/auth/status',rejectUnauthorized:false},r=>process.exit(r.statusCode===200?0:1)).on('error',()=>process.exit(1))"
ENTRYPOINT ["start-calendar"]
CMD ["node", "server/index.js"]
