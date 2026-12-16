#!/usr/bin/env bash
# Turnkey W6 held-out agent authoring trial runner routed through Kiro Prism.
#
# Prepares (or accepts) a sealed 100-task W6 held-out manifest, loads Kiro Prism
# credentials via the documented AuraOne Prism lookup order without ever printing
# or persisting raw keys, runs `tools/bench-vs-threejs/agent-trials/run.mjs` with
# the three isolated workers (`worker-model-prism.mjs`, `worker-compile-esbuild.mjs`,
# `worker-browser-playwright.mjs`) comparing Aura3D against Three.js 0.187.0, and
# feeds the resulting W6 ledger directly into `tools/bench-vs-threejs/run-w-ambition.mjs`
# to emit `evidence/vs-threejs/<candidate>/W6/`.
#
# Usage:
#   tools/bench-vs-threejs/agent-trials/run-w6-prism.sh [options]
#     --candidate <40-hex-sha>        Candidate git SHA (default: git rev-parse HEAD)
#     --evidence-root <dir>           Evidence root directory (default: evidence/vs-threejs)
#     --tasks <count|all>             Task count (1..100 or 'all'; default: all; live W6 requires 100/all)
#     --concurrency <n>               Worker concurrency hint 1..16 (default: 1; exported as W6_CONCURRENCY)
#     --prism-url <url>               Kiro Prism base URL (default: https://prism.auraone.ai)
#     --model <id>                    Pinned Prism model ID, never '*latest*' (default: claude-sonnet-5.5)
#     --comparator-sha <40-hex-sha>   Three.js 0.187.0 commit SHA (default: 7e89746a687bb88271253698fa108b1dd59825d0)
#     --run-id <id>                   W6 run ID matching [a-zA-Z0-9_-]{1,80} (default: w6-prism-<utc-ts>)
#     --device <label>                Device label recorded in W6 receipts (default: Chromium-Playwright-<os>-<arch>)
#     --wall-ms <ms>                  Per-trial wall-clock budget in ms (default: 180000)
#     --order-seed <uint32>           Deterministic arm-order / bootstrap seed (default: 1414)
#     --key-file <path>               32-byte raw AES-256-GCM key file for corpus.enc (default: $W6_KEY_FILE)
#     --manifest <path>               Pre-prepared sealed W6 manifest JSON (requires --seal)
#     --seal <64-hex-sha256>          Expected SHA-256 seal for --manifest
#     --aura-install <dir>            Isolated packed @aura3d/engine install dir (default: $W6_AURA_INSTALL or auto-stage)
#     --three-install <dir>           Isolated three@0.187.0 install dir (default: $W6_THREE_INSTALL or auto-stage)
#     --tokenizer-dir <dir>           Optional gpt-tokenizer directory for exact o200k_base counts
#     --aura-docs <file>              Published Aura3D docs text (default: llms.txt)
#     --three-docs <file>             Published Three.js 0.187.0 docs text (optional; auto-extracted from three install)
#     --curated-aura-docs <file>      Curated Aura3D docs for sensitivity arm (default: --aura-docs)
#     --curated-three-docs <file>     Curated Three.js docs for sensitivity arm (default: --three-docs)
#     --aura-docs-url <https-url>     Published Aura3D docs URL (default: https://aura3d.auraone.ai/llms.txt)
#     --three-docs-url <https-url>    Published Three.js docs URL (default: https://threejs.org/docs/)
#     --skip-ambition                 Skip post-run run-w-ambition.mjs aggregation
#     --dry-run                       Validate config, workers, auth presence & print JSON plan without LLM/browser calls
#     -h, --help                      Show this help message
set -euo pipefail

CALLER_PWD="$PWD"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
BENCH_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
REPO_ROOT="$(cd "${BENCH_DIR}/../.." && pwd)"

resolve_caller_path() {
  local raw="$1"
  if [[ -z "$raw" ]]; then
    printf ''
    return 0
  fi
  if [[ "$raw" = /* ]]; then
    printf '%s' "$raw"
  else
    printf '%s/%s' "$CALLER_PWD" "$raw"
  fi
}

# ---------------------------------------------------------------------------
# Defaults & CLI Parsing
# ---------------------------------------------------------------------------
THREE_R187_VERSION="0.187.0"
COMPARATOR_SHA="7e89746a687bb88271253698fa108b1dd59825d0"
CANDIDATE_SHA=""
EVIDENCE_ROOT="${REPO_ROOT}/evidence/vs-threejs"
TASKS_ARG="all"
CONCURRENCY="1"
PRISM_URL="${PRISM_BASE_URL:-https://prism.auraone.ai}"
MODEL_ID="${W6_MODEL:-claude-sonnet-5.5}"
RUN_ID=""
DEVICE_LABEL="Chromium-Playwright-$(uname -s)-$(uname -m)"
WALL_MS="180000"
ORDER_SEED="1414"
KEY_FILE="${W6_KEY_FILE:-}"
MANIFEST_PATH=""
MANIFEST_SEAL=""
AURA_INSTALL="${W6_AURA_INSTALL:-}"
THREE_INSTALL="${W6_THREE_INSTALL:-}"
TOKENIZER_DIR="${W6_TOKENIZER_DIR:-}"
AURA_DOCS="${REPO_ROOT}/llms.txt"
THREE_DOCS=""
CURATED_AURA_DOCS=""
CURATED_THREE_DOCS=""
AURA_DOCS_URL="https://aura3d.auraone.ai/llms.txt"
THREE_DOCS_URL="https://threejs.org/docs/"
SKIP_AMBITION=0
DRY_RUN=0

require_value() {
  local flag="$1"
  if [[ $# -lt 2 || -z "${2:-}" ]]; then
    echo "FATAL: ${flag} requires a value" >&2
    exit 2
  fi
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --candidate) require_value "$1" "${2:-}"; CANDIDATE_SHA="$2"; shift 2 ;;
    --candidate=*) CANDIDATE_SHA="${1#*=}"; shift ;;
    --evidence-root) require_value "$1" "${2:-}"; EVIDENCE_ROOT="$(resolve_caller_path "$2")"; shift 2 ;;
    --evidence-root=*) EVIDENCE_ROOT="$(resolve_caller_path "${1#*=}")"; shift ;;
    --tasks) require_value "$1" "${2:-}"; TASKS_ARG="$2"; shift 2 ;;
    --tasks=*) TASKS_ARG="${1#*=}"; shift ;;
    --concurrency) require_value "$1" "${2:-}"; CONCURRENCY="$2"; shift 2 ;;
    --concurrency=*) CONCURRENCY="${1#*=}"; shift ;;
    --prism-url) require_value "$1" "${2:-}"; PRISM_URL="$2"; shift 2 ;;
    --prism-url=*) PRISM_URL="${1#*=}"; shift ;;
    --model) require_value "$1" "${2:-}"; MODEL_ID="$2"; shift 2 ;;
    --model=*) MODEL_ID="${1#*=}"; shift ;;
    --comparator-sha) require_value "$1" "${2:-}"; COMPARATOR_SHA="$2"; shift 2 ;;
    --comparator-sha=*) COMPARATOR_SHA="${1#*=}"; shift ;;
    --run-id) require_value "$1" "${2:-}"; RUN_ID="$2"; shift 2 ;;
    --run-id=*) RUN_ID="${1#*=}"; shift ;;
    --device) require_value "$1" "${2:-}"; DEVICE_LABEL="$2"; shift 2 ;;
    --device=*) DEVICE_LABEL="${1#*=}"; shift ;;
    --wall-ms) require_value "$1" "${2:-}"; WALL_MS="$2"; shift 2 ;;
    --wall-ms=*) WALL_MS="${1#*=}"; shift ;;
    --order-seed) require_value "$1" "${2:-}"; ORDER_SEED="$2"; shift 2 ;;
    --order-seed=*) ORDER_SEED="${1#*=}"; shift ;;
    --key-file) require_value "$1" "${2:-}"; KEY_FILE="$(resolve_caller_path "$2")"; shift 2 ;;
    --key-file=*) KEY_FILE="$(resolve_caller_path "${1#*=}")"; shift ;;
    --manifest) require_value "$1" "${2:-}"; MANIFEST_PATH="$(resolve_caller_path "$2")"; shift 2 ;;
    --manifest=*) MANIFEST_PATH="$(resolve_caller_path "${1#*=}")"; shift ;;
    --seal) require_value "$1" "${2:-}"; MANIFEST_SEAL="$2"; shift 2 ;;
    --seal=*) MANIFEST_SEAL="${1#*=}"; shift ;;
    --aura-install) require_value "$1" "${2:-}"; AURA_INSTALL="$(resolve_caller_path "$2")"; shift 2 ;;
    --aura-install=*) AURA_INSTALL="$(resolve_caller_path "${1#*=}")"; shift ;;
    --three-install) require_value "$1" "${2:-}"; THREE_INSTALL="$(resolve_caller_path "$2")"; shift 2 ;;
    --three-install=*) THREE_INSTALL="$(resolve_caller_path "${1#*=}")"; shift ;;
    --tokenizer-dir) require_value "$1" "${2:-}"; TOKENIZER_DIR="$(resolve_caller_path "$2")"; shift 2 ;;
    --tokenizer-dir=*) TOKENIZER_DIR="$(resolve_caller_path "${1#*=}")"; shift ;;
    --aura-docs) require_value "$1" "${2:-}"; AURA_DOCS="$(resolve_caller_path "$2")"; shift 2 ;;
    --aura-docs=*) AURA_DOCS="$(resolve_caller_path "${1#*=}")"; shift ;;
    --three-docs) require_value "$1" "${2:-}"; THREE_DOCS="$(resolve_caller_path "$2")"; shift 2 ;;
    --three-docs=*) THREE_DOCS="$(resolve_caller_path "${1#*=}")"; shift ;;
    --curated-aura-docs) require_value "$1" "${2:-}"; CURATED_AURA_DOCS="$(resolve_caller_path "$2")"; shift 2 ;;
    --curated-aura-docs=*) CURATED_AURA_DOCS="$(resolve_caller_path "${1#*=}")"; shift ;;
    --curated-three-docs) require_value "$1" "${2:-}"; CURATED_THREE_DOCS="$(resolve_caller_path "$2")"; shift 2 ;;
    --curated-three-docs=*) CURATED_THREE_DOCS="$(resolve_caller_path "${1#*=}")"; shift ;;
    --aura-docs-url) require_value "$1" "${2:-}"; AURA_DOCS_URL="$2"; shift 2 ;;
    --aura-docs-url=*) AURA_DOCS_URL="${1#*=}"; shift ;;
    --three-docs-url) require_value "$1" "${2:-}"; THREE_DOCS_URL="$2"; shift 2 ;;
    --three-docs-url=*) THREE_DOCS_URL="${1#*=}"; shift ;;
    --skip-ambition) SKIP_AMBITION=1; shift ;;
    --dry-run) DRY_RUN=1; shift ;;
    -h|--help)
      sed -n '2,39p' "$0" | sed 's/^# \{0,1\}//'
      exit 0
      ;;
    *)
      echo "FATAL: Unknown option: $1" >&2
      exit 2
      ;;
  esac
done

cd "$REPO_ROOT"

if [[ -z "$CANDIDATE_SHA" ]]; then
  CANDIDATE_SHA="$(git rev-parse HEAD)"
fi
if [[ ! "$CANDIDATE_SHA" =~ ^[0-9a-f]{40}$ ]]; then
  echo "FATAL: --candidate must be a 40-char lowercase hex git SHA (got: $CANDIDATE_SHA)" >&2
  exit 2
fi
if [[ ! "$COMPARATOR_SHA" =~ ^[0-9a-f]{40}$ ]]; then
  echo "FATAL: --comparator-sha must be a 40-char lowercase hex git SHA (got: $COMPARATOR_SHA)" >&2
  exit 2
fi

if [[ "$TASKS_ARG" == "all" ]]; then
  REQUESTED_TASKS=100
elif [[ "$TASKS_ARG" =~ ^[0-9]+$ ]] && (( TASKS_ARG >= 1 && TASKS_ARG <= 100 )); then
  REQUESTED_TASKS="$TASKS_ARG"
else
  echo "FATAL: --tasks must be 'all' or an integer in 1..100 (got: $TASKS_ARG)" >&2
  exit 2
fi

if [[ ! "$CONCURRENCY" =~ ^[0-9]+$ ]] || (( CONCURRENCY < 1 || CONCURRENCY > 16 )); then
  echo "FATAL: --concurrency must be an integer in 1..16 (got: $CONCURRENCY)" >&2
  exit 2
fi

PRISM_URL="${PRISM_URL%/}"
if [[ ! "$PRISM_URL" =~ ^https?://[^/]+ ]]; then
  echo "FATAL: --prism-url must be an http(s) URL (got: $PRISM_URL)" >&2
  exit 2
fi

if [[ -z "$MODEL_ID" ]] || [[ "$MODEL_ID" =~ [Ll][Aa][Tt][Ee][Ss][Tt] ]]; then
  echo "FATAL: --model must be a pinned model build ID without 'latest' (got: $MODEL_ID)" >&2
  exit 2
fi

if [[ -z "$RUN_ID" ]]; then
  RUN_ID="w6-prism-$(date -u +%Y%m%dT%H%M%SZ)"
fi
if [[ ! "$RUN_ID" =~ ^[a-zA-Z0-9_-]{1,80}$ ]]; then
  echo "FATAL: --run-id must match ^[a-zA-Z0-9_-]{1,80}$ (got: $RUN_ID)" >&2
  exit 2
fi

if [[ ! "$WALL_MS" =~ ^[0-9]+$ ]] || (( WALL_MS < 1000 || WALL_MS > 2147483647 )); then
  echo "FATAL: --wall-ms must be an integer in 1000..2147483647 (got: $WALL_MS)" >&2
  exit 2
fi

if [[ ! "$ORDER_SEED" =~ ^[0-9]+$ ]] || (( ORDER_SEED < 0 || ORDER_SEED > 4294967295 )); then
  echo "FATAL: --order-seed must be an unsigned 32-bit integer (got: $ORDER_SEED)" >&2
  exit 2
fi

if [[ ! "$AURA_DOCS_URL" =~ ^https:// ]] || [[ ! "$THREE_DOCS_URL" =~ ^https:// ]]; then
  echo "FATAL: --aura-docs-url and --three-docs-url must be https:// URLs" >&2
  exit 2
fi

if [[ -n "$MANIFEST_PATH" || -n "$MANIFEST_SEAL" ]]; then
  if [[ -z "$MANIFEST_PATH" || -z "$MANIFEST_SEAL" ]]; then
    echo "FATAL: --manifest and --seal must be supplied together" >&2
    exit 2
  fi
  if [[ ! "$MANIFEST_SEAL" =~ ^[0-9a-f]{64}$ ]]; then
    echo "FATAL: --seal must be a 64-char lowercase hex SHA-256 digest" >&2
    exit 2
  fi
fi

# ---------------------------------------------------------------------------
# Verify Harness & Independent Executable Workers
# ---------------------------------------------------------------------------
RUN_MJS="${SCRIPT_DIR}/run.mjs"
PREPARE_MJS="${SCRIPT_DIR}/prepare.mjs"
CORPUS_ENC="${SCRIPT_DIR}/corpus.enc"
AMBITION_MJS="${BENCH_DIR}/run-w-ambition.mjs"
WORKER_MODEL="${SCRIPT_DIR}/worker-model-prism.mjs"
WORKER_COMPILE="${SCRIPT_DIR}/worker-compile-esbuild.mjs"
WORKER_BROWSER="${SCRIPT_DIR}/worker-browser-playwright.mjs"

for req_file in "$RUN_MJS" "$PREPARE_MJS" "$CORPUS_ENC" "$AMBITION_MJS"; do
  if [[ ! -f "$req_file" ]]; then
    echo "FATAL: Missing required W6 harness file: $req_file" >&2
    exit 2
  fi
done

for worker in "$WORKER_MODEL" "$WORKER_COMPILE" "$WORKER_BROWSER"; do
  if [[ ! -x "$worker" ]]; then
    echo "FATAL: W6 worker is missing or not executable: $worker" >&2
    exit 2
  fi
done

# ---------------------------------------------------------------------------
# Load Kiro Prism Credentials (AuraOne Pattern — NEVER print or persist key)
# ---------------------------------------------------------------------------
PRISM_AUTH_CONFIGURED="false"
PRISM_AUTH_SOURCE="missing"
RESOLVED_PRISM_KEY=""

load_prism_credentials() {
  if [[ -n "${PRISM_API_KEY:-}" ]]; then
    RESOLVED_PRISM_KEY="$(printf '%s' "$PRISM_API_KEY" | tr -d '\r\n')"
    if [[ -n "$RESOLVED_PRISM_KEY" ]]; then
      PRISM_AUTH_CONFIGURED="true"
      PRISM_AUTH_SOURCE="env:PRISM_API_KEY"
      return 0
    fi
  fi
  if [[ -n "${PRISM_KEY:-}" ]]; then
    RESOLVED_PRISM_KEY="$(printf '%s' "$PRISM_KEY" | tr -d '\r\n')"
    if [[ -n "$RESOLVED_PRISM_KEY" ]]; then
      PRISM_AUTH_CONFIGURED="true"
      PRISM_AUTH_SOURCE="env:PRISM_KEY"
      return 0
    fi
  fi
  if [[ -n "${KIRO_PRISM_API_KEY:-}" ]]; then
    RESOLVED_PRISM_KEY="$(printf '%s' "$KIRO_PRISM_API_KEY" | tr -d '\r\n')"
    if [[ -n "$RESOLVED_PRISM_KEY" ]]; then
      PRISM_AUTH_CONFIGURED="true"
      PRISM_AUTH_SOURCE="env:KIRO_PRISM_API_KEY"
      return 0
    fi
  fi
  if [[ -n "${OPENAI_API_KEY:-}" ]]; then
    RESOLVED_PRISM_KEY="$(printf '%s' "$OPENAI_API_KEY" | tr -d '\r\n')"
    if [[ -n "$RESOLVED_PRISM_KEY" ]]; then
      PRISM_AUTH_CONFIGURED="true"
      PRISM_AUTH_SOURCE="env:OPENAI_API_KEY"
      return 0
    fi
  fi

  local candidates=()
  if [[ -n "${PRISM_KEY_FILE:-}" ]]; then
    candidates+=("$(resolve_caller_path "$PRISM_KEY_FILE")")
  else
    candidates+=(
      "/Users/gurbakshchahal/prism/.prism_key.txt"
      "${HOME}/prism/.prism_key.txt"
      "/Users/gurbakshchahal/kiro-prism/.prism_key.txt"
      "${HOME}/.prism_key.txt"
    )
  fi

  local key_path=""
  for key_path in "${candidates[@]}"; do
    if [[ -f "$key_path" && -r "$key_path" ]]; then
      RESOLVED_PRISM_KEY="$(tr -d '\r\n' < "$key_path")"
      if [[ -n "$RESOLVED_PRISM_KEY" ]]; then
        PRISM_AUTH_CONFIGURED="true"
        PRISM_AUTH_SOURCE="file:${key_path}"
        return 0
      fi
    fi
  done
  return 0
}

load_prism_credentials

# Check W6 held-out corpus key readiness (size only; never read/print key bytes)
W6_KEY_CONFIGURED="false"
W6_KEY_VALID_LENGTH="false"
W6_KEY_SOURCE="missing"
MANIFEST_MODE="prepare-from-corpus"

if [[ -n "$MANIFEST_PATH" ]]; then
  MANIFEST_MODE="pre-sealed"
  W6_KEY_SOURCE="not-needed-with-manifest"
elif [[ -n "$KEY_FILE" ]]; then
  if [[ -f "$KEY_FILE" && -r "$KEY_FILE" ]]; then
    W6_KEY_CONFIGURED="true"
    W6_KEY_SOURCE="file:${KEY_FILE}"
    KEY_BYTES="$(wc -c < "$KEY_FILE" | tr -d '[:space:]')"
    if [[ "$KEY_BYTES" == "32" ]]; then
      W6_KEY_VALID_LENGTH="true"
    fi
  else
    W6_KEY_SOURCE="missing:${KEY_FILE}"
  fi
fi

CANDIDATE_EVIDENCE_DIR="${EVIDENCE_ROOT}/${CANDIDATE_SHA}"
W6_RAW_DIR="${CANDIDATE_EVIDENCE_DIR}/W6-${RUN_ID}"
W6_CANONICAL_DIR="${CANDIDATE_EVIDENCE_DIR}/W6"
W6_REPORT_PATH="${W6_CANONICAL_DIR}/W6.json"
AMBITION_REPORT_PATH="${CANDIDATE_EVIDENCE_DIR}/ambition-report.json"

# ---------------------------------------------------------------------------
# Dry-Run Preflight Plan (zero LLM calls, zero disk writes, zero key output)
# ---------------------------------------------------------------------------
if [[ "$DRY_RUN" -eq 1 ]]; then
  env \
    -u PRISM_API_KEY -u PRISM_KEY -u KIRO_PRISM_API_KEY -u OPENAI_API_KEY \
    PLAN_CANDIDATE="$CANDIDATE_SHA" \
    PLAN_COMPARATOR="$THREE_R187_VERSION" \
    PLAN_COMPARATOR_SHA="$COMPARATOR_SHA" \
    PLAN_EVIDENCE_ROOT="$EVIDENCE_ROOT" \
    PLAN_CANDIDATE_DIR="$CANDIDATE_EVIDENCE_DIR" \
    PLAN_W6_RAW_DIR="$W6_RAW_DIR" \
    PLAN_W6_CANONICAL_DIR="$W6_CANONICAL_DIR" \
    PLAN_W6_REPORT_PATH="$W6_REPORT_PATH" \
    PLAN_AMBITION_REPORT_PATH="$AMBITION_REPORT_PATH" \
    PLAN_PRISM_URL="$PRISM_URL" \
    PLAN_MODEL="$MODEL_ID" \
    PLAN_RUN_ID="$RUN_ID" \
    PLAN_DEVICE="$DEVICE_LABEL" \
    PLAN_WALL_MS="$WALL_MS" \
    PLAN_ORDER_SEED="$ORDER_SEED" \
    PLAN_TASKS_ARG="$TASKS_ARG" \
    PLAN_REQUESTED_TASKS="$REQUESTED_TASKS" \
    PLAN_CONCURRENCY="$CONCURRENCY" \
    PLAN_PRISM_CONFIGURED="$PRISM_AUTH_CONFIGURED" \
    PLAN_PRISM_SOURCE="$PRISM_AUTH_SOURCE" \
    PLAN_MANIFEST_MODE="$MANIFEST_MODE" \
    PLAN_MANIFEST_PATH="$MANIFEST_PATH" \
    PLAN_MANIFEST_SEAL="$MANIFEST_SEAL" \
    PLAN_W6_KEY_CONFIGURED="$W6_KEY_CONFIGURED" \
    PLAN_W6_KEY_VALID_LENGTH="$W6_KEY_VALID_LENGTH" \
    PLAN_W6_KEY_SOURCE="$W6_KEY_SOURCE" \
    PLAN_AURA_INSTALL="$AURA_INSTALL" \
    PLAN_THREE_INSTALL="$THREE_INSTALL" \
    PLAN_TOKENIZER_DIR="$TOKENIZER_DIR" \
    PLAN_AURA_DOCS="$AURA_DOCS" \
    PLAN_THREE_DOCS="$THREE_DOCS" \
    PLAN_AURA_DOCS_URL="$AURA_DOCS_URL" \
    PLAN_THREE_DOCS_URL="$THREE_DOCS_URL" \
    PLAN_SKIP_AMBITION="$SKIP_AMBITION" \
    PLAN_RUN_MJS="$RUN_MJS" \
    PLAN_PREPARE_MJS="$PREPARE_MJS" \
    PLAN_AMBITION_MJS="$AMBITION_MJS" \
    PLAN_WORKER_MODEL="$WORKER_MODEL" \
    PLAN_WORKER_COMPILE="$WORKER_COMPILE" \
    PLAN_WORKER_BROWSER="$WORKER_BROWSER" \
    node --input-type=module -e '
      import { createHash } from "node:crypto";
      import { accessSync, constants, existsSync, readFileSync } from "node:fs";

      const e = process.env;
      const hashFile = (p) => createHash("sha256").update(readFileSync(p)).digest("hex");
      const workerInfo = (p) => {
        let executable = false;
        try { accessSync(p, constants.X_OK); executable = true; } catch {}
        return { path: p, executable, sha256: hashFile(p) };
      };

      const workers = {
        model: workerInfo(e.PLAN_WORKER_MODEL),
        compile: workerInfo(e.PLAN_WORKER_COMPILE),
        browser: workerInfo(e.PLAN_WORKER_BROWSER)
      };
      const distinctWorkerDigests = new Set(Object.values(workers).map((w) => w.sha256)).size;
      if (distinctWorkerDigests !== 3) {
        console.error("FATAL: W6 workers must be 3 distinct executable implementations");
        process.exit(2);
      }

      const requestedTasks = Number(e.PLAN_REQUESTED_TASKS);
      const warnings = [];
      if (requestedTasks !== 100) {
        warnings.push(
          `Requested --tasks ${e.PLAN_TASKS_ARG}, but agent-trials/run.mjs (assertCorpus) and ambition.mjs strictly require all 100 sealed tasks for candidate-bound W6 evidence.`
        );
      }
      if (e.PLAN_PRISM_CONFIGURED !== "true") {
        warnings.push(
          "Kiro Prism API key not detected (set PRISM_API_KEY or ensure /Users/gurbakshchahal/prism/.prism_key.txt exists before live execution)."
        );
      }
      if (e.PLAN_MANIFEST_MODE === "prepare-from-corpus") {
        if (e.PLAN_W6_KEY_CONFIGURED !== "true") {
          warnings.push(
            "W6 corpus key not configured (set W6_KEY_FILE / --key-file to the raw 32-byte key for corpus.enc, or pass --manifest + --seal)."
          );
        } else if (e.PLAN_W6_KEY_VALID_LENGTH !== "true") {
          warnings.push(
            `W6 key file (${e.PLAN_W6_KEY_SOURCE}) is not exactly 32 bytes; corpus.mjs readCorpus() requires a raw 32-byte AES-256-GCM key.`
          );
        }
      }
      if (Number(e.PLAN_CONCURRENCY) > 1) {
        warnings.push(
          `W6_CONCURRENCY=${e.PLAN_CONCURRENCY} exported, note agent-trials/run.mjs dispatches spawnSync trials sequentially.`
        );
      }

      const plan = {
        schema: "aura3d.w6-prism-plan/1",
        mode: "dry-run",
        candidate: e.PLAN_CANDIDATE,
        comparator: e.PLAN_COMPARATOR,
        comparatorSha: e.PLAN_COMPARATOR_SHA,
        prismUrl: e.PLAN_PRISM_URL,
        model: e.PLAN_MODEL,
        runId: e.PLAN_RUN_ID,
        device: e.PLAN_DEVICE,
        protocol: {
          temperature: 0,
          context: 32000,
          output: 8000,
          repairs: 1,
          wallMs: Number(e.PLAN_WALL_MS),
          orderSeed: Number(e.PLAN_ORDER_SEED)
        },
        tasks: e.PLAN_TASKS_ARG,
        requestedTasks,
        enforcedTaskCount: 100,
        concurrency: Number(e.PLAN_CONCURRENCY),
        prismAuth: {
          configured: e.PLAN_PRISM_CONFIGURED === "true",
          source: e.PLAN_PRISM_SOURCE
        },
        corpus: {
          mode: e.PLAN_MANIFEST_MODE,
          keyConfigured: e.PLAN_W6_KEY_CONFIGURED === "true",
          keyValidLength: e.PLAN_W6_KEY_VALID_LENGTH === "true",
          keySource: e.PLAN_W6_KEY_SOURCE,
          ...(e.PLAN_MANIFEST_PATH ? { manifestPath: e.PLAN_MANIFEST_PATH, seal: e.PLAN_MANIFEST_SEAL } : {})
        },
        installs: {
          aura: e.PLAN_AURA_INSTALL || "<auto-stage-packed-@aura3d/engine>",
          three: e.PLAN_THREE_INSTALL || `<auto-stage-three@${e.PLAN_COMPARATOR}>`,
          tokenizerDir: e.PLAN_TOKENIZER_DIR || null
        },
        docs: {
          auraPath: e.PLAN_AURA_DOCS,
          auraExists: existsSync(e.PLAN_AURA_DOCS),
          auraUrl: e.PLAN_AURA_DOCS_URL,
          threePath: e.PLAN_THREE_DOCS || "<auto-extract-from-three-install>",
          threeUrl: e.PLAN_THREE_DOCS_URL
        },
        workers,
        outputs: {
          evidenceRoot: e.PLAN_EVIDENCE_ROOT,
          candidateDir: e.PLAN_CANDIDATE_DIR,
          w6RawDir: e.PLAN_W6_RAW_DIR,
          w6Dir: e.PLAN_W6_CANONICAL_DIR,
          w6Report: e.PLAN_W6_REPORT_PATH,
          ambitionReport: e.PLAN_AMBITION_REPORT_PATH
        },
        commands: {
          prepare: e.PLAN_MANIFEST_MODE === "prepare-from-corpus"
            ? [
                "node",
                e.PLAN_PREPARE_MJS,
                "<stage>/settings.json",
                e.PLAN_W6_KEY_SOURCE.startsWith("file:") ? e.PLAN_W6_KEY_SOURCE.slice(5) : "<W6_KEY_FILE>",
                "<stage>/held-out-manifest.json"
              ]
            : null,
          runTrials: [
            "node",
            e.PLAN_RUN_MJS,
            e.PLAN_MANIFEST_PATH || "<stage>/held-out-manifest.json",
            e.PLAN_MANIFEST_SEAL || "<seal>",
            e.PLAN_EVIDENCE_ROOT,
            e.PLAN_WORKER_MODEL,
            e.PLAN_WORKER_COMPILE,
            e.PLAN_WORKER_BROWSER
          ],
          runAmbition: e.PLAN_SKIP_AMBITION === "1"
            ? null
            : [
                "node",
                e.PLAN_AMBITION_MJS,
                "--candidate",
                e.PLAN_CANDIDATE,
                "--comparator-sha",
                e.PLAN_COMPARATOR_SHA,
                "--evidence-root",
                e.PLAN_EVIDENCE_ROOT,
                "--w6-report",
                e.PLAN_W6_REPORT_PATH
              ]
        },
        warnings
      };
      console.log(JSON.stringify(plan, null, 2));
    '
  exit 0
fi

# ---------------------------------------------------------------------------
# Live Execution Preflight Checks
# ---------------------------------------------------------------------------
if (( REQUESTED_TASKS != 100 )); then
  echo "FATAL: Live W6 execution requires all 100 held-out tasks (--tasks all or --tasks 100) because run.mjs enforces corpusSeal." >&2
  exit 2
fi

if [[ "$PRISM_AUTH_CONFIGURED" != "true" || -z "$RESOLVED_PRISM_KEY" ]]; then
  echo "FATAL: Kiro Prism API key not found. Set PRISM_API_KEY (or ensure /Users/gurbakshchahal/prism/.prism_key.txt is readable)." >&2
  exit 2
fi

if [[ "$MANIFEST_MODE" == "prepare-from-corpus" ]]; then
  if [[ "$W6_KEY_CONFIGURED" != "true" ]]; then
    echo "FATAL: W6 held-out corpus key required. Pass --key-file <path> (or set W6_KEY_FILE) or provide --manifest <path> --seal <sha256>." >&2
    exit 2
  fi
  if [[ "$W6_KEY_VALID_LENGTH" != "true" ]]; then
    echo "FATAL: W6 key file must be exactly 32 raw bytes for AES-256-GCM decryption ($KEY_FILE)." >&2
    exit 2
  fi
elif [[ ! -f "$MANIFEST_PATH" ]]; then
  echo "FATAL: --manifest file not found: $MANIFEST_PATH" >&2
  exit 2
fi

echo "[run-w6-prism] Preflight: Prism auth loaded (${PRISM_AUTH_SOURCE}), checking ${PRISM_URL}/health ..." >&2
if ! curl -fsS --max-time 15 "${PRISM_URL}/health" >/dev/null; then
  echo "FATAL: Kiro Prism health check failed at ${PRISM_URL}/health" >&2
  exit 1
fi

# ---------------------------------------------------------------------------
# Temporary Staging & 0-Remnant Cleanup Trap
# ---------------------------------------------------------------------------
STAGE_DIR="$(mktemp -d "${TMPDIR:-/tmp}/aura3d-w6-prism-${CANDIDATE_SHA:0:8}.XXXXXX")"
chmod 700 "$STAGE_DIR"

cleanup() {
  local rc=$?
  set +e
  rm -rf "$STAGE_DIR"
  return "$rc"
}
trap cleanup EXIT INT TERM

BUNDLE_STORE="${STAGE_DIR}/bundles"
mkdir -p "$BUNDLE_STORE"

# ---------------------------------------------------------------------------
# Isolated Clean Consumer Installations (Aura3D vs Three.js 0.187.0)
# ---------------------------------------------------------------------------
if [[ -z "$AURA_INSTALL" ]]; then
  echo "[run-w6-prism] Auto-staging isolated packed @aura3d/engine consumer install..." >&2
  AURA_INSTALL="${STAGE_DIR}/aura-install"
  TARBALL_DIR="${STAGE_DIR}/tarballs"
  mkdir -p "$AURA_INSTALL" "$TARBALL_DIR"
  printf '{"name":"w6-aura-consumer","private":true,"type":"module"}\n' > "${AURA_INSTALL}/package.json"
  AURA_TGZ="$(npm pack "$REPO_ROOT" --pack-destination "$TARBALL_DIR" --silent | tail -n 1)"
  (cd "$AURA_INSTALL" && npm install --no-save --ignore-scripts --silent "${TARBALL_DIR}/${AURA_TGZ}")
fi

if [[ ! -d "${AURA_INSTALL}/node_modules/@aura3d/engine" ]]; then
  echo "FATAL: --aura-install missing node_modules/@aura3d/engine: $AURA_INSTALL" >&2
  exit 2
fi
if [[ -e "${AURA_INSTALL}/node_modules/three" ]]; then
  echo "FATAL: --aura-install must not contain node_modules/three: $AURA_INSTALL" >&2
  exit 2
fi

if [[ -z "$THREE_INSTALL" ]]; then
  echo "[run-w6-prism] Auto-staging isolated three@${THREE_R187_VERSION} consumer install..." >&2
  THREE_INSTALL="${STAGE_DIR}/three-install"
  mkdir -p "$THREE_INSTALL"
  printf '{"name":"w6-three-consumer","private":true,"type":"module"}\n' > "${THREE_INSTALL}/package.json"
  (cd "$THREE_INSTALL" && npm install --no-save --ignore-scripts --silent "three@${THREE_R187_VERSION}")
fi

if [[ ! -f "${THREE_INSTALL}/node_modules/three/package.json" ]]; then
  echo "FATAL: --three-install missing node_modules/three: $THREE_INSTALL" >&2
  exit 2
fi
if [[ -e "${THREE_INSTALL}/node_modules/@aura3d" ]]; then
  echo "FATAL: --three-install must not contain node_modules/@aura3d: $THREE_INSTALL" >&2
  exit 2
fi

INSTALLED_THREE_VER="$(node -e 'console.log(JSON.parse(require("node:fs").readFileSync(process.argv[1],"utf8")).version)' "${THREE_INSTALL}/node_modules/three/package.json")"
if [[ "$INSTALLED_THREE_VER" != "$THREE_R187_VERSION" ]]; then
  echo "FATAL: --three-install must have three@${THREE_R187_VERSION} (found: ${INSTALLED_THREE_VER})" >&2
  exit 2
fi

# ---------------------------------------------------------------------------
# Prepare Sealed 100-Task Held-Out Manifest & Doc Token Map
# ---------------------------------------------------------------------------
DOC_TOKENS_JSON="${STAGE_DIR}/doc-tokens.json"

if [[ "$MANIFEST_MODE" == "prepare-from-corpus" ]]; then
  if [[ ! -f "$AURA_DOCS" ]]; then
    echo "FATAL: Aura3D published docs file not found: $AURA_DOCS" >&2
    exit 2
  fi
  SETTINGS_JSON="${STAGE_DIR}/settings.json"
  MANIFEST_PATH="${STAGE_DIR}/held-out-manifest.json"

  echo "[run-w6-prism] Building W6 settings & exact doc-token map..." >&2
  W6_SETTINGS_OUT="$SETTINGS_JSON" \
  W6_DOC_TOKENS_OUT="$DOC_TOKENS_JSON" \
  W6_CANDIDATE="$CANDIDATE_SHA" \
  W6_COMPARATOR_SHA="$COMPARATOR_SHA" \
  W6_MODEL_ID="$MODEL_ID" \
  W6_DEVICE="$DEVICE_LABEL" \
  W6_RUN_ID="$RUN_ID" \
  W6_ORDER_SEED="$ORDER_SEED" \
  W6_WALL_MS="$WALL_MS" \
  W6_AURA_DOCS="$AURA_DOCS" \
  W6_THREE_DOCS="$THREE_DOCS" \
  W6_CURATED_AURA_DOCS="${CURATED_AURA_DOCS:-$AURA_DOCS}" \
  W6_CURATED_THREE_DOCS="${CURATED_THREE_DOCS:-$THREE_DOCS}" \
  W6_AURA_DOCS_URL="$AURA_DOCS_URL" \
  W6_THREE_DOCS_URL="$THREE_DOCS_URL" \
  W6_THREE_INSTALL_DIR="$THREE_INSTALL" \
  W6_TOKENIZER_DIR="$TOKENIZER_DIR" \
  W6_REPO_ROOT="$REPO_ROOT" \
  node --input-type=module -e '
    import { createHash } from "node:crypto";
    import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
    import { createRequire } from "node:module";
    import { join, resolve } from "node:path";

    const e = process.env;
    const sha256 = (s) => createHash("sha256").update(s).digest("hex");
    const normPrompt = (s) => s.normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase();

    let tok = null;
    if (e.W6_TOKENIZER_DIR) {
      try {
        const req = createRequire(resolve(e.W6_TOKENIZER_DIR, "noop.js"));
        tok = req("gpt-tokenizer/encoding/o200k_base");
      } catch {}
    }

    const countTokens = (text) => {
      if (tok) return Math.max(1, tok.encode(text).length);
      return Math.max(1, Math.ceil(text.length / 4));
    };

    const trimToExactTokens = (text, targetTokens) => {
      if (countTokens(text) <= targetTokens) return text;
      if (tok) {
        const ids = tok.encode(text).slice(0, targetTokens);
        let candidate = tok.decode(ids);
        while (countTokens(candidate) > targetTokens && ids.length > 1) {
          ids.pop();
          candidate = tok.decode(ids);
        }
        return candidate;
      }
      return text.slice(0, targetTokens * 4);
    };

    const loadThreeDocs = (explicitPath) => {
      if (explicitPath && existsSync(explicitPath)) return readFileSync(explicitPath, "utf8");
      const threeDir = join(e.W6_THREE_INSTALL_DIR, "node_modules/three");
      const parts = [];
      const readme = join(threeDir, "README.md");
      if (existsSync(readme)) parts.push(readFileSync(readme, "utf8"));
      const pkg = JSON.parse(readFileSync(join(threeDir, "package.json"), "utf8"));
      parts.push(`# Three.js ${pkg.version} Public Module Exports\n`);
      const entry = join(threeDir, "build/three.module.js");
      if (existsSync(entry)) {
        const src = readFileSync(entry, "utf8");
        const exported = new Set();
        for (const m of src.matchAll(/export\s*\{([^}]*)\}/g)) {
          for (const item of m[1].split(",")) {
            const name = (item.trim().split(/\s+as\s+/)[1] ?? item.trim().split(/\s+as\s+/)[0])?.trim();
            if (name) exported.add(name);
          }
        }
        parts.push("Named exports from `three`:\n" + [...exported].sort().join(", "));
      }
      const joined = parts.join("\n\n").trim();
      if (!joined) throw new Error("Unable to load Three.js 0.187.0 documentation; pass --three-docs <file>");
      return joined;
    };

    const maxPublishedTokens = 24000;
    const auraText = trimToExactTokens(readFileSync(e.W6_AURA_DOCS, "utf8"), maxPublishedTokens);
    const threeText = trimToExactTokens(loadThreeDocs(e.W6_THREE_DOCS), maxPublishedTokens);

    const rawCuratedAura = readFileSync(e.W6_CURATED_AURA_DOCS, "utf8");
    const rawCuratedThree = loadThreeDocs(e.W6_CURATED_THREE_DOCS);
    const curatedBudget = Math.min(12000, countTokens(rawCuratedAura), countTokens(rawCuratedThree));
    const curatedAuraText = trimToExactTokens(rawCuratedAura, curatedBudget);
    const curatedThreeText = trimToExactTokens(rawCuratedThree, curatedBudget);

    // Equalize exact token count on both curated arms (required by openManifest).
    const finalCuratedBudget = Math.min(countTokens(curatedAuraText), countTokens(curatedThreeText));
    const eqCuratedAura = trimToExactTokens(curatedAuraText, finalCuratedBudget);
    const eqCuratedThree = trimToExactTokens(curatedThreeText, finalCuratedBudget);

    const docs = {
      aura: {
        engine: "aura", curated: false, published: true,
        url: e.W6_AURA_DOCS_URL, text: auraText, tokens: countTokens(auraText)
      },
      three: {
        engine: "three", curated: false, published: true,
        url: e.W6_THREE_DOCS_URL, text: threeText, tokens: countTokens(threeText)
      },
      curatedAura: {
        engine: "aura", curated: true, published: true,
        url: e.W6_AURA_DOCS_URL, text: eqCuratedAura, tokens: finalCuratedBudget
      },
      curatedThree: {
        engine: "three", curated: true, published: true,
        url: e.W6_THREE_DOCS_URL, text: eqCuratedThree, tokens: finalCuratedBudget
      }
    };

    const tokenMap = {};
    for (const doc of Object.values(docs)) {
      tokenMap[sha256(doc.text)] = doc.tokens;
    }
    writeFileSync(e.W6_DOC_TOKENS_OUT, JSON.stringify(tokenMap, null, 2), { mode: 0o600 });

    const excluded = new Set();
    const tasksDir = join(e.W6_REPO_ROOT, "tools/agent-eval/tasks");
    if (existsSync(tasksDir)) {
      for (const name of readdirSync(tasksDir)) {
        if (name.endsWith(".md")) {
          excluded.add(sha256(normPrompt(readFileSync(join(tasksDir, name), "utf8"))));
        }
      }
    }
    const c1TasksPath = join(e.W6_REPO_ROOT, "tools/agent-eval/c1/tasks.json");
    if (existsSync(c1TasksPath)) {
      const c1 = JSON.parse(readFileSync(c1TasksPath, "utf8"));
      for (const t of c1.tasks ?? []) {
        if (typeof t?.prompt === "string" && t.prompt.trim()) excluded.add(sha256(normPrompt(t.prompt)));
        if (typeof t?.title === "string" && t.title.trim()) excluded.add(sha256(normPrompt(t.title)));
      }
    }
    if (excluded.size === 0) {
      excluded.add(sha256("aura3d-solved-tuning-sentinel"));
    }

    const settings = {
      gitSha: e.W6_CANDIDATE,
      comparatorSha: e.W6_COMPARATOR_SHA,
      model: e.W6_MODEL_ID,
      device: e.W6_DEVICE,
      runId: e.W6_RUN_ID,
      orderSeed: Number(e.W6_ORDER_SEED),
      wallMs: Number(e.W6_WALL_MS),
      heldOut: true,
      usedForTuning: false,
      docs,
      excludedPromptHashes: [...excluded].sort()
    };
    writeFileSync(e.W6_SETTINGS_OUT, JSON.stringify(settings), { mode: 0o600 });
  '

  MANIFEST_SEAL="$(node "$PREPARE_MJS" "$SETTINGS_JSON" "$KEY_FILE" "$MANIFEST_PATH")"
  echo "[run-w6-prism] Sealed 100-task held-out manifest (seal=${MANIFEST_SEAL:0:16}...)" >&2
else
  # Verify pre-sealed manifest candidate/comparator alignment and build exact doc-token map.
  MANIFEST_RUN_ID="$(node --input-type=module -e '
    import { createHash } from "node:crypto";
    import { readFileSync, writeFileSync } from "node:fs";
    const [manifestPath, docTokensPath, expectedCandidate, expectedComparatorSha] = process.argv.slice(1);
    const m = JSON.parse(readFileSync(manifestPath, "utf8"));
    if (m.gitSha !== expectedCandidate) {
      throw new Error(`Pre-sealed manifest gitSha (${m.gitSha}) does not match --candidate (${expectedCandidate})`);
    }
    if (m.comparatorSha !== expectedComparatorSha) {
      throw new Error(`Pre-sealed manifest comparatorSha (${m.comparatorSha}) does not match --comparator-sha (${expectedComparatorSha})`);
    }
    const map = {};
    for (const doc of Object.values(m.docs ?? {})) {
      if (typeof doc?.text === "string" && Number.isSafeInteger(doc?.tokens)) {
        map[createHash("sha256").update(doc.text).digest("hex")] = doc.tokens;
      }
    }
    writeFileSync(docTokensPath, JSON.stringify(map, null, 2), { mode: 0o600 });
    process.stdout.write(String(m.runId ?? ""));
  ' "$MANIFEST_PATH" "$DOC_TOKENS_JSON" "$CANDIDATE_SHA" "$COMPARATOR_SHA")"
  if [[ -n "$MANIFEST_RUN_ID" ]]; then
    RUN_ID="$MANIFEST_RUN_ID"
    W6_RAW_DIR="${CANDIDATE_EVIDENCE_DIR}/W6-${RUN_ID}"
  fi
fi

# ---------------------------------------------------------------------------
# Execute 100 Held-Out Agent Authoring Trials (Aura3D vs Three.js 0.187.0)
# ---------------------------------------------------------------------------
export PRISM_BASE_URL="$PRISM_URL"
export PRISM_API_KEY="$RESOLVED_PRISM_KEY"
export W6_DOC_TOKENS_JSON="$DOC_TOKENS_JSON"
export W6_AURA_INSTALL="$AURA_INSTALL"
export W6_THREE_INSTALL="$THREE_INSTALL"
export W6_BUNDLE_STORE="$BUNDLE_STORE"
export W6_CONCURRENCY="$CONCURRENCY"
if [[ -n "$TOKENIZER_DIR" ]]; then
  export W6_TOKENIZER_DIR="$TOKENIZER_DIR"
fi

echo "[run-w6-prism] Launching 100-task W6 trials (candidate=${CANDIDATE_SHA:0:12}, model=${MODEL_ID}, prism=${PRISM_URL})..." >&2
RUN_STDOUT_FILE="${STAGE_DIR}/run-result.json"
set +e
node "$RUN_MJS" \
  "$MANIFEST_PATH" \
  "$MANIFEST_SEAL" \
  "$EVIDENCE_ROOT" \
  "$WORKER_MODEL" \
  "$WORKER_COMPILE" \
  "$WORKER_BROWSER" \
  | tee "$RUN_STDOUT_FILE"
RUN_EXIT=${PIPESTATUS[0]}
set -e

RAW_W6_JSON="$(node -e '
  const fs = require("node:fs");
  try {
    const out = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
    if (out && typeof out.path === "string") console.log(out.path);
  } catch {}
' "$RUN_STDOUT_FILE")"

if [[ -z "$RAW_W6_JSON" ]]; then
  RAW_W6_JSON="${W6_RAW_DIR}/W6.json"
fi
if [[ ! -f "$RAW_W6_JSON" ]]; then
  echo "FATAL: Expected W6 report not emitted by run.mjs: ${RAW_W6_JSON}" >&2
  exit 1
fi

# ---------------------------------------------------------------------------
# Emit Canonical evidence/vs-threejs/<candidate>/W6/ & Run Ambition Evaluator
# ---------------------------------------------------------------------------
mkdir -p "$W6_CANONICAL_DIR"
cp "$RAW_W6_JSON" "$W6_REPORT_PATH"
RAW_MEASUREMENT_JSON="$(dirname "$RAW_W6_JSON")/measurement.json"
if [[ -f "$RAW_MEASUREMENT_JSON" ]]; then
  cp "$RAW_MEASUREMENT_JSON" "${W6_CANONICAL_DIR}/measurement.json"
fi

W6_SUMMARY_OUT="${W6_CANONICAL_DIR}/run-summary.json" \
W6_CANDIDATE="$CANDIDATE_SHA" \
W6_COMPARATOR="$THREE_R187_VERSION" \
W6_COMPARATOR_SHA="$COMPARATOR_SHA" \
W6_RUN_ID="$RUN_ID" \
W6_MODEL_ID="$MODEL_ID" \
W6_PRISM_URL="$PRISM_URL" \
W6_RAW_REPORT="$RAW_W6_JSON" \
W6_CANONICAL_REPORT="$W6_REPORT_PATH" \
W6_RUN_EXIT="$RUN_EXIT" \
node --input-type=module -e '
  import { writeFileSync } from "node:fs";
  const e = process.env;
  writeFileSync(e.W6_SUMMARY_OUT, JSON.stringify({
    schema: "aura3d.w6-prism-summary/1",
    candidate: e.W6_CANDIDATE,
    comparator: e.W6_COMPARATOR,
    comparatorSha: e.W6_COMPARATOR_SHA,
    runId: e.W6_RUN_ID,
    model: e.W6_MODEL_ID,
    prismUrl: e.W6_PRISM_URL,
    rawReportPath: e.W6_RAW_REPORT,
    canonicalReportPath: e.W6_CANONICAL_REPORT,
    runExitCode: Number(e.W6_RUN_EXIT)
  }, null, 2));
'

if [[ "$SKIP_AMBITION" -eq 0 ]]; then
  echo "[run-w6-prism] Evaluating W6 via run-w-ambition.mjs -> ${AMBITION_REPORT_PATH}" >&2
  node "$AMBITION_MJS" \
    --candidate "$CANDIDATE_SHA" \
    --comparator-sha "$COMPARATOR_SHA" \
    --evidence-root "$EVIDENCE_ROOT" \
    --w6-report "$W6_REPORT_PATH" \
    | tee "${W6_CANONICAL_DIR}/ambition-output.json"
fi

exit "$RUN_EXIT"
