#!/usr/bin/env bash
# Parallel variant: launches one strict gameplay shard without the serial lock.
# User-directed max-concurrency mode: separate ACR containers do not share CPU,
# so cross-shard parallelism cannot contaminate evidence; false-timeout risk is
# accepted and any timeout verdicts get investigated rather than trusted.
set -euo pipefail
cd "$(dirname "$0")/../.."
shard="${1:?usage: run-gameplay-parallel.sh a|b|c|d|e [suffix]}"
suffix="${2:-$(date -u +%Y%m%dT%H%M%SZ)}"
case "$shard" in
  a) extra='apps/showcase-turbo-drift-circuit apps/aura-clash-showcase apps/showcase-blockfall-reactor apps/showcase-skyline-runner';;
  b) extra='apps/showcase-neon-swarm apps/showcase-aurora-lander apps/showcase-gravity-post apps/showcase-courier-rush';;
  c) extra='apps/showcase-pulse-tunnel apps/showcase-mech-hangar apps/showcase-vault-breakers apps/showcase-bank-shot';;
  d) extra='apps/showcase-patrol-wing apps/showcase-gallery-shift apps/showcase-deep-recovery apps/showcase-rooftop-buckets';;
  e) extra='apps/showcase-neon-corridor-strike'; examples_include='neon-corridor-strike';;
  *) echo "unknown shard $shard" >&2; exit 2;;
esac
bash_bin=bash; [ -x /opt/homebrew/bin/bash ] && bash_bin=/opt/homebrew/bin/bash
run_id="r17-gameplay-${shard}-${suffix}"
echo "RUN_ID=$run_id shard=$shard parallel"
RUN_ID="$run_id" \
SPECS="tests/browser/retired17-gameplay-evidence.spec.ts --grep=@r17-${shard}" \
EXAMPLES_INCLUDE="${examples_include:-}" \
EXTRA_DIRS="$extra" \
AURA3D_REPORTER="line,json" \
AURA3D_ARTIFACT_TRANSPORT=legacy-sas \
"$bash_bin" tools/remote-acr/run.sh
