#!/usr/bin/env bash
# Run the five strict retired-17 gameplay/input evidence shards sequentially.
# Every shard builds its own image: app payloads are baked into the image at
# build time, so cross-shard image reuse serves 404s for the other shards'
# apps (the ch9cv false-failure root cause). Builds are only ~4 minutes and
# the context still comes from the same working tree moments apart, so the
# matrix remains evidence for one code/asset snapshot.
set -euo pipefail
cd "$(dirname "$0")/../.."
suffix="${1:-$(date -u +%Y%m%dT%H%M%SZ)}"
shift 2>/dev/null || true
shards="${*:-a b c d e}"
image_tag="${MATRIX_IMAGE_TAG:-run-r17-gameplay-matrix-${suffix}}"
export IMAGE_TAG="$image_tag"
for shard in $shards; do
  if [ "${MATRIX_REUSE_IMAGE:-0}" = 1 ]; then export BUILD=0; else export BUILD=1; fi
  echo "== strict gameplay shard ${shard} image=${image_tag} build=${BUILD}"
  bash tools/retired17/run-remote-gameplay-shard.sh "$shard" "$suffix"
done
