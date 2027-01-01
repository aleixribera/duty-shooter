#!/usr/bin/env bash
# Tests this commit and builds the image the home server runs: bash tools/release.sh VERSION COMMIT. The homelab repository's
# `hl release` checks out main and runs this on a test machine, with its shared steps in .release/lib.sh
# (docs/deploy.md, "How a release is made"). One thing after the other: beside the baking, the suite's tests ran out of time.
. .release/lib.sh
version=$1 commit=$2
bakes=$CACHE/duty-bakes     # the lighting bakes and the island's nav, each named by a hash of what it was built from
mkdir -p "$bakes"

npm run typecheck
say "typecheck passed"

history .release/history.git
GIT_DIR=$PWD/.release/history.git node apps/range/changelog/write.ts
base docker.io/library/node:24-alpine
build duty-shooter "$version" "$commit" --build-arg "VERSION=$version" --build-context "buildcache=$bakes"
say "the image is built"
podman build --quiet --format docker --pull=never --build-arg "VERSION=$version" --build-context "buildcache=$bakes" \
  --target buildcache-out --output "type=local,dest=$bakes.new" .
rm -rf "$bakes" && mv "$bakes.new" "$bakes"
try_it duty-shooter "$version" 3190
try_it duty-shooter "$version" 3191 -e PASSPHRASE=smoke-test
node apps/server/scripts/smoke.mjs http://127.0.0.1:3190
node apps/server/scripts/smoke.mjs http://127.0.0.1:3191 smoke-test --lockout
say "the container answers as it will at home"

# Both tiers. CI is not set: what minutes of measuring showed for these very sources is kept between releases. Other work
# may be running on the machine, so a slow test is given time; one that hangs still fails.
npx vitest run --maxWorkers="${WORKERS:-9}" --testTimeout=120000 --hookTimeout=60000
say "the suite passed"

hand_over duty-shooter "$version"
say "$version is ready"
