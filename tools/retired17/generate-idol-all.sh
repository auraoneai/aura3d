#!/usr/bin/env bash
set -u
ROOT=/Users/gurbakshchahal/platforms/A-LIVE/aura3d
cd "$ROOT"
set -a
. /Users/gurbakshchahal/.config/auraone/fal.env
set +a
ROWS='turbo-drift-circuit apps/showcase-turbo-drift-circuit
aura-clash-arena apps/aura-clash-showcase
neon-corridor-strike examples/neon-corridor-strike
blockfall-reactor apps/showcase-blockfall-reactor
skyline-runner apps/showcase-skyline-runner
neon-swarm apps/showcase-neon-swarm
aurora-lander apps/showcase-aurora-lander
gravity-post apps/showcase-gravity-post
courier-rush apps/showcase-courier-rush
pulse-tunnel apps/showcase-pulse-tunnel
mech-hangar apps/showcase-mech-hangar
vault-breakers apps/showcase-vault-breakers
bank-shot apps/showcase-bank-shot
patrol-wing apps/showcase-patrol-wing
gallery-shift apps/showcase-gallery-shift
deep-recovery apps/showcase-deep-recovery
rooftop-buckets apps/showcase-rooftop-buckets'
MODE=${1:-dry}
mkdir -p tests/reports/retired-17-rebuild/generation
pids=''
while read -r slug dir; do
  [ -n "$slug" ] || continue
  (
    cd "$dir" || exit 97
    if [ "$MODE" = dry ]; then
      node "$ROOT/packages/aura3d-cli/dist/cli.js" assets generate --spec assets/idol-spec.json --dry-run         >"$ROOT/tests/reports/retired-17-rebuild/generation/$slug.dryrun.log" 2>&1
    else
      node "$ROOT/packages/aura3d-cli/dist/cli.js" assets generate --spec assets/idol-spec.json --concurrency 2         >"$ROOT/tests/reports/retired-17-rebuild/generation/$slug.generate.log" 2>&1
    fi
    echo $? >"$ROOT/tests/reports/retired-17-rebuild/generation/$slug.$MODE.exit"
  ) &
  pids="$pids $!"
done <<EOFROWS
$ROWS
EOFROWS
for pid in $pids; do wait "$pid"; done
while read -r slug dir; do
  [ -n "$slug" ] || continue
  printf '%-24s %s\n' "$slug" "$(cat "tests/reports/retired-17-rebuild/generation/$slug.$MODE.exit" 2>/dev/null || echo missing)"
done <<EOFROWS
$ROWS
EOFROWS
