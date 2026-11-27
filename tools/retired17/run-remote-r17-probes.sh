#!/usr/bin/env bash
# Run retired-17 release probe generation remotely for one batch of routes.
# Batches keep each ACR run inside the 30-minute task timeout (software GL).
# usage: run-remote-r17-probes.sh <batch 1-4> [run-suffix]
set -euo pipefail
cd "$(dirname "$0")/../.."
batch="${1:?usage: run-remote-r17-probes.sh <batch 1-4> [run-suffix]}"
suffix="${2:-$(date -u +%Y%m%dT%H%M%SZ)}"
bash_bin="${BASH:-}"
if [ -z "$bash_bin" ]; then
  if [ -x /opt/homebrew/bin/bash ]; then bash_bin=/opt/homebrew/bin/bash; else bash_bin=bash; fi
fi
case "$batch" in
  1) routes="apps/showcase-turbo-drift-circuit apps/aura-clash-showcase apps/showcase-blockfall-reactor apps/showcase-skyline-runner" ;;
  2) routes="apps/showcase-neon-swarm apps/showcase-aurora-lander apps/showcase-gravity-post apps/showcase-courier-rush" ;;
  3) routes="apps/showcase-pulse-tunnel apps/showcase-mech-hangar apps/showcase-vault-breakers apps/showcase-bank-shot" ;;
  4) routes="apps/showcase-patrol-wing apps/showcase-gallery-shift apps/showcase-deep-recovery apps/showcase-rooftop-buckets" ;;
  *) echo "unknown batch $batch" >&2; exit 2 ;;
esac
# Regenerate the probe targets so the staged run covers exactly this batch
# (the generator skips assets that already carry hash-bound evidence).
# The targets file is cumulative across invocations, so reset it first to
# keep each batch inside the 30-minute task timeout.
rm -f tests/browser/r17-probe-targets.json
node tools/retired17/generate-r17-probe-kit.mjs $routes >/dev/null
extra_dirs=""
for route in $routes; do extra_dirs="$extra_dirs $route"; done
run_id="r17-probes-b${batch}-${suffix}"
echo "RUN_ID=$run_id routes=$routes"
RUN_ID="$run_id" \
SPECS="tests/browser/r17-release-asset-probes.spec.ts" \
EXTRA_DIRS="$extra_dirs" \
AURA3D_REPORTER="line,json" \
AURA3D_ARTIFACT_TRANSPORT=legacy-sas \
"$bash_bin" tools/remote-acr/run.sh
