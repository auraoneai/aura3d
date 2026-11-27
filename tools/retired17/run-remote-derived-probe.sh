set -euo pipefail
cd "$(dirname "$0")/../.."
suffix="${1:-$(date -u +%Y%m%dT%H%M%SZ)}"
bash_bin="${BASH:-}"
if [ -z "$bash_bin" ]; then
  if [ -x /opt/homebrew/bin/bash ]; then bash_bin=/opt/homebrew/bin/bash; else bash_bin=bash; fi
fi
run_id="r17-derived-probe-${suffix}"
echo "RUN_ID=$run_id"
RUN_ID="$run_id" \
SPECS="tests/browser/r17-derived-probe.spec.ts" \
EXAMPLES_INCLUDE="neon-corridor-strike" \
EXTRA_DIRS="apps/showcase-neon-corridor-strike" \
AURA3D_REPORTER="line,json" \
AURA3D_ARTIFACT_TRANSPORT=legacy-sas \
"$bash_bin" tools/remote-acr/run.sh
