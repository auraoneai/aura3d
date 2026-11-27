#!/bin/bash
# Self-resuming strict gameplay matrix chain: launches the next shard that lacks
# a summary verdict. Safe to relaunch anytime — skips completed/in-flight shards.
cd "$(dirname "$0")/../.."
shards="a b c d"
for sh in $shards; do
  # already in flight?
  if pgrep -f "run-remote-gameplay-shard.sh $sh" >/dev/null; then
    echo "$(date -u +%H:%M) shard-$sh already in flight — waiting" 
    while pgrep -f "run-remote-gameplay-shard.sh $sh" >/dev/null; do sleep 30; done
    continue
  fi
  # verdict exists from current harness era (after 08:00Z today)?
  latest=$(ls -dt tests/reports/remote-acr/r17-gameplay-$sh-20261126T08* 2>/dev/null | head -1)
  if [ -n "$latest" ] && [ -f "$latest/summary.json" ]; then
    echo "$(date -u +%H:%M) shard-$sh verdict exists — skipping"
    continue
  fi
  echo "$(date -u +%H:%M) launching shard-$sh"
  bash tools/retired17/run-remote-gameplay-shard.sh $sh > /tmp/gameplay-$sh-chain.log 2>&1 &
  lp=$!
  # wait until verdict exists or launcher dies without one
  while true; do
    latest=$(ls -dt tests/reports/remote-acr/r17-gameplay-$sh-20261126T0[89]* tests/reports/remote-acr/r17-gameplay-$sh-20261126T1* 2>/dev/null | head -1)
    [ -n "$latest" ] && [ -f "$latest/summary.json" ] && break
    kill -0 $lp 2>/dev/null || break
    sleep 30
  done
  echo "$(date -u +%H:%M) shard-$sh settled (verdict: $([ -n "$latest" ] && [ -f "$latest/summary.json" ] && echo yes || echo no))"
done
echo "$(date -u +%H:%M) chain pass complete"
