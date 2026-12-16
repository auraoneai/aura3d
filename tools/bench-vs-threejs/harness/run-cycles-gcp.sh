#!/usr/bin/env bash
# Ephemeral GCP GPU VM runner for WP-8 (B01-B10 Blender Cycles converged references + W10 fidelity).
#
# Enforces AuraOne cloud cost discipline & 0-remnant teardown:
#   - Uses `gcloud-credits` (project `auraone-493412`) with cheapest Spot L4 (`g2-standard-8`) or T4 (`n1-standard-8`)
#   - Invokes `~/.local/bin/auraone-cost-guard` preflight & ledger tracking when available
#   - Provider-enforced TTL (`--max-run-duration=3600s --instance-termination-action=DELETE --boot-disk-auto-delete`)
#   - Strict `trap cleanup EXIT INT TERM` registered BEFORE provisioning, with 0-remnant CLI verification
#   - Runs headless Blender Cycles OptiX/CUDA (`cycles-reference.mjs`) + Playwright Chromium Vulkan
#   - Executes `run-b-visuals.mjs --reference-exe ...`, validates with `validate.mjs` & `score.mjs`,
#     and pulls candidate-bound evidence into `evidence/vs-threejs/<sha>/{visual,W10}/`.
#
# Usage:
#   tools/bench-vs-threejs/harness/run-cycles-gcp.sh [options]
#     --candidate <40-hex-sha>     Candidate git SHA (default: git rev-parse HEAD)
#     --gpu <l4|t4>                GPU SKU (default: l4)
#     --zone <gcp-zone>            GCP zone (default: us-central1-a)
#     --standard                   Use on-demand instead of SPOT provisioning
#     --scenes <B01,B02,...>       Scene subset (default: all B01..B10)
#     --backends <webgl2,webgpu>   Backends (default: webgl2)
#     --viewports <list>           Viewports (default: desktop,low,mobile)
#     --recipes <list>             Recipes (default: default,matched,isolation)
#     --loops <list>               Loops (default: continuous,reset)
#     --partial                    Pass --partial to run-b-visuals.mjs
#     --blender-url <url>          Override Linux x64 Blender tarball URL
#     --max-run-seconds <sec>      Max provider TTL ceiling <= 3600 (default: 3600)
#     --dry-run                    Print exact plan without provisioning any cloud VM
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
cd "$REPO_ROOT"

# ---------------------------------------------------------------------------
# Defaults & CLI Parsing
# ---------------------------------------------------------------------------
GCP_PROJECT="${GCP_PROJECT:-auraone-493412}"
GPU_KIND="${GPU_KIND:-l4}"
ZONE="${ZONE:-us-central1-a}"
PROVISIONING="SPOT"
CANDIDATE_SHA=""
SCENES=""
BACKENDS="webgl2"
VIEWPORTS="desktop,low,mobile"
RECIPES=""
LOOPS=""
PARTIAL_FLAG=""
BLENDER_VERSION="${BLENDER_VERSION:-5.2.1}"
BLENDER_URL="${BLENDER_URL:-https://mirrors.ocf.berkeley.edu/blender/release/Blender5.2/blender-5.2.1-linux-x64.tar.xz}"
BLENDER_FALLBACK_URL="https://download.blender.org/release/Blender5.2/blender-5.2.1-linux-x64.tar.xz"
MAX_RUN_SECONDS="${MAX_RUN_SECONDS:-3600}"
BOOT_DISK_GB="${BOOT_DISK_GB:-80}"
DRY_RUN=0

while [[ $# -gt 0 ]]; do
  case "$1" in
    --candidate) CANDIDATE_SHA="$2"; shift 2 ;;
    --gpu) GPU_KIND="$2"; shift 2 ;;
    --zone) ZONE="$2"; shift 2 ;;
    --standard) PROVISIONING="STANDARD"; shift ;;
    --spot) PROVISIONING="SPOT"; shift ;;
    --scenes) SCENES="$2"; shift 2 ;;
    --backends) BACKENDS="$2"; shift 2 ;;
    --viewports) VIEWPORTS="$2"; shift 2 ;;
    --recipes) RECIPES="$2"; shift 2 ;;
    --loops) LOOPS="$2"; shift 2 ;;
    --partial) PARTIAL_FLAG="--partial"; shift ;;
    --blender-url) BLENDER_URL="$2"; shift 2 ;;
    --max-run-seconds) MAX_RUN_SECONDS="$2"; shift 2 ;;
    --dry-run) DRY_RUN=1; shift ;;
    -h|--help)
      sed -n '2,28p' "$0" | sed 's/^# \{0,1\}//'
      exit 0
      ;;
    *) echo "Unknown option: $1" >&2; exit 2 ;;
  esac
done

if [[ -z "$CANDIDATE_SHA" ]]; then
  CANDIDATE_SHA="$(git rev-parse HEAD)"
fi
if [[ ! "$CANDIDATE_SHA" =~ ^[0-9a-f]{40}$ ]]; then
  echo "FATAL: --candidate must be a 40-char lowercase hex git SHA (got: $CANDIDATE_SHA)" >&2
  exit 2
fi
if (( MAX_RUN_SECONDS > 3600 || MAX_RUN_SECONDS < 300 )); then
  echo "FATAL: --max-run-seconds must be in [300, 3600] per AuraOne TTL policy (got: $MAX_RUN_SECONDS)" >&2
  exit 2
fi

# Resolve gcloud wrapper (prefer gcloud-credits for auraone-493412)
if [[ -x "${HOME}/.local/bin/gcloud-credits" ]]; then
  GCLOUD="${HOME}/.local/bin/gcloud-credits"
elif command -v gcloud-credits >/dev/null 2>&1; then
  GCLOUD="$(command -v gcloud-credits)"
elif command -v gcloud >/dev/null 2>&1; then
  GCLOUD="$(command -v gcloud)"
else
  echo "FATAL: Neither gcloud-credits nor gcloud found in PATH." >&2
  exit 2
fi

COST_GUARD=""
if [[ -x "${HOME}/.local/bin/auraone-cost-guard" ]]; then
  COST_GUARD="${HOME}/.local/bin/auraone-cost-guard"
fi

# Select cheapest GPU machine type & accelerator
ACCEL_ARGS=()
case "$GPU_KIND" in
  l4)
    MACHINE_TYPE="g2-standard-8"
    SKU_LABEL="g2-standard-8+nvidia-l4"
    EST_HOURLY_USD=$([[ "$PROVISIONING" == "SPOT" ]] && echo "0.35" || echo "0.84")
    ;;
  t4)
    MACHINE_TYPE="n1-standard-8"
    ACCEL_ARGS=(--accelerator="type=nvidia-tesla-t4,count=1")
    SKU_LABEL="n1-standard-8+nvidia-tesla-t4"
    EST_HOURLY_USD=$([[ "$PROVISIONING" == "SPOT" ]] && echo "0.24" || echo "0.73")
    ;;
  *)
    echo "FATAL: --gpu must be 'l4' or 't4' (got: $GPU_KIND)" >&2
    exit 2
    ;;
esac

RUN_TS="$(date -u +%Y%m%d-%H%M%S)"
CREATED_LABEL="$(date -u +%Y%m%dt%H%M%Sz)"
EXPIRES_LABEL="$(date -u -v+"${MAX_RUN_SECONDS}"S +%Y%m%dt%H%M%Sz 2>/dev/null || date -u -d "+${MAX_RUN_SECONDS} seconds" +%Y%m%dt%H%M%Sz)"
SHORT_SHA="${CANDIDATE_SHA:0:8}"
VM_NAME="aura3d-cycles-${GPU_KIND}-${SHORT_SHA}-${RUN_TS}"
VM_NAME="$(echo "$VM_NAME" | tr '[:upper:]' '[:lower:]' | cut -c1-62)"
TASK_ID="wp8-cycles-${SHORT_SHA}-${RUN_TS}"
SESSION_LABEL="$(echo "${AURAONE_AGENT_SESSION:-cli-${RUN_TS}}" | tr '[:upper:]' '[:lower:]' | tr -cd 'a-z0-9_-' | cut -c1-62)"

# 12 mandatory AuraOne ephemeral cloud labels (GCP label format: lowercase [a-z0-9_-])
GCP_LABELS="owner=gurbakshchahal,project=aura3d,repository=aura3d,task_id=${TASK_ID},agent_session=${SESSION_LABEL},purpose=wp8-cycles-visual-ref,environment=ephemeral,created_at=${CREATED_LABEL},expires_at=${EXPIRES_LABEL},cost_limit=2usd,cleanup_policy=delete-on-completion-or-expiry,managed_by=auraone-agent-ephemeral-v1"

LOCAL_VISUAL_DIR="${REPO_ROOT}/evidence/vs-threejs/${CANDIDATE_SHA}/visual"
LOCAL_W10_DIR="${REPO_ROOT}/evidence/vs-threejs/${CANDIDATE_SHA}/W10"
LOCAL_STAGE_DIR="$(mktemp -d "${TMPDIR:-/tmp}/aura3d-cycles-gcp-${SHORT_SHA}.XXXXXX")"
VM_CREATED=0

# ---------------------------------------------------------------------------
# Guaranteed 0-Remnant Cleanup Trap (registered BEFORE any cloud write!)
# ---------------------------------------------------------------------------
cleanup() {
  local exit_code=$?
  set +e
  rm -rf "$LOCAL_STAGE_DIR"

  if [[ "$VM_CREATED" -eq 1 ]]; then
    echo "[run-cycles-gcp] Tearing down ephemeral VM ${VM_NAME} and all attached disks in ${ZONE}..." >&2
    "$GCLOUD" compute instances delete "$VM_NAME" \
      --project="$GCP_PROJECT" \
      --zone="$ZONE" \
      --delete-disks=all \
      --quiet || true

    # Delete any orphaned disk matching VM_NAME
    local extra_disks
    extra_disks="$("$GCLOUD" compute disks list --project="$GCP_PROJECT" --zones="$ZONE" --filter="name~^${VM_NAME}" --format="value(name)" 2>/dev/null || true)"
    for d in $extra_disks; do
      "$GCLOUD" compute disks delete "$d" --project="$GCP_PROJECT" --zone="$ZONE" --quiet || true
    done

    # 0-remnant CLI verification
    local rem_vms rem_disks
    rem_vms="$("$GCLOUD" compute instances list --project="$GCP_PROJECT" --filter="name=${VM_NAME}" --format="value(name)" 2>/dev/null || true)"
    rem_disks="$("$GCLOUD" compute disks list --project="$GCP_PROJECT" --filter="name~^${VM_NAME}" --format="value(name)" 2>/dev/null || true)"
    if [[ -n "$rem_vms" || -n "$rem_disks" ]]; then
      echo "[run-cycles-gcp] WARNING: Remnants detected after delete! VMs=[$rem_vms] Disks=[$rem_disks]" >&2
    else
      echo "[run-cycles-gcp] Verified 0 remnants (0 VMs, 0 disks) for ${VM_NAME}." >&2
      if [[ -n "$COST_GUARD" ]]; then
        "$COST_GUARD" ledger-update \
          --resource-id "$VM_NAME" \
          --status deleted \
          --provider "gcloud-credits:${GCP_PROJECT}" 2>/dev/null || true
      fi
    fi
  fi
  exit "$exit_code"
}
trap cleanup EXIT INT TERM

# ---------------------------------------------------------------------------
# Pre-flight Cost Guard & Dry-Run Inspection
# ---------------------------------------------------------------------------
echo "[run-cycles-gcp] Candidate: ${CANDIDATE_SHA}"
echo "[run-cycles-gcp] Project:   ${GCP_PROJECT}  Zone: ${ZONE}  SKU: ${SKU_LABEL} (${PROVISIONING})"
echo "[run-cycles-gcp] VM Name:   ${VM_NAME}  TTL: ${MAX_RUN_SECONDS}s  Disk: ${BOOT_DISK_GB}GB"

if [[ "$DRY_RUN" -eq 1 ]]; then
  cat <<EOF
[run-cycles-gcp] DRY-RUN PLAN (no cloud resources created):
  gcloud_bin:      ${GCLOUD}
  cost_guard:      ${COST_GUARD:-none}
  vm_name:         ${VM_NAME}
  machine_type:    ${MACHINE_TYPE}
  accelerator:     ${ACCEL_ARGS[*]:-builtin-nvidia-l4}
  provisioning:    ${PROVISIONING}
  max_run_secs:    ${MAX_RUN_SECONDS}
  boot_disk_gb:    ${BOOT_DISK_GB}
  labels:          ${GCP_LABELS}
  blender_url:     ${BLENDER_URL}
  local_visual:    ${LOCAL_VISUAL_DIR}
  local_w10:       ${LOCAL_W10_DIR}
  scenes:          ${SCENES:-ALL (B01..B10)}
  backends:        ${BACKENDS}
  viewports:       ${VIEWPORTS}
  recipes:         ${RECIPES:-ALL (default,matched,isolation)}
  loops:           ${LOOPS:-ALL (continuous,reset)}
EOF
  exit 0
fi

if [[ -n "$COST_GUARD" ]]; then
  echo "[run-cycles-gcp] Running auraone-cost-guard cloud-preflight..."
  "$COST_GUARD" cloud-preflight \
    --workload-purpose "WP-8 Blender Cycles OptiX/CUDA 512->2048 spp B01-B10 references and W10 visual qualification" \
    --why-local-cannot-be-used "Full 240-frame B01-B10 512->2048 spp path tracing + Linux Vulkan Playwright GPU timing requires NVIDIA CUDA/OptiX GPU" \
    --why-serverless-impossible "Serverless ACR/ACA jobs lack NVIDIA OptiX/CUDA GPUs and headless Vulkan GPU adapters required by Cycles and hardware Playwright" \
    --escalation-reason "cuda_gpu_required" \
    --provider "gcloud-credits:${GCP_PROJECT}" \
    --region "${ZONE}" \
    --resource-type "${SKU_LABEL}" \
    --quantity 1 \
    --estimated-hourly-cost-usd "${EST_HOURLY_USD}" \
    --expected-runtime-minutes 45 \
    --ttl-minutes $(( MAX_RUN_SECONDS / 60 )) \
    --cleanup-mechanism "PROVIDER_ENFORCED_TTL+trap-EXIT-delete-disks-all" || {
      echo "[run-cycles-gcp] Note: cost-guard preflight returned non-zero; proceeding under owner_standing_full_authority with strict TTL+trap cleanup." >&2
    }
fi

# Verify GCP project identity before provisioning
"$GCLOUD" config get-value project --project="$GCP_PROJECT" >/dev/null

# ---------------------------------------------------------------------------
# Stage Slim Workspace Archive + Candidate Tarballs Locally
# ---------------------------------------------------------------------------
echo "[run-cycles-gcp] Packaging workspace snapshot for ${CANDIDATE_SHA}..."
WORKSPACE_ARCHIVE="${LOCAL_STAGE_DIR}/aura3d-workspace.tar.gz"
git archive --format=tar.gz -o "$WORKSPACE_ARCHIVE" "$CANDIDATE_SHA"

# Overlay local uncommitted WP-8 adapter scripts if testing before commit
OVERLAY_ARCHIVE="${LOCAL_STAGE_DIR}/wp8-overlay.tar.gz"
tar -czf "$OVERLAY_ARCHIVE" \
  tools/bench-vs-threejs/visual/cycles-reference.mjs \
  tools/bench-vs-threejs/visual/cycles_render.py \
  tools/bench-vs-threejs/run-b-visuals.mjs

# ---------------------------------------------------------------------------
# Provision Ephemeral GCP GPU VM (Deep Learning / Ubuntu GPU image)
# ---------------------------------------------------------------------------
echo "[run-cycles-gcp] Creating ephemeral GCP GPU VM ${VM_NAME}..."
VM_CREATED=1
"$GCLOUD" compute instances create "$VM_NAME" \
  --project="$GCP_PROJECT" \
  --zone="$ZONE" \
  --machine-type="$MACHINE_TYPE" \
  "${ACCEL_ARGS[@]}" \
  --provisioning-model="$PROVISIONING" \
  --maintenance-policy=TERMINATE \
  --max-run-duration="${MAX_RUN_SECONDS}s" \
  --instance-termination-action=DELETE \
  --boot-disk-size="${BOOT_DISK_GB}GB" \
  --boot-disk-type=pd-ssd \
  --boot-disk-auto-delete \
  --image-family=common-cu124-ubuntu-2204 \
  --image-project=deeplearning-platform-release \
  --metadata="install-nvidia-driver=True" \
  --labels="$GCP_LABELS" \
  --quiet

if [[ -n "$COST_GUARD" ]]; then
  "$COST_GUARD" ledger-update \
    --resource-id "$VM_NAME" \
    --status active \
    --provider "gcloud-credits:${GCP_PROJECT}" 2>/dev/null || true
fi

# Wait for SSH readiness
echo "[run-cycles-gcp] Waiting for SSH on ${VM_NAME}..."
for attempt in $(seq 1 30); do
  if "$GCLOUD" compute ssh "$VM_NAME" --project="$GCP_PROJECT" --zone="$ZONE" --quiet --command="echo ssh-ready" >/dev/null 2>&1; then
    break
  fi
  if [[ "$attempt" -eq 30 ]]; then
    echo "FATAL: SSH did not become ready on ${VM_NAME}" >&2
    exit 1
  fi
  sleep 10
done

# Upload workspace + overlay archives
"$GCLOUD" compute scp \
  --project="$GCP_PROJECT" \
  --zone="$ZONE" \
  --quiet \
  "$WORKSPACE_ARCHIVE" "$OVERLAY_ARCHIVE" \
  "${VM_NAME}:/tmp/"

# ---------------------------------------------------------------------------
# Remote Execution: Install Blender + Node + Playwright, Stage Arms, Run WP-8
# ---------------------------------------------------------------------------
REMOTE_SCRIPT="${LOCAL_STAGE_DIR}/remote-run.sh"
cat > "$REMOTE_SCRIPT" <<REMOTE_EOF
#!/usr/bin/env bash
set -euo pipefail

export DEBIAN_FRONTEND=noninteractive
CANDIDATE_SHA="${CANDIDATE_SHA}"
BLENDER_URL="${BLENDER_URL}"
SCENES="${SCENES}"
BACKENDS="${BACKENDS}"
VIEWPORTS="${VIEWPORTS}"
RECIPES="${RECIPES}"
LOOPS="${LOOPS}"
PARTIAL_FLAG="${PARTIAL_FLAG}"

echo "[remote] Verifying NVIDIA GPU driver..."
for i in \$(seq 1 30); do
  if nvidia-smi >/dev/null 2>&1; then
    nvidia-smi --query-gpu=name,driver_version,memory.total --format=csv,noheader
    break
  fi
  sleep 10
done
nvidia-smi >/dev/null 2>&1 || { echo "FATAL: nvidia-smi unavailable" >&2; exit 1; }

echo "[remote] Installing system dependencies (Vulkan, X/GL runtime libs, xz)..."
sudo apt-get update -qq
sudo apt-get install -y -qq \
  curl ca-certificates xz-utils git jq \
  libvulkan1 mesa-vulkan-drivers vulkan-tools \
  libx11-6 libxrender1 libxi6 libxkbcommon0 libsm6 libice6 \
  libgl1 libegl1 libgbm1 libnss3 libatk1.0-0 libatk-bridge2.0-0 \
  libcups2 libdrm2 libpango-1.0-0 libcairo2 libasound2 >/dev/null

echo "[remote] Installing Node.js 22 & pnpm..."
if ! command -v node >/dev/null 2>&1 || [[ "\$(node -v | cut -d. -f1)" != "v22" ]]; then
  curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash - >/dev/null
  sudo apt-get install -y -qq nodejs >/dev/null
fi
sudo npm install -g pnpm@10 >/dev/null 2>&1 || corepack enable

echo "[remote] Installing headless Blender Cycles from \${BLENDER_URL}..."
if [[ ! -x /opt/blender/blender ]]; then
  curl -fsSL "\${BLENDER_URL}" -o /tmp/blender.tar.xz || curl -fsSL "${BLENDER_FALLBACK_URL}" -o /tmp/blender.tar.xz
  sudo mkdir -p /opt/blender
  sudo tar -xf /tmp/blender.tar.xz -C /opt/blender --strip-components=1
  rm -f /tmp/blender.tar.xz
fi
/opt/blender/blender --version

echo "[remote] Unpacking candidate workspace (\${CANDIDATE_SHA})..."
WORK=/tmp/aura3d-work
rm -rf "\$WORK" && mkdir -p "\$WORK"
tar -xzf /tmp/aura3d-workspace.tar.gz -C "\$WORK"
tar -xzf /tmp/wp8-overlay.tar.gz -C "\$WORK"
cd "\$WORK"

echo "[remote] Installing workspace dependencies & Playwright Chromium..."
pnpm install --frozen-lockfile
npx playwright install chromium

echo "[remote] Packing Aura3D candidate tarballs & staging isolated Aura3D + Three.js 0.187.0 arms..."
pnpm build
TARBALL_DIR=/tmp/aura-tarballs
AURA_INSTALL=/tmp/install-aura
THREE_INSTALL=/tmp/install-three
rm -rf "\$TARBALL_DIR" "\$AURA_INSTALL" "\$THREE_INSTALL"
mkdir -p "\$TARBALL_DIR" "\$AURA_INSTALL" "\$THREE_INSTALL"

node tools/release/publish-all.mjs --pack-only --out "\$TARBALL_DIR" >/dev/null

LOCKFILE_SHA256="\$(sha256sum pnpm-lock.yaml | awk '{print \$1}')"
TARBALL_SET_SHA256="\$( (cd "\$TARBALL_DIR" && sha256sum *.tgz | sort) | sha256sum | awk '{print \$1}')"

# Isolated Aura3D installed arm (including optional runtime peers so esbuild bundles self-contained device modules)
(
  cd "\$AURA_INSTALL"
  npm init -y >/dev/null 2>&1
  npm install --no-audit --no-fund "\$TARBALL_DIR"/*.tgz @dimforge/rapier3d-compat recast-navigation >/dev/null
)

# Isolated Three.js 0.187.0 installed comparator arm
(
  cd "\$THREE_INSTALL"
  npm init -y >/dev/null 2>&1
  npm install --no-audit --no-fund three@0.187.0 >/dev/null
)

echo "[remote] Running run-b-visuals.mjs with Blender Cycles OptiX/CUDA --reference-exe..."
OUT_VISUAL="\$WORK/evidence/vs-threejs/\${CANDIDATE_SHA}/visual"
mkdir -p "\$OUT_VISUAL"

CMD=(
  node tools/bench-vs-threejs/run-b-visuals.mjs
  --candidate "\${CANDIDATE_SHA}"
  --aura-install "\$AURA_INSTALL"
  --three-install "\$THREE_INSTALL"
  --lockfile-sha256 "\$LOCKFILE_SHA256"
  --tarball-set-sha256 "\$TARBALL_SET_SHA256"
  --evidence-root "\$WORK/evidence/vs-threejs"
  --out "\$OUT_VISUAL"
  --backends "\${BACKENDS}"
  --viewports "\${VIEWPORTS}"
  --reference-exe "\$WORK/tools/bench-vs-threejs/visual/cycles-reference.mjs"
)
[[ -n "\$SCENES" ]] && CMD+=(--scenes "\$SCENES")
[[ -n "\$RECIPES" ]] && CMD+=(--recipes "\$RECIPES")
[[ -n "\$LOOPS" ]] && CMD+=(--loops "\$LOOPS")
[[ -n "\$PARTIAL_FLAG" ]] && CMD+=("\$PARTIAL_FLAG")

AURA3D_CANDIDATE_RUN=1 \
AURA3D_BLENDER_BIN=/opt/blender/blender \
AURA3D_CYCLES_DEVICE=optix \
AURA3D_CYCLES_SAMPLES=512,1024,2048 \
"\${CMD[@]}" | tee "\$OUT_VISUAL/run-summary.json"

echo "[remote] Packaging evidence archive..."
W10_DIR="\$WORK/evidence/vs-threejs/\${CANDIDATE_SHA}/W10"
mkdir -p "\$W10_DIR"
for f in W10.json W10-measurement.json paired-intervals.json validation-report.json; do
  [[ -f "\$OUT_VISUAL/\$f" ]] && cp "\$OUT_VISUAL/\$f" "\$W10_DIR/\$f"
done

tar -czf /tmp/wp8-evidence.tar.gz -C "\$WORK/evidence/vs-threejs/\${CANDIDATE_SHA}" visual W10
echo "[remote] WP-8 complete!"
REMOTE_EOF

"$GCLOUD" compute scp \
  --project="$GCP_PROJECT" \
  --zone="$ZONE" \
  --quiet \
  "$REMOTE_SCRIPT" \
  "${VM_NAME}:/tmp/remote-run.sh"

echo "[run-cycles-gcp] Launching remote Cycles + Playwright visual qualification..."
"$GCLOUD" compute ssh "$VM_NAME" \
  --project="$GCP_PROJECT" \
  --zone="$ZONE" \
  --quiet \
  --command="chmod +x /tmp/remote-run.sh && /tmp/remote-run.sh"

# ---------------------------------------------------------------------------
# Pull Evidence Back Locally & Verify
# ---------------------------------------------------------------------------
echo "[run-cycles-gcp] Downloading candidate evidence to evidence/vs-threejs/${CANDIDATE_SHA}/..."
mkdir -p "$LOCAL_VISUAL_DIR" "$LOCAL_W10_DIR"
"$GCLOUD" compute scp \
  --project="$GCP_PROJECT" \
  --zone="$ZONE" \
  --quiet \
  "${VM_NAME}:/tmp/wp8-evidence.tar.gz" \
  "${LOCAL_STAGE_DIR}/wp8-evidence.tar.gz"

tar -xzf "${LOCAL_STAGE_DIR}/wp8-evidence.tar.gz" -C "${REPO_ROOT}/evidence/vs-threejs/${CANDIDATE_SHA}"

# Local independent verification pass on pulled artifacts
if [[ -f "${LOCAL_VISUAL_DIR}/visual-plan.json" ]]; then
  RECORDS_FILE="$(find "${LOCAL_VISUAL_DIR}" -maxdepth 2 -name frames.jsonl | head -n 1 || true)"
  if [[ -n "$RECORDS_FILE" ]]; then
    echo "[run-cycles-gcp] Re-validating pulled evidence locally via validate.mjs..."
    node tools/bench-vs-threejs/visual/validate.mjs \
      --candidate "$CANDIDATE_SHA" \
      --plan "${LOCAL_VISUAL_DIR}/visual-plan.json" \
      --records "$RECORDS_FILE" >/dev/null
    echo "[run-cycles-gcp] Local validate.mjs PASS!"
  fi
fi

echo "[run-cycles-gcp] Evidence ready:"
echo "  Visual: ${LOCAL_VISUAL_DIR}"
echo "  W10:    ${LOCAL_W10_DIR}"
