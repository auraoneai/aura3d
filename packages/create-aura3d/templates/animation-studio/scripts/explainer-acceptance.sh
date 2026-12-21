#!/usr/bin/env bash
# ExplainerMotion real-GPU acceptance (ExplainerMotion-PRD.md Phase B).
#
# Runs two reference episodes end to end on a real GPU host (Apple Silicon Metal or Linux NVIDIA):
#   relief  — `editorial-relief-map` style, 16:9 DocMaster16x9, long-form
#   cosmos  — `flat-vector-cosmos` style, 9:16 ShortsVertical, Short
# Each: new → style apply → storyboard → editorial set → audio-sync (Kiro Prism TTS) → foley auto
#       → validate → pre-render lint → slop → proof → final real-GPU render → compose → exact readcheck
#       → mix → qc (11 gates) → status → OTIO export → cold review → cost.
#
# Usage (from the monorepo root, after `pnpm install && pnpm build` and `npm install` in editorial/):
#   PRISM_API_KEY=... bash packages/create-aura3d/templates/animation-studio/scripts/explainer-acceptance.sh [relief|cosmos|all]
# Outputs: dist/explainer-acceptance/<episode>/{doc.json,qc.json,readcheck.json,final.mp4,stills/,logs/}
# Exit 0 only when every requested episode passes all 9 QC gates.
set -uo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../../../.." && pwd)"
T="$ROOT/packages/create-aura3d/templates/animation-studio"
OUT_ROOT="$T/dist/explainer-acceptance"
WHICH="${1:-all}"
FAILED=()

scene() {
  (cd "$ROOT" && pnpm exec tsx --tsconfig tsconfig.base.json \
    packages/create-aura3d/templates/animation-studio/scripts/animation-scene.ts "$@")
}

step() {
  local name="$1"; shift
  echo "::step $EP $name"
  if ! "$@" >"$LOGS/$name.log" 2>&1; then
    echo "::fail $EP $name (see $LOGS/$name.log)"
    tail -40 "$LOGS/$name.log"
    return 1
  fi
  tail -3 "$LOGS/$name.log"
}

run_episode() {
  EP="$1"; local prompt="$2" style="$3" script="$4" format="$5" composition="$6" aspect="$7"
  local out="$OUT_ROOT/$EP"
  LOGS="$out/logs"
  rm -rf "$out" "$T/dist/episodes"
  mkdir -p "$LOGS"
  export AURA_DOCUMENT="$out/doc.json"

  step new scene new --prompt "$prompt" --full &&
  step style scene style apply "$style" &&
  step storyboard scene storyboard --script "$script" --format "$format" --llm &&
  step editorial scene editorial set --composition "$composition" --ratios "$aspect" &&
  step audio scene audio-sync --provider elevenlabs --format "$format" --repace &&
  step foley scene foley auto --replace &&
  step lint scene lint &&
  step validate scene validate &&
  step prelint scene lint --pre-render &&
  step slop scene slop &&
  step layout scene readcheck --aspect "$aspect" &&
  step proof env AURA_CHROME_PATH="${AURA_CHROME_PATH:-}" \
    "$(command -v bash)" -c "cd '$ROOT' && pnpm exec tsx --tsconfig tsconfig.base.json packages/create-aura3d/templates/animation-studio/scripts/animation-scene.ts proof --aspect '$aspect'" &&
  step render env AURA_QUALITY=final AURA_CHROME_PATH="${AURA_CHROME_PATH:-}" \
    "$(command -v bash)" -c "cd '$ROOT' && pnpm exec tsx --tsconfig tsconfig.base.json packages/create-aura3d/templates/animation-studio/scripts/animation-scene.ts render --aspect '$aspect' --fps 30 --export-plates --require-real-gpu" &&
  step compose scene compose --composition "$composition" --ratio "$aspect" &&
  step readcheck scene readcheck --aspect "$aspect" &&
  step mix scene mix &&
  step qc scene qc --composition "$composition" &&
  step status scene status &&
  step otio scene export --otio &&
  step review scene review --pass cold &&
  step cost scene cost
  local rc=$?

  # Collect evidence whether or not the run passed.
  cp -f "$T/dist/episodes/qc/readcheck.json" "$out/readcheck.json" 2>/dev/null
  find "$T/dist/episodes" -name 'qc.json' -newer "$AURA_DOCUMENT" -exec cp -f {} "$out/qc.json" \; 2>/dev/null
  find "$T/dist/episodes" -name '*.mp4' -newer "$AURA_DOCUMENT" -exec cp -f {} "$out/" \; 2>/dev/null
  for f in proof/proof.json review/review.json review/review-markers.json cost/ledger.json qc/slop-lint.json; do
    [ -f "$T/dist/episodes/$f" ] && cp -f "$T/dist/episodes/$f" "$out/$(echo "$f" | tr / -)"
  done
  find "$T/dist/episodes" \( -name '*.otio' -o -name 'render-live-summary.json' \) -newer "$AURA_DOCUMENT" -exec cp -f {} "$out/" \; 2>/dev/null
  mkdir -p "$out/stills"
  find "$T/dist/episodes" -path '*frames*' -maxdepth 4 -name '*.png' -newer "$AURA_DOCUMENT" -exec cp -f {} "$out/stills/" \; 2>/dev/null
  cp -rf "$T/dist/episodes" "$out/episodes" 2>/dev/null
  if [ $rc -ne 0 ]; then FAILED+=("$EP"); echo "::episode $EP FAIL"; else echo "::episode $EP PASS"; fi
  unset AURA_DOCUMENT
}

if [ "$WHICH" = "relief" ] || [ "$WHICH" = "all" ]; then
  run_episode relief "Why Vancouver builds up" editorial-relief-map \
    "$T/tests/fixtures/explainer-vancouver.txt" long-form DocMaster16x9 16:9
fi
if [ "$WHICH" = "cosmos" ] || [ "$WHICH" = "all" ]; then
  run_episode cosmos "How starlight carries the history of the universe" flat-vector-cosmos \
    "$T/tests/fixtures/explainer-cosmos.txt" short ShortsVertical 9:16
fi

if [ ${#FAILED[@]} -gt 0 ]; then
  echo "::result FAIL ${FAILED[*]}"
  exit 1
fi
echo "::result PASS"
