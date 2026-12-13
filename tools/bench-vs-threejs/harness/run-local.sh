#!/usr/bin/env bash
# Run the Aura3D vs three.js benchmark on THIS machine, headless, software WebGL2 (SwiftShader). Not a GPU measurement.
#
#   tools/bench-vs-threejs/harness/run-local.sh                         # candidate: the workspace sources of this checkout
#   BENCH_AURA_VERSION=5.7.2 tools/bench-vs-threejs/harness/run-local.sh  # published: the registry install of that version
#   BENCH_SCENES=forest,baseline BENCH_LIBS=three-msaa,aura-auto tools/bench-vs-threejs/harness/run-local.sh
#
# Environment (all optional):
#   BENCH_REPO     repository root (default: this checkout)
#   BENCH_WORK     scratch directory for npm installs and vite builds (default /tmp/bench)
#   BENCH_REPORTS  where the per-scene result parts and PNG frames go (default <repo>/tests/reports/bench-vs-threejs)
#   BENCH_SCENES   comma list of scenes (default: all six)
#   BENCH_LIBS     comma list of arms (default: three,three-msaa,aura-auto,aura-production)
#   BENCH_FRAMES   measured frames per app (default 60; the forest always uses its reduced plan)
#
# Like run-candidate.sh this writes tools/bench-vs-threejs/candidate.json (a marker, removed on exit) so build-all.mjs builds the two
# Aura3D arms. Then: node tools/bench-vs-threejs/harness/collect-local.mjs <reports dir> <out dir> [label] merges the parts into one
# results file, a table and paired-frame contact sheets.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/../../.."

export BENCH_REPO="${BENCH_REPO:-$PWD}"
export BENCH_WORK="${BENCH_WORK:-/tmp/bench}"
export BENCH_REPORTS="${BENCH_REPORTS:-$BENCH_REPO/tests/reports/bench-vs-threejs}"
MARKER="$BENCH_REPO/tools/bench-vs-threejs/candidate.json"
[ -e "$MARKER" ] && { echo "FATAL: $MARKER exists (another benchmark run owns it); remove it if that run is gone." >&2; exit 2; }
checkout_commit="$(node tools/bench-vs-threejs/harness/checkout.mjs "$BENCH_REPO")"
trap 'rm -f "$MARKER"' EXIT INT TERM
if [ -n "${BENCH_AURA_VERSION:-}" ]; then
  printf '{ "candidate": true, "published": "%s", "gitSha": "%s" }\n' "$BENCH_AURA_VERSION" "$checkout_commit" > "$MARKER"
else
  printf '{ "candidate": true, "gitSha": "%s" }\n' "$checkout_commit" > "$MARKER"
fi
mkdir -p "$BENCH_WORK" "$BENCH_REPORTS"

# AURA3D_FORCE_SWIFTSHADER adds --use-gl=angle --use-angle=swiftshader to the legacy-chromium launch options (playwright.config.ts).
AURA3D_FORCE_SWIFTSHADER=true AURA3D_BROWSER_PROJECT=legacy-chromium \
PLAYWRIGHT_JSON_OUTPUT_NAME="$BENCH_REPORTS/playwright.json" \
  npx playwright test tests/browser/bench-vs-threejs.spec.ts --project legacy-chromium -g "group L:" "$@"
