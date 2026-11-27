#!/bin/bash
# Read-only G1-G11 admission validation across the retired-17 routes.
# Usage: tools/retired17/admission-matrix/run.sh <OUT dir>
# Runs only `assets validate --release [--route .] --json` (never `assets admit`, which writes manifests).
# Backs up each manifest into <OUT>/backup and logs any sha256 change to <OUT>/mutations.log.
set -u
OUT="${1:?usage: run.sh <OUT dir>}"
R="$(cd "$(dirname "$0")/../../.." && pwd)"
mkdir -p "$OUT/backup"
ROUTES="apps/showcase-turbo-drift-circuit apps/showcase-blockfall-reactor apps/showcase-skyline-runner apps/showcase-neon-swarm apps/showcase-aurora-lander apps/showcase-gravity-post apps/showcase-courier-rush apps/showcase-pulse-tunnel apps/showcase-mech-hangar apps/showcase-vault-breakers apps/showcase-bank-shot apps/showcase-patrol-wing apps/showcase-gallery-shift apps/showcase-deep-recovery apps/showcase-rooftop-buckets apps/aura-clash-showcase examples/neon-corridor-strike"
CLI=(npx tsx --tsconfig "$R/tsconfig.base.json" "$R/packages/aura3d-cli/src/cli.ts")
for d in $ROUTES; do
  n=$(basename "$d")
  cp "$R/$d/aura.assets.json" "$OUT/backup/$n.json"
  s0=$(shasum -a 256 "$R/$d/aura.assets.json" | cut -c1-64)
  (cd "$R/$d" && CI=true "${CLI[@]}" assets validate --release --route . --json > "$OUT/$n.route.json" 2> "$OUT/$n.route.err"; echo "route_rc=$?" > "$OUT/$n.rc")
  (cd "$R/$d" && CI=true "${CLI[@]}" assets validate --release --json > "$OUT/$n.validate.json" 2> "$OUT/$n.validate.err"; echo "validate_rc=$?" >> "$OUT/$n.rc")
  s1=$(shasum -a 256 "$R/$d/aura.assets.json" | cut -c1-64)
  [ "$s0" != "$s1" ] && echo "MANIFEST MUTATED $n (backup: $OUT/backup/$n.json)" >> "$OUT/mutations.log"
  echo "$n done $(tr '\n' ' ' < "$OUT/$n.rc")"
done
echo ALLDONE
