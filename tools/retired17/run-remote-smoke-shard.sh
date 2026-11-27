#!/usr/bin/env bash
# Run one retired-17 browser smoke shard remotely with the artifact transport
# and context set explicit. Sequential use is intentional: parallel software-GL
# shards starve the dev-server boot path and produce false pre-hook timeouts.
set -euo pipefail
cd "$(dirname "$0")/../.."
shard="${1:?usage: tools/retired17/run-remote-smoke-shard.sh a|b|c|d|e [run-suffix]}"
suffix="${2:-$(date -u +%Y%m%dT%H%M%SZ)}"
case "$shard" in
  a)
    extra='apps/showcase-turbo-drift-circuit apps/aura-clash-showcase apps/showcase-blockfall-reactor apps/showcase-skyline-runner'
    ;;
  b)
    extra='apps/showcase-neon-swarm apps/showcase-aurora-lander apps/showcase-gravity-post apps/showcase-courier-rush'
    ;;
  c)
    extra='apps/showcase-pulse-tunnel apps/showcase-mech-hangar apps/showcase-vault-breakers apps/showcase-bank-shot'
    ;;
  d)
    extra='apps/showcase-patrol-wing apps/showcase-gallery-shift apps/showcase-deep-recovery apps/showcase-rooftop-buckets'
    ;;
  e)
    extra='apps/showcase-neon-corridor-strike'
    examples_include='neon-corridor-strike'
    ;;
  *) echo "unknown shard $shard" >&2; exit 2;;
esac
bash_bin="${BASH:-}"
if [ -z "$bash_bin" ]; then
  if [ -x /opt/homebrew/bin/bash ]; then bash_bin=/opt/homebrew/bin/bash; else bash_bin=bash; fi
fi
run_id="r17-smoke-${shard}-patched-${suffix}"
echo "RUN_ID=$run_id shard=$shard"
RUN_ID="$run_id" \
SPECS="tests/browser/retired17-smoke.spec.ts --grep=@r17-${shard}" \
EXAMPLES_INCLUDE="${examples_include:-}" \
EXTRA_DIRS="$extra" \
AURA3D_REPORTER="line,json" \
AURA3D_ARTIFACT_TRANSPORT=legacy-sas \
"$bash_bin" tools/remote-acr/run.sh
