# Deploying on the home server

The game runs as one container: the authoritative server, which also serves the built client and the WebSocket endpoint (`/ws`) on the same origin. A Battle Royale plays in a second Node process inside it, which the server starts when the Battle Royale screen first asks for one and stops after 3 minutes empty; it takes its players' connections under `/royale/` on the same address, and a crash in it leaves Play Online playing (ADR 0009). The image is tested and built at home. The home server pulls it by hand and runs it with Compose behind Tailscale Funnel on **HTTPS port 10000** (`https://<machine>.<tailnet>.ts.net:10000/`). The existing game on port 8443 and whatever is on 443 are not touched.

The server runs **one public lobby** of up to 12 players (`MAX_PLAYERS`), in team deathmatch on Survival Town by default, that everyone with the link joins with just a name. The first person in is the host: in the lobby they pick the mode, the map (Survival Town or Switchyard, both held by the server), bots on or off (filling each side to the map's team size: 6v6 on Switchyard, 4v4 on Survival Town, capped by `MAX_BOTS_PER_TEAM`, default 6) or humans vs bots, and press Start; after every match everyone goes back to the lobby. `MAP` (`survival-town`, `switchyard` or `range`) and `MODE` (`tdm`, `ffa`, `outposts` or `charge`) in the stack's `.env` set the first map and mode, `TIME_LIMIT` (seconds) shortens every match, and `BOTS_PER_TEAM` (default 3) is the fill on a map without a team size of its own (0 starts the lobby with bots off): a person joining takes a bot's seat, and the bots leave with the last person, so an empty lobby stays empty. For no bots at all, set both `BOTS_PER_TEAM` and `MAX_BOTS_PER_TEAM` to 0 (the server refuses to start with a fill above the cap). Setting `PASSPHRASE` in the stack's `.env` turns it into a private server instead, where every player types the passphrase.

Nothing secret lives in this repository. The player cap (and a passphrase, if you set one) are in the stack's `.env` on the server, and the public address lives only in the server's Funnel setup and a repository variable.

## How a release is made

Push to `main`: nothing else is needed. The project's main copy is on the home server (`origin`, `~/git/duty-shooter.git`), and a minute later the server sends the new commit to a test machine with `remote-test`, where [`tools/release.sh`](../tools/release.sh) runs, one step after the other:

1. The typecheck, and the changelog written from the history.
2. The image, with podman. The maps' lighting bakes and the island's nav are kept on that machine from one build to the next (the Dockerfile's `buildcache` stage), so a commit that leaves the maps alone skips minutes of baking.
3. The image is started read-only with all capabilities dropped and checked with `apps/server/scripts/smoke.mjs`, as a public lobby and again with a passphrase: the page, `/healthz`, a join to the public lobby, a join with the passphrase, a rejected wrong passphrase, a refused cross-site socket and the passphrase lockout.
4. The whole suite, both tiers.

If all of it passes, the image goes back to the server as one file, with no registry in between, and the lobby restarts on it when it is empty. It takes about five minutes, and twelve when the maps have to be baked. If something fails, the version that runs stays, and the server's Lab page says so after a second try. Push a commit and its tag together (`git push --follow-tags`), so the release carries the tag's number. A commit with `[skip ci]` in its message makes no release. The machine is the Fedora laptop, so a release waits while that is off.

On the server, `hl release` says what is released and what waits, and `hl release duty-shooter` tries again at once. How it works inside: the `homelab` repository, `docs/ARCHITECTURE.md`, "A release".

The smoke test joins with the protocol `/healthz` reports. From v1.3.1 to v1.3.8 it sent a hard-coded protocol number that the protocol bump had left behind, every release failed the smoke step, and the live lobby stayed on v1.3.0 while main moved on.

## First install

On the server (`ssh homelab`):

```bash
mkdir -p /opt/homelab/stacks/duty-shooter
cd /opt/homelab/stacks/duty-shooter
git -C ~/git/duty-shooter.git show main:compose.yaml > compose.yaml
git -C ~/git/duty-shooter.git show main:.env.example > .env
chmod 600 .env
nano .env        # optional: MAX_PLAYERS; leave PASSPHRASE empty for the public lobby
hl release duty-shooter   # tests it and builds the image
hl up duty-shooter
curl -fsS -w '\n' http://127.0.0.1:3090/healthz
```

The health response looks like `{"status":"ok","players":0,"maxPlayers":12,"public":true,"version":"v2.108.0","protocol":16,"royalePlayers":0}`, where `players` counts the people in Play Online and in a Battle Royale together. The page reads `public` to decide whether the join screen asks for a passphrase. `GET /status` reports `{"map":"survival-town","mode":"tdm","players":0,"away":0,"capacity":12,"phase":"lobby","bots":0,"botsPerTeam":3,"maxBotsPerTeam":6,"lobby":true,"hvb":false,...}` for the main menu's Play Online tile, and `GET /royale/status` the Battle Royale process's lobby in the same shape for the Battle Royale screen (asking starts that process; `starting: true` until it's warm, about 6 s).

The image's build stage bakes each map's lighting on the CPU, so a build takes a few minutes longer than the client alone. It runs on the builder's own platform, not under emulation.

The container listens on 3000 inside and is published on **127.0.0.1:3090** only. Pick another host port with `DUTY_PORT` in `.env` if 3090 is taken. The existing game uses 3080.

The server limits each visitor's address to 12 open sockets (12 in Play Online and 12 more in a Battle Royale, each process counting its own) and, with a passphrase set, 10 wrong passphrases. `LOAD_TEST_SOCKETS` lifts the socket limit for the machine itself and nobody else, for a load test on a server of its own; the stack's `.env` never sets it. After the tenth wrong passphrase, that address is refused for 10 minutes.

Funnel names each visitor in `X-Forwarded-For`, last in the header, whatever the visitor wrote before it. Inside the container no connection comes from loopback: docker-proxy forwards `127.0.0.1:3090` from the Docker network's gateway, so every visitor arrives as `172.28.0.1`. Until v2.108.5 the server believed the header from loopback only, so every outside visitor shared one budget of 12 sockets and one passphrase lockout (ticket 36). `TRUSTED_PROXY` names the peers besides loopback whose header the server believes, and `compose.yaml` sets it to `172.28.0.1`, the gateway of the stack's network `duty-shooter_default` (172.28.0.0/16 on the home server). From any other peer the header is ignored, and the server counts the header's last entry, the one the proxy added. Checked live on 2026-11-02 (v2.108.5): with this PC holding 12 sockets through the public URL, the home server still got 101 and this PC's 13th got 429, on `/ws` and `/royale/ws` alike; 12 sockets that each forged a different `X-Forwarded-For` still counted as one visitor. The `homepage` and `portal` stacks join that network as an external one to read the game's status; they connect from addresses of their own (172.28.0.3 and .4), so their headers aren't believed. The subnet isn't pinned in `compose.yaml`: a pin would make Compose recreate the network, which it can't while those two are attached. If the network is ever recreated on another subnet, check its gateway with `docker network inspect duty-shooter_default` and set `TRUSTED_PROXY` in `.env`: until then the header is ignored and visitors share one budget again, never trusted from the wrong peer.

Hardening, the same as the existing game: localhost-only binding, read-only root filesystem, all Linux capabilities dropped, `no-new-privileges`, a 1 GB memory limit, `init`, and log rotation (3 × 10 MB). The only writable path is `/data`, the `duty-data` named volume that holds the event log.

The limit comes from measurement (ticket 13, 2026-11-02): the v2.108.0 image run beside the live one with no limit, 12 scripted players in Play Online and a Battle Royale of 2 scripted players and 58 bots at the same time, peaked at 582 MiB for the container (`memory.peak`): about 240 MB for the Play Online process (its precompressed files and 12 compressed sockets) and 415 MB for the Battle Royale process. With nobody in a Battle Royale its process isn't running and the container sits near 130 MB. 1 GB leaves about 440 MB for 60 people's compressed sockets and the collector's slack; the box had 3.8 GB available. It was 512 MB while Battle Royale shared the one process.

The game also comes first on the box: none of its memory goes to swap (`memswap_limit` equal to the limit) and it has eight times the default CPU shares, so the other services, a transcription or a test run can't hold up its 60 Hz loop. A `compose.yaml` change reaches the server only by copying the file there (the auto-updater pulls images, not the stack), then `docker compose up -d --wait`.

## Bandwidth and ping

The server sends every player a snapshot 60 times a second, fewer on a link that can't take them (down to 10 a second, judged by how old the client's newest snapshot is). Scores, names, pings and the match state go only when they change. Snapshots are WebSocket-compressed (permessage-deflate, which browsers handle on their own): a full lobby's snapshot is about 7 KB of JSON and about 0.5 KB on the wire, so 12 players take about 3.2 Mbit/s of the home upload instead of 40. The page, the code and the models go brotli- or gzip-compressed too, compressed once on first request and kept in memory.

`npm run load-test` measures a server under scripted players: snapshots, bytes on the wire and the round trip from a usercmd to its acknowledgement, overall and for each player. Load the live lobby while it is empty, and run the players from the home server itself, where nothing else competes with them:

```bash
remote-test "TARGET=http://127.0.0.1:3090 node apps/server/scripts/load-test.mjs 12 40"
```

Its seats are then held for five minutes, as for anyone who drops. `WS_PATH=/royale/ws` loads the server's Battle Royale process instead, which it starts on the first connection. On 2026-10-31 a local server on the same machine gave, for 12 players on Survival Town: 60 snapshots a second to each, 16.6 ms apart (p99 22 ms, max 33 ms), a usercmd round trip of p50 14 ms and p99 47 ms, 3.2 Mbit/s out of the server, 45% of a core and 158 MB. The same test run from a PC busy with other work (headless browsers from agent sessions) reported seconds of delay, all of it the scripted players falling behind, not the server; a person playing on such a PC sees a high ping for the same reason, since the game counts ping in its own frames. Through Funnel each round trip also crosses Tailscale's relay (Madrid, 50 to 150 ms for a fresh connection).

Two more scripts start their own server, so never point them at the live lobby. Build the server first.

- `apps/server/scripts/bad-link.mjs [clients] [seconds] [scenario,...]` plays one client through a proxy with real latency, jitter, a narrow pipe or stalls, and reports snapshot age and input round trip.
- `apps/server/scripts/hostile.mjs` sends what a broken or hostile client might and reports whether the server survives each.

Run them with `remote-test`, and keep `STATIC_DIR` away from the repo root: precompressing all of it takes over the server for a minute and spoils the numbers. `LOG_STATS=1` adds tick cost and late ticks to the CPU and memory lines.

### The 60-seat gate

Pass bar: 99th-percentile tick under 12 ms, worst under 16.7 ms, 60 seats, measured from the server, with Play Online unaffected. `NET=wide` gives the server a wide map's snapshot rate and limits, no kill limit (the load test exits 1 if the match ends while measuring), and a warm-up: a private 10 s bot match before it listens, since a cold tick runs to 60 ms.

```bash
npm run build -w @duty-shooter/server
remote-test "NET=wide MODE=ffa BOTS=29 PORT=3991 node apps/server/scripts/load-test.mjs 2 92"
```

`BOTS` is per side, so 29 and 2 clients is 60 seats. For Battle Royale itself, `MODE=battle-royale STATIC_DIR=$PWD/apps/range/dist` (it seats 60 whatever the clients, without `NET=wide`) with `SETTLE=25` waits in the lobby first and prints every window from the start on: without it the opening lands in V8's first seconds, whose collections run to 45 ms whatever the tick does. The tick line counts whole 10 s windows after the first; the first window, which holds the match's start, is printed apart. Every run from `remote-test` shares its cap of 1.5 CPUs with the server under test, and a server stalled by the cap reports 30 to 60 ms ticks that are the cap's. Watch `throttled_usec` in `remote-tests.slice/cpu.stat`: 60 clients with compression need more than the cap has. `DEFLATE=0` fits under it, and compression runs off the game thread.

## The event log and the play report

The server appends one JSON line to `/data/events.jsonl` for every person or bot joining (`join`) and leaving (`leave`), every match starting (`matchStart`) and ending (`matchEnd`, with its length and result), and each server start (`serverStart`). Every line has the time, and joins and leaves say whether it was a bot (`bot`) or the smoke or load-test script (`script`). The same lines go to `docker compose logs`. The volume outlives the container, so redeploys keep the history.

The play report reads the log and prints sessions per day, the peak of people at once, matches finished, and the time played by people and by bots. Script players are left out.

```bash
cd /opt/homelab/stacks/duty-shooter
docker compose exec duty node server/report.mjs
```

## Pinning the live version

The stack's `.env` can pin the image with `DUTY_IMAGE`. With a pin, the auto-updater keeps the container on that image whatever is released. To go back without a pin: `hl release duty-shooter v2.3.0`, one of the five versions the server keeps.

During the v2 arc (from 2026-10-27), the live lobby is pinned to the v1.3.9 image by digest, because v1.3.9 predates version-tagged images:

```bash
DUTY_IMAGE=ghcr.io/aleixribera/duty-shooter@sha256:6e38d814af6b4eb63d6266ac3135619cb9e8f480992bf3cfd1a458f086dbf215
```

Every ticket of the arc is still tagged and published (`:vX.Y.Z`), but none of them reaches the lobby.

**Releasing v2.0.0** is one step: set the line back to `DUTY_IMAGE=localhost/duty-shooter:latest` (or delete it) and run `docker compose up -d --wait`. To pin any later release instead, use its tag, for example `DUTY_IMAGE=localhost/duty-shooter:v2.0.0`.

## Publish on Funnel port 10000

Look at the current mappings first, so nothing else is replaced:

```bash
tailscale serve status
tailscale funnel status
```

The existing game is on `:8443` and another site on `:443`. This game has its own mapping on 10000, one of the three ports Funnel allows (443, 8443, 10000):

```bash
sudo tailscale funnel --bg --https=10000 http://127.0.0.1:3090
tailscale funnel status
```

`funnel status` should list `:10000` (this game) beside the others. The public link is `https://<machine>.<tailnet>.ts.net:10000/`, using the name Tailscale prints. Check it from a phone on mobile data with Tailscale off. WebSockets go through Funnel without extra setup.

To remove only this mapping later:

```bash
sudo tailscale funnel --https=10000 off
```

## Updating

Updates are automatic unless the image is pinned (see above). A push to `main` publishes a new image in about 3 minutes. The home server's `game-autoupdate` timer (in the `homelab-stacks` repo, `game-autoupdate/`) checks every 3 minutes. When the image changed **and nobody is playing** (`players` in `/healthz`, which counts a Battle Royale too), it recreates the container (forced, so the new image always takes) and waits for the health check. A new image that fails the check is rolled back. While anyone is playing, the update waits for a later check, so an update never ends a match. A player whose client goes silent for 60 s (a background tab or a minimised window, where the browser stops the game's frame loop) is let go, so a forgotten tab doesn't hold an update back.

```bash
journalctl --user -u game-autoupdate -n 50 --no-pager   # updates, waits and failures
systemctl --user start game-autoupdate.service          # check now
```

The Homepage "Update Containers" button (`docker-updater`) also pulls and restarts every stack immediately, whoever is playing. To update by hand:

```bash
cd /opt/homelab/stacks/duty-shooter
docker compose pull
docker compose up -d --wait
```

Players reload the page after an update. A page from an older build is refused with "The game was updated. Reload the page."

To change the player cap or set a passphrase, edit `.env` and run `docker compose up -d --wait`. No rebuild is needed.

## The GitHub Pages copy (retired)

Until v2.223.4 a workflow published the client alone to GitHub Pages for offline practice. The game is now hosted only on the home server, so that copy is gone. The client still builds without a server (its main menu then hides Play Online and links to `LOBBY_URL` if set), but nothing publishes that build.

The address the desktop app opens is never committed: `DUTY_URL` gives it once and `desktop/config.json`, which git ignores, remembers it. It may be the Arcade, which names the game's own address at `/api/live`. Build the installer and put it on the Arcade (`/downloads/Duty-Shooter-Setup.exe`) after a change in `desktop/`, on Windows:

```bash
cd desktop
npm ci
DUTY_URL='https://<machine>.<tailnet>.ts.net/' npm run dist
npm run publish
```

## Operating

```bash
docker compose logs --tail=100 -f duty
docker compose restart duty
docker compose down
```

For load numbers in the logs, add `LOG_STATS: "1"` under `environment` in `compose.yaml`. The server then prints CPU and memory every 10 s.

## Measured load

60 seats on the home server (2026-11-01, Node 24, Survival Town unless noted, 20 snapshots a second). The full table and the caveats are in `.scratch/battle-royale/issues/03-sixty-seat-load-gate.md`.

| Seats | Tick p50 / p99 / worst | CPU | Memory | Out of the server |
| --- | --- | --- | --- | --- |
| 2 people, 58 bots | 5.0 / 9.5 / 15.9 ms | 42% of a core | 186 MB | 0.36 Mbit/s |
| 12 people, 48 bots | 5.25 / 8.75 / 14.4 ms | 54% | 190 MB | 2.03 Mbit/s |
| 30 people, 30 bots | 4.5 / 6.75 / 8.2 ms | 63% | 176 MB | 4.53 Mbit/s |

`apps/server/scripts/load-test.mjs` starts the built server and connects simulated players. Each one moves, turns and fires at 60 Hz. Results on the home server (2026-10-31, Node 24, 12 players):

- CPU: 41 to 47 % of one core, compression included.
- Memory: about 158 MB RSS (22 to 36 MB of heap).
- Tick: about 3 ms of the 16.7 ms budget, 7.6 ms at worst, none late.
- Snapshots: a steady 60 per second to every client.

Re-run it with:

```bash
npm run build -w @duty-shooter/server
remote-test "node apps/server/scripts/load-test.mjs 12 40"
```

## Running locally

```bash
npm run build -w @duty-shooter/range
npm run build -w @duty-shooter/server
PASSPHRASE=dev node apps/server/dist/main.js
```

Then open <http://localhost:3000>. For client development with hot reload, keep the server running, use `npm run dev` and open <http://localhost:5173/?online>: Vite proxies `/ws`, `/healthz` and `/status` to port 3000, and a dev page looks for the server only with `?online`.
