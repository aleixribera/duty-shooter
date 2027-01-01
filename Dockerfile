# Build stage: install the workspace, build the range client (baking each map's
# lighting) and bundle the server. Its output is plain JavaScript and data, so it
# runs on the builder's own platform: under emulation the bake would take many times longer.

# The lighting bakes and the island's nav from an earlier build, each named by a hash of what it
# was built from, so an unchanged map skips minutes of work. Empty here; tools/release.sh passes the last
# build's as the `buildcache` context, and the `buildcache-out` stage hands them back.
FROM scratch AS buildcache

FROM --platform=$BUILDPLATFORM node:24-alpine AS build
WORKDIR /src
COPY package.json package-lock.json tsconfig.base.json ./
COPY packages/fps-core/package.json packages/fps-core/
COPY packages/fps-client/package.json packages/fps-client/
COPY apps/range/package.json apps/range/
COPY apps/server/package.json apps/server/
RUN npm ci
COPY --from=buildcache / apps/range/node_modules/.cache/
COPY packages ./packages
COPY apps ./apps
# The release, shown on the client's main menu as well as reported by /healthz.
ARG VERSION=dev
ENV VITE_VERSION=${VERSION}
RUN npm run build -w @duty-shooter/range && npm run build -w @duty-shooter/server

# What tools/release.sh keeps for the next build (`--target buildcache-out --output type=local`); never the image.
FROM scratch AS buildcache-out
COPY --from=build /src/apps/range/node_modules/.cache/ /

# Runtime stage: the bundled server, its one npm dependency (ws) and the static client.
FROM node:24-alpine
# The release (`git describe`), passed in by tools/release.sh and reported by /healthz.
ARG VERSION=dev
LABEL org.opencontainers.image.source="https://github.com/aleixribera/duty-shooter"
LABEL org.opencontainers.image.description="Duty Shooter: browser FPS with an authoritative 60 Hz server"
ENV NODE_ENV=production HOST=0.0.0.0 PORT=3000 DUTY_VERSION=${VERSION} EVENT_LOG=/data/events.jsonl
WORKDIR /app
# The event log's volume: the only writable path, owned by the user the server runs as.
RUN mkdir /data && chown node:node /data
VOLUME /data
# ws has no runtime dependencies of its own.
COPY --from=build /src/node_modules/ws ./node_modules/ws
COPY --from=build /src/apps/server/dist/main.js ./server/main.mjs
COPY --from=build /src/apps/server/dist/report.js ./server/report.mjs
COPY --from=build /src/apps/range/dist ./public
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=3s --start-period=10s CMD node -e "fetch('http://127.0.0.1:3000/healthz').then(r=>{if(!r.ok)process.exit(1)}).catch(()=>process.exit(1))"
CMD ["node", "server/main.mjs"]
