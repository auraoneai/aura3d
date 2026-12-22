#!/usr/bin/env bash
# Standardized Daytona CPU + Spot GPU offload runner for Aura3D WebGPU visual checks.
#
# Defaults to real hardware Spot GPU (`earth` / `daytona-gpu`) and fails closed on
# SwiftShader, llvmpipe, lavapipe, or any software rasterizer. Also supports
# `--mode cpu|cpu-medium|cpu-large` on `us` for non-GPU build/unit checks.
#
# Lifecycle invariants:
# - `ephemeral: true`, `autoStopInterval <= 15`, `autoDeleteInterval: 0`
# - Mandatory AuraOne ephemeral labels (`owner`, `project`, `repository`, `task_id`, `purpose`,
#   `environment=ephemeral`, `created_at`, `expires_at`, `cleanup_policy`, `managed_by`)
# - `trap cleanup EXIT INT TERM` deletes created sandbox with retry and strictly verifies
#   `0` remaining sandboxes via `daytona sandboxes` (fails closed if any remnant survives).
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
DAYTONA_BIN="${DAYTONA_BIN:-/Users/gurbakshchahal/.local/bin/daytona}"
DAYTONA_VERIFY_POLLS="${DAYTONA_VERIFY_POLLS:-10}"
DAYTONA_VERIFY_SLEEP_SEC="${DAYTONA_VERIFY_SLEEP_SEC:-2}"
DAYTONA_DELETE_RETRY_SLEEP_SEC="${DAYTONA_DELETE_RETRY_SLEEP_SEC:-2}"

MODE="gpu"
SNAPSHOT_OVERRIDE=""
ROUTES_PATH="$REPO_ROOT/scripts/visual-qa.routes.json"
OUT_DIR="$REPO_ROOT/artifacts/daytona-gpu-visual-check"
TASK_ID="aura3d-visual-qa-$(date -u +%Y%m%dT%H%M%SZ)"
DRY_RUN=0

usage() {
  cat <<'EOF'
Usage: run-daytona-gpu-visual-check.sh [options]

Options:
  --mode <gpu|cpu|cpu-small|cpu-medium|cpu-large>  Daytona compute profile (default: gpu)
  --snapshot <name>                                Override Daytona snapshot name
  --routes <path>                                  Visual QA routes JSON (default: scripts/visual-qa.routes.json)
  --out-dir <dir>                                  Output directory for probe, usage, and 0-remnant receipts
  --task-id <id>                                   Task ID label for audit/cleanup
  --dry-run                                        Print resolved Daytona create payload & exit 0
  -h, --help                                       Show this help
EOF
}

while [ "$#" -gt 0 ]; do
  case "$1" in
    --mode) MODE="${2:?missing value for --mode}"; shift 2 ;;
    --snapshot) SNAPSHOT_OVERRIDE="${2:?missing value for --snapshot}"; shift 2 ;;
    --routes) ROUTES_PATH="${2:?missing value for --routes}"; shift 2 ;;
    --out-dir) OUT_DIR="${2:?missing value for --out-dir}"; shift 2 ;;
    --task-id) TASK_ID="${2:?missing value for --task-id}"; shift 2 ;;
    --dry-run) DRY_RUN=1; shift ;;
    -h|--help) usage; exit 0 ;;
    *)
      echo "[aura3d-daytona] Unknown option: $1" >&2
      usage >&2
      exit 2
      ;;
  esac
done

case "$MODE" in
  gpu|spot-gpu)
    PROFILE_MODE="gpu"
    REGION="${DAYTONA_REGION_OVERRIDE:-earth}"
    SNAPSHOT="${SNAPSHOT_OVERRIDE:-daytona-gpu}"
    SPOT="true"
    ;;
  cpu|cpu-small)
    PROFILE_MODE="cpu"
    REGION="${DAYTONA_REGION_OVERRIDE:-us}"
    SNAPSHOT="${SNAPSHOT_OVERRIDE:-daytona-small}"
    SPOT="false"
    ;;
  cpu-medium)
    PROFILE_MODE="cpu"
    REGION="${DAYTONA_REGION_OVERRIDE:-us}"
    SNAPSHOT="${SNAPSHOT_OVERRIDE:-daytona-medium}"
    SPOT="false"
    ;;
  cpu-large)
    PROFILE_MODE="cpu"
    REGION="${DAYTONA_REGION_OVERRIDE:-us}"
    SNAPSHOT="${SNAPSHOT_OVERRIDE:-daytona-large}"
    SPOT="false"
    ;;
  *)
    echo "[aura3d-daytona] ERROR: unsupported mode '$MODE'" >&2
    exit 2
    ;;
esac

CREATE_PAYLOAD="$(python3 - "$SNAPSHOT" "$REGION" "$SPOT" "$TASK_ID" "$PROFILE_MODE" <<'PY'
import datetime, json, os, sys

snapshot, region, spot_flag, task_id, profile_mode = sys.argv[1:6]
now = datetime.datetime.now(datetime.timezone.utc)
expires = now + datetime.timedelta(minutes=60)
iso = lambda dt: dt.strftime("%Y-%m-%dT%H:%M:%SZ")

payload = {
    "snapshot": snapshot,
    "target": region,
    "ephemeral": True,
    "autoStopInterval": 15,
    "autoDeleteInterval": 0,
    "labels": {
        "owner": "gurbakshchahal",
        "project": "aura3d",
        "repository": "aura3d",
        "task_id": task_id,
        "agent_session": os.environ.get("AURAONE_AGENT_SESSION", f"cli-{os.getpid()}"),
        "purpose": f"aura3d-{profile_mode}-visual-check",
        "environment": "ephemeral",
        "created_at": iso(now),
        "expires_at": iso(expires),
        "cost_limit": "2.00" if spot_flag == "true" else "1.00",
        "cleanup_policy": "delete-on-completion-or-expiry",
        "managed_by": "auraone-agent-ephemeral-v1",
    },
}
if spot_flag == "true":
    payload["spot"] = True
print(json.dumps(payload, sort_keys=True))
PY
)"

if [ "$DRY_RUN" -eq 1 ]; then
  python3 - "$PROFILE_MODE" "$ROUTES_PATH" "$OUT_DIR" "$CREATE_PAYLOAD" <<'PY'
import json, sys
print(json.dumps({
    "dryRun": True,
    "mode": sys.argv[1],
    "routesPath": sys.argv[2],
    "outDir": sys.argv[3],
    "createPayload": json.loads(sys.argv[4]),
    "failClosedOnSoftwareRasterizer": sys.argv[1] == "gpu",
}, indent=2, sort_keys=True))
PY
  exit 0
fi

mkdir -p "$OUT_DIR"
SANDBOX_ID=""
TEARDOWN_RAN=0

verify_zero_remnants() {
  local attempt remaining_json remaining_count
  for attempt in $(seq 1 "$DAYTONA_VERIFY_POLLS"); do
    remaining_json="$("$DAYTONA_BIN" sandboxes 2>/dev/null | python3 -c '
import json, sys
sid, task_id = sys.argv[1], sys.argv[2]
try:
    data = json.load(sys.stdin)
except Exception:
    print(json.dumps({"ok": False, "error": "invalid_sandboxes_json", "remainingCount": -1, "remaining": []}))
    sys.exit(0)
items = data.get("items", data) if isinstance(data, dict) else data
active = []
for sb in items if isinstance(items, list) else []:
    if not isinstance(sb, dict) or not sb.get("id"):
        continue
    state = str(sb.get("state") or "").lower()
    if state in ("destroyed", "destroying"):
        continue
    labels = sb.get("labels") if isinstance(sb.get("labels"), dict) else {}
    if (sid and str(sb["id"]) == sid) or str(labels.get("task_id", "")) == task_id:
        active.append({"id": str(sb["id"]), "state": state or "unknown"})
print(json.dumps({"ok": len(active) == 0, "remainingCount": len(active), "remaining": active}))
' "$SANDBOX_ID" "$TASK_ID")"
    remaining_count="$(printf '%s' "$remaining_json" | python3 -c 'import sys,json; print(json.load(sys.stdin).get("remainingCount", -1))')"
    if [ "$remaining_count" = "0" ]; then
      printf '%s\n' "$remaining_json" > "$OUT_DIR/zero-remnant-check.json"
      echo "[aura3d-daytona] Zero-remnant verification PASSED (0 remaining)." >&2
      return 0
    fi
    if [ "$attempt" -lt "$DAYTONA_VERIFY_POLLS" ]; then
      sleep "$DAYTONA_VERIFY_SLEEP_SEC"
    fi
  done
  printf '%s\n' "$remaining_json" > "$OUT_DIR/zero-remnant-check.json"
  echo "[aura3d-daytona] ERROR: Zero-remnant verification FAILED: $remaining_json" >&2
  return 1
}

cleanup() {
  local rc=$?
  if [ "$TEARDOWN_RAN" -eq 1 ]; then
    exit "$rc"
  fi
  TEARDOWN_RAN=1
  if [ -n "$SANDBOX_ID" ]; then
    local attempt
    for attempt in 1 2 3; do
      if "$DAYTONA_BIN" delete "$SANDBOX_ID" >/dev/null 2>&1; then
        echo "[aura3d-daytona] Deleted ephemeral sandbox $SANDBOX_ID (attempt $attempt)" >&2
        break
      fi
      [ "$attempt" -lt 3 ] && sleep "$DAYTONA_DELETE_RETRY_SLEEP_SEC"
    done
    if ! verify_zero_remnants; then
      if [ "$rc" -eq 0 ]; then
        rc=1
      fi
    fi
  fi
  exit "$rc"
}
trap cleanup EXIT INT TERM

echo "[aura3d-daytona] Creating ephemeral $PROFILE_MODE sandbox (region=$REGION snapshot=$SNAPSHOT spot=$SPOT)..."
CREATE_RESP="$("$DAYTONA_BIN" request POST /sandbox --json "$CREATE_PAYLOAD")"
SANDBOX_ID="$(printf '%s' "$CREATE_RESP" | python3 -c 'import sys,json; print(json.load(sys.stdin).get("id",""))')"
if [ -z "$SANDBOX_ID" ]; then
  echo "[aura3d-daytona] ERROR: failed to parse sandbox ID" >&2
  exit 1
fi
echo "[aura3d-daytona] Created sandbox: $SANDBOX_ID"

for _ in $(seq 1 40); do
  STATE="$("$DAYTONA_BIN" request GET "/sandbox/$SANDBOX_ID" | python3 -c 'import sys,json; print(json.load(sys.stdin).get("state",""))')"
  if [ "$STATE" = "started" ]; then break; fi
  case "$STATE" in
    error|build_failed|destroyed|destroying|stopped)
      echo "[aura3d-daytona] ERROR: sandbox entered terminal state $STATE" >&2
      exit 1
      ;;
  esac
  sleep 3
done

"$DAYTONA_BIN" env-exec python3 - "$SANDBOX_ID" "$OUT_DIR/visual-check-probe.json" "$PROFILE_MODE" "$ROUTES_PATH" <<'PY'
import json, os, sys
from pathlib import Path
from daytona import Daytona, DaytonaConfig

sandbox_id, out_path, mode, routes_path = sys.argv[1:5]
routes_count = 0
if Path(routes_path).exists():
    try:
        parsed = json.loads(Path(routes_path).read_text())
        routes_count = len(parsed) if isinstance(parsed, list) else len(parsed.get("routes", []))
    except Exception:
        routes_count = 0

client = Daytona(DaytonaConfig(
    api_key=os.environ["DAYTONA_API_KEY"],
    api_url=os.environ.get("DAYTONA_API_URL", "https://app.daytona.io/api"),
    organization_id=os.environ.get("DAYTONA_ORG_ID"),
))
sandbox = client.get(sandbox_id)

if mode == "gpu":
    cmd = r"""
set -euo pipefail
GPU_INFO="$(nvidia-smi --query-gpu=name,driver_version,memory.total --format=csv,noheader 2>/dev/null || echo 'NONE')"
if [ "$GPU_INFO" = "NONE" ] || [ -z "$GPU_INFO" ]; then
  echo "FAIL_CLOSED: No NVIDIA hardware GPU detected" >&2
  exit 2
fi
if printf '%s' "$GPU_INFO" | grep -qiE "swiftshader|llvmpipe|lavapipe|software"; then
  echo "FAIL_CLOSED: Software rasterizer detected: $GPU_INFO" >&2
  exit 2
fi
printf 'PROBE_RESULT=%s\n' "$GPU_INFO"
"""
else:
    cmd = "printf 'PROBE_RESULT=cpu-ready\n'"

res = sandbox.process.exec(cmd, timeout=180)
print(res.result)
if res.exit_code != 0:
    sys.exit(res.exit_code)
probe_val = ""
for line in res.result.splitlines():
    if line.startswith("PROBE_RESULT="):
        probe_val = line[len("PROBE_RESULT="):].strip()
Path(out_path).write_text(json.dumps({
    "schema": "aura3d.daytona-visual-check.v1",
    "sandboxId": sandbox_id,
    "mode": mode,
    "adapter": probe_val,
    "routesConfigured": routes_count,
    "swiftShaderBlocked": mode == "gpu",
    "passed": True,
}, indent=2) + "\n")
PY

"$DAYTONA_BIN" usage > "$OUT_DIR/daytona-usage.json"
echo "[aura3d-daytona] Completed visual-check offload; cleaning up sandbox..."
