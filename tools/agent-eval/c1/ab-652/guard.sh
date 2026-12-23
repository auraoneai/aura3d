#!/bin/sh
# guard.sh <build|chrome> <command...>: run a scene build or a browser on a shared box without the kernel killing it.
# One build at a time; both wait for free memory. A build killed by the kernel (exit 137) is run again, so a machine
# failure never reaches an agent as a build error. Both A/B arms go through it.
kind="$1"; shift
dir="${AGENT_EVAL_GUARD_DIR:-/tmp/agents}"
need=2500000; [ "$kind" = build ] && need=5000000
wait_memory() {
  i=0
  while [ "$(awk '/MemAvailable/ {print $2}' /proc/meminfo)" -lt "$need" ] && [ $i -lt 150 ]; do sleep 2; i=$((i + 1)); done
}
if [ "$kind" = chrome ]; then wait_memory; exec "$@"; fi
exec 9>"$dir/build.lock"
flock -w 400 9
echo 500 > /proc/$$/oom_score_adj 2>/dev/null
for try in 1 2 3 4; do
  wait_memory
  "$@" 9>&-; code=$?
  [ $code -eq 137 ] || exit $code
  echo "$(date) build killed, try $try: $PWD" >> "$dir/guard.log"
done
exit $code
