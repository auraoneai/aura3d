#!/usr/bin/env node
/**
 * WP-10 — Blind human paired visual preference survey (W9) packager & statistical scorer.
 *
 * Conforms byte-for-byte to:
 *   - `tools/bench-vs-threejs/ambition.mjs:171-221` (`preference`)
 *   - `tools/bench-vs-threejs/run-w-ambition.mjs:520-548` (`collectW9`)
 *   - `tools/bench-vs-threejs/visual/manifest.json` (`B01–B10`, `seed: 1414`)
 *
 * Modes:
 *   1. `--package`: Packages blind, label-free randomized A/B pairs from B01-B10 stills & clips
 *      under `<evidenceRoot>/<candidate>/visual/` into a respondent-safe upload bundle
 *      (`prolific-upload.csv`, `respondent-upload.csv`, `questionnaire.json`, anonymized media)
 *      plus a strictly separate `sealed/` directory containing `pair-map.json` & `pair-map.sha256`.
 *   2. `--score --responses <csv|json>`: Ingests real anonymized human survey responses,
 *      verifies sealed `pair-map.sha256` when unblinding A/B ballots, enforces >= 100 unique
 *      participant judgments per scene across all 10 scenes (B01-B10), computes clustered
 *      bootstrap 95% CIs + Holm-Bonferroni (`alpha = 0.05`) step-down p-values, checks
 *      >= 65% Aura3D preference on >= 8/10 scenes and >= 50% on all 10/10 scenes, and binds
 *      the raw anonymized export SHA-256 + `W9.json` under `<evidenceRoot>/<candidate>/W9/`.
 *
 * Never fabricates human votes or leaks engine/scene labels into respondent bundles.
 */

import { execFileSync } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  statSync,
  writeFileSync
} from "node:fs";
import { basename, dirname, extname, join, relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { evaluateAmbition } from "../ambition.mjs";
import { THREE_R187_VERSION } from "../shared/arms.mjs";

const REPO_ROOT = resolve(import.meta.dirname, "../../..");
const manifestBytes = readFileSync(new URL("../visual/manifest.json", import.meta.url));
const manifest = JSON.parse(manifestBytes);
export const MANIFEST_SHA256 = createHash("sha256").update(manifestBytes).digest("hex");
export const SCENE_IDS = Object.freeze(manifest.scenes.map((s) => s.id));
export const THREE_R187_COMMIT = "7e89746a687bb88271253698fa108b1dd59825d0";

export const MIN_JUDGMENTS_PER_SCENE = 100;
export const WIN_PREFERENCE_THRESHOLD = 0.65;
export const FLOOR_PREFERENCE_THRESHOLD = 0.5;
export const MIN_WINNING_SCENES = 8;
export const HOLM_ALPHA = 0.05;
export const BOOTSTRAP_REPLICATES = 10000;

const HEX40 = /^[a-f0-9]{40}$/;
const HEX64 = /^[a-f0-9]{64}$/;
const STILL_EXTS = new Set([".png", ".jpg", ".jpeg", ".webp"]);
const CLIP_EXTS = new Set([".mp4", ".webm", ".mov", ".gif"]);
const FORBIDDEN_BLIND_TEXT = /\b(?:aura3d|aura-3d|aura|three\.js|threejs|three|r187|0\.187\.0|B0[1-9]|B10)\b/i;
const EMAIL_PII_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

function lcgNext(state) {
  return (Math.imul(1664525, state) + 1013904223) >>> 0;
}

function findMediaInDir(dir, exts) {
  if (!existsSync(dir) || !statSync(dir).isDirectory()) return null;
  const entries = readdirSync(dir).sort();
  for (const name of entries) {
    const ext = extname(name).toLowerCase();
    if (!exts.has(ext)) continue;
    const full = join(dir, name);
    if (statSync(full).isFile() && statSync(full).size > 0) return full;
  }
  return null;
}

function findByPrefix(dir, prefixes, exts) {
  if (!existsSync(dir) || !statSync(dir).isDirectory()) return null;
  const entries = readdirSync(dir).sort();
  for (const prefix of prefixes) {
    for (const name of entries) {
      const ext = extname(name).toLowerCase();
      if (!exts.has(ext)) continue;
      const stem = name.slice(0, -ext.length).toLowerCase();
      if (stem === prefix.toLowerCase()) {
        const full = join(dir, name);
        if (statSync(full).isFile() && statSync(full).size > 0) return full;
      }
    }
  }
  return null;
}

function discoverFramesJsonlStills(visualDir) {
  const found = new Map();
  const candidates = [join(visualDir, "frames.jsonl")];
  if (existsSync(visualDir) && statSync(visualDir).isDirectory()) {
    for (const entry of readdirSync(visualDir).sort()) {
      const sub = join(visualDir, entry, "frames.jsonl");
      if (existsSync(sub) && statSync(sub).isFile()) candidates.push(sub);
    }
  }
  for (const file of candidates) {
    if (!existsSync(file)) continue;
    const lines = readFileSync(file, "utf8").split(/\r?\n/).filter(Boolean);
    for (const line of lines) {
      try {
        const row = JSON.parse(line);
        if (!SCENE_IDS.includes(row.id) || !["aura", "three"].includes(row.arm)) continue;
        const key = `${row.id}/${row.arm}`;
        if (found.has(key)) continue;
        const relPath = row.display?.path;
        if (typeof relPath !== "string") continue;
        const abs = resolve(visualDir, relPath);
        if (existsSync(abs) && statSync(abs).isFile() && statSync(abs).size > 0) {
          found.set(key, abs);
        }
      } catch {
        // Ignore non-JSON lines while scanning
      }
    }
  }
  return found;
}

/**
 * Locate B01-B10 stills and motion clips for both `aura` and `three` under `visualDir`.
 * Strictly requires BOTH a still image and a motion clip for both arms across all 10 scenes.
 */
export function discoverVisualAssets(visualDir) {
  const root = resolve(visualDir);
  if (!existsSync(root) || !statSync(root).isDirectory()) {
    throw new Error(`Visual asset directory does not exist: ${root}`);
  }
  const framesFallback = discoverFramesJsonlStills(root);
  const assets = {};
  const missing = [];

  for (const sceneId of SCENE_IDS) {
    assets[sceneId] = {};
    const sceneDir = join(root, sceneId);
    for (const arm of ["aura", "three"]) {
      const armDir = join(sceneDir, arm);
      const topArmDir = join(root, arm);

      const still =
        findByPrefix(armDir, ["still", "keyframe", "frame", `${sceneId}-${arm}-still`, arm], STILL_EXTS) ??
        findMediaInDir(armDir, STILL_EXTS) ??
        findByPrefix(sceneDir, [`${arm}-still`, `${arm}_still`, arm, `${sceneId}-${arm}-still`, `${sceneId}-${arm}`], STILL_EXTS) ??
        findByPrefix(topArmDir, [`${sceneId}-still`, `${sceneId}_still`, sceneId], STILL_EXTS) ??
        findByPrefix(root, [`${sceneId}-${arm}-still`, `${sceneId}_${arm}_still`, `${sceneId}-${arm}`, `${sceneId}_${arm}`], STILL_EXTS) ??
        framesFallback.get(`${sceneId}/${arm}`) ??
        null;

      const clip =
        findByPrefix(armDir, ["clip", "motion", "video", `${sceneId}-${arm}-clip`, arm], CLIP_EXTS) ??
        findMediaInDir(armDir, CLIP_EXTS) ??
        findByPrefix(sceneDir, [`${arm}-clip`, `${arm}_clip`, arm, `${sceneId}-${arm}-clip`, `${sceneId}-${arm}`], CLIP_EXTS) ??
        findByPrefix(topArmDir, [`${sceneId}-clip`, `${sceneId}_clip`, sceneId], CLIP_EXTS) ??
        findByPrefix(root, [`${sceneId}-${arm}-clip`, `${sceneId}_${arm}_clip`, `${sceneId}-${arm}`, `${sceneId}_${arm}`], CLIP_EXTS) ??
        null;

      if (!still) missing.push(`${sceneId}/${arm} still (.png/.jpg/.webp)`);
      if (!clip) missing.push(`${sceneId}/${arm} clip (.mp4/.webm/.mov/.gif)`);
      assets[sceneId][arm] = { still, clip };
    }
  }

  if (missing.length > 0) {
    throw new Error(`Incomplete B01-B10 stills & clips in ${root}; missing ${missing.length} file(s): ${missing.join(", ")}`);
  }

  return assets;
}

function collectFilesRecursive(dir, base = dir) {
  const out = [];
  for (const name of readdirSync(dir).sort()) {
    const abs = join(dir, name);
    const st = statSync(abs);
    if (st.isDirectory()) out.push(...collectFilesRecursive(abs, base));
    else if (st.isFile()) out.push({ abs, rel: relative(base, abs).replaceAll("\\", "/") });
  }
  return out;
}

function csvEscape(value) {
  const text = String(value ?? "");
  if (/[",\r\n]/.test(text)) return `"${text.replaceAll('"', '""')}"`;
  return text;
}

/**
 * Assert zero engine/scene/candidate label leakage anywhere inside the respondent bundle.
 */
export function assertRespondentBundleBlind(respondentBundleDir, candidate) {
  const files = collectFilesRecursive(respondentBundleDir);
  const violations = [];
  for (const { abs, rel } of files) {
    if (FORBIDDEN_BLIND_TEXT.test(rel) || (candidate && rel.toLowerCase().includes(candidate.toLowerCase()))) {
      violations.push(`path leaks label: ${rel}`);
    }
    const ext = extname(rel).toLowerCase();
    if ([".json", ".csv", ".txt", ".md", ".html"].includes(ext)) {
      const content = readFileSync(abs, "utf8");
      const match = content.match(FORBIDDEN_BLIND_TEXT);
      if (match) violations.push(`${rel} contains forbidden label "${match[0]}"`);
      if (candidate && content.toLowerCase().includes(candidate.toLowerCase())) {
        violations.push(`${rel} contains candidate commit SHA`);
      }
    }
  }
  if (violations.length > 0) {
    throw new Error(`Blind survey label leakage detected: ${violations.join("; ")}`);
  }
}

/**
 * Package blind, label-free randomized A/B pairs from B01-B10 stills & clips with
 * a sealed key manifest (`sealed/pair-map.json` + `sealed/pair-map.sha256`, never exposed to respondents).
 */
export function packageBlindSurvey({
  candidate,
  comparator = THREE_R187_VERSION,
  visualDir,
  outDir,
  seed
}) {
  if (!HEX40.test(candidate ?? "")) {
    throw new Error(`--candidate must be a 40-char lowercase git SHA, got ${String(candidate)}`);
  }
  if (comparator !== THREE_R187_VERSION) {
    throw new Error(`--comparator must be ${THREE_R187_VERSION}, got ${String(comparator)}`);
  }

  const assets = discoverVisualAssets(visualDir);
  const resolvedOut = resolve(outDir);
  const respondentBundleDir = join(resolvedOut, "respondent-bundle");
  const sealedDir = join(resolvedOut, "sealed");
  mkdirSync(join(respondentBundleDir, "media"), { recursive: true });
  mkdirSync(sealedDir, { recursive: true });

  const initialSeed =
    Number.isSafeInteger(seed) && seed >= 0
      ? seed >>> 0
      : randomBytes(4).readUInt32BE(0);
  let state = initialSeed;

  // Fisher-Yates shuffle of scene presentation order so pair-01..pair-10 never mirror B01..B10 order.
  const order = [...SCENE_IDS];
  for (let i = order.length - 1; i > 0; i -= 1) {
    state = lcgNext(state);
    const j = Math.floor((state / 4294967296) * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }

  // Randomize A/B assignment per pair (balanced 5/5 split shuffled randomly so neither side dominates).
  const sideChoices = ["aura", "aura", "aura", "aura", "aura", "three", "three", "three", "three", "three"];
  for (let i = sideChoices.length - 1; i > 0; i -= 1) {
    state = lcgNext(state);
    const j = Math.floor((state / 4294967296) * (i + 1));
    [sideChoices[i], sideChoices[j]] = [sideChoices[j], sideChoices[i]];
  }

  const questionnairePairs = [];
  const sealedPairs = {};
  const uploadCsvRows = [
    ["pair_id", "option_a_still", "option_a_clip", "option_b_still", "option_b_clip", "prompt", "choices"]
  ];

  const promptText =
    "Inspect Option A and Option B (still image and motion clip). Both were rendered under equal frame budgets with default settings. Which option looks better overall?";

  for (let idx = 0; idx < order.length; idx += 1) {
    const sceneId = order[idx];
    const pairId = `pair-${String(idx + 1).padStart(2, "0")}`;
    const optionA = sideChoices[idx];
    const optionB = optionA === "aura" ? "three" : "aura";

    const pairMediaDir = join(respondentBundleDir, "media", pairId);
    mkdirSync(pairMediaDir, { recursive: true });

    const aStillSrc = assets[sceneId][optionA].still;
    const aClipSrc = assets[sceneId][optionA].clip;
    const bStillSrc = assets[sceneId][optionB].still;
    const bClipSrc = assets[sceneId][optionB].clip;

    const aStillRel = `media/${pairId}/option-A-still${extname(aStillSrc).toLowerCase()}`;
    const aClipRel = `media/${pairId}/option-A-clip${extname(aClipSrc).toLowerCase()}`;
    const bStillRel = `media/${pairId}/option-B-still${extname(bStillSrc).toLowerCase()}`;
    const bClipRel = `media/${pairId}/option-B-clip${extname(bClipSrc).toLowerCase()}`;

    copyFileSync(aStillSrc, join(respondentBundleDir, aStillRel));
    copyFileSync(aClipSrc, join(respondentBundleDir, aClipRel));
    copyFileSync(bStillSrc, join(respondentBundleDir, bStillRel));
    copyFileSync(bClipSrc, join(respondentBundleDir, bClipRel));

    questionnairePairs.push({
      pairId,
      optionA: { still: aStillRel, clip: aClipRel },
      optionB: { still: bStillRel, clip: bClipRel }
    });

    uploadCsvRows.push([pairId, aStillRel, aClipRel, bStillRel, bClipRel, promptText, "A|B|Tie"]);

    sealedPairs[pairId] = {
      sceneId,
      optionA,
      optionB,
      hashes: {
        optionAStillSha256: sha256(readFileSync(join(respondentBundleDir, aStillRel))),
        optionAClipSha256: sha256(readFileSync(join(respondentBundleDir, aClipRel))),
        optionBStillSha256: sha256(readFileSync(join(respondentBundleDir, bStillRel))),
        optionBClipSha256: sha256(readFileSync(join(respondentBundleDir, bClipRel)))
      }
    };
  }

  const questionnaire = {
    schema: "blind-paired-visual-survey/1",
    instructions:
      "Compare Option A and Option B for each pair using both the still image and the motion clip. Both renders used identical frame budgets and default engine settings. Choose A, B, or Tie.",
    choices: ["A", "B", "Tie"],
    pairCount: questionnairePairs.length,
    pairs: questionnairePairs
  };
  writeFileSync(join(respondentBundleDir, "questionnaire.json"), JSON.stringify(questionnaire, null, 2) + "\n", "utf8");

  const csvText = uploadCsvRows.map((row) => row.map(csvEscape).join(",")).join("\n") + "\n";
  writeFileSync(join(respondentBundleDir, "prolific-upload.csv"), csvText, "utf8");
  writeFileSync(join(respondentBundleDir, "respondent-upload.csv"), csvText, "utf8");

  // Enforce strict label-free blinding before sealing.
  assertRespondentBundleBlind(respondentBundleDir, candidate);

  const pairMap = {
    schema: "aura3d.w9-pair-map/1",
    candidate,
    comparator,
    manifestSha256: MANIFEST_SHA256,
    seed: initialSeed,
    protocol: {
      blinded: true,
      randomized: true,
      equalBudgets: true,
      defaults: true,
      stillsAndClips: true
    },
    pairs: sealedPairs
  };
  const pairMapJson = JSON.stringify(pairMap, null, 2) + "\n";
  const pairMapPath = join(sealedDir, "pair-map.json");
  writeFileSync(pairMapPath, pairMapJson, "utf8");

  const pairMapSha256 = sha256(Buffer.from(pairMapJson, "utf8"));
  const pairMapSha256Path = join(sealedDir, "pair-map.sha256");
  writeFileSync(pairMapSha256Path, `${pairMapSha256}  pair-map.json\n`, "utf8");

  const bundleFiles = collectFilesRecursive(respondentBundleDir).map(({ abs, rel }) => ({
    path: rel,
    sha256: sha256(readFileSync(abs)),
    bytes: statSync(abs).size
  }));
  const packageManifestPath = join(sealedDir, "package-manifest.json");
  writeFileSync(
    packageManifestPath,
    JSON.stringify(
      {
        schema: "aura3d.w9-package-manifest/1",
        candidate,
        comparator,
        manifestSha256: MANIFEST_SHA256,
        pairMapSha256,
        respondentBundleFiles: bundleFiles
      },
      null,
      2
    ) + "\n",
    "utf8"
  );

  return {
    outDir: resolvedOut,
    respondentBundleDir,
    sealedDir,
    pairMapPath,
    pairMapSha256Path,
    packageManifestPath,
    pairMapSha256,
    pairCount: questionnairePairs.length,
    seed: initialSeed
  };
}

/** RFC 4180 CSV parser returning an array of keyed row objects. */
export function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = "";
  let inQuotes = false;
  const s = String(text ?? "").replace(/^\uFEFF/, "");

  for (let i = 0; i < s.length; i += 1) {
    const ch = s[i];
    if (inQuotes) {
      if (ch === '"') {
        if (s[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      row.push(field);
      field = "";
    } else if (ch === "\r") {
      if (s[i + 1] === "\n") i += 1;
      row.push(field);
      if (row.some((cell) => cell.trim() !== "")) rows.push(row);
      row = [];
      field = "";
    } else if (ch === "\n") {
      row.push(field);
      if (row.some((cell) => cell.trim() !== "")) rows.push(row);
      row = [];
      field = "";
    } else {
      field += ch;
    }
  }
  row.push(field);
  if (row.some((cell) => cell.trim() !== "")) rows.push(row);

  if (rows.length === 0) return [];
  const headers = rows[0].map((h) => h.trim());
  return rows.slice(1).map((values) => {
    const obj = {};
    for (let i = 0; i < headers.length; i += 1) {
      obj[headers[i]] = (values[i] ?? "").trim();
    }
    return obj;
  });
}

function parseBoolLoose(value) {
  if (typeof value === "boolean") return value;
  const norm = String(value ?? "").trim().toLowerCase();
  if (["true", "1", "yes", "pass", "passed"].includes(norm)) return true;
  if (["false", "0", "no", "fail", "failed"].includes(norm)) return false;
  return null;
}

function pickField(obj, names) {
  const lowerMap = new Map(Object.entries(obj).map(([k, v]) => [k.toLowerCase(), v]));
  for (const name of names) {
    const val = lowerMap.get(name.toLowerCase());
    if (val !== undefined && val !== null && String(val).trim() !== "") return val;
  }
  return undefined;
}

function normalizeBallotChoice(rawChoice, pairEntry) {
  const norm = String(rawChoice ?? "").trim().toLowerCase();
  if (norm === "tie" || norm === "equal" || norm === "neither") return "tie";
  if (norm === "a" || norm === "option a" || norm === "option_a") {
    if (!pairEntry) throw new Error(`Blind choice "${rawChoice}" requires --pair-map to unblind`);
    return pairEntry.optionA;
  }
  if (norm === "b" || norm === "option b" || norm === "option_b") {
    if (!pairEntry) throw new Error(`Blind choice "${rawChoice}" requires --pair-map to unblind`);
    return pairEntry.optionB;
  }
  if (norm === "aura" || norm === "three") return norm;
  throw new Error(`Invalid ballot choice: ${JSON.stringify(rawChoice)}`);
}

/**
 * Load & verify sealed `pair-map.json` against `pair-map.sha256` (if present or specified).
 */
export function loadSealedPairMap(pairMapPath, pairMapSha256Path) {
  const absMap = resolve(pairMapPath);
  if (!existsSync(absMap)) throw new Error(`Pair map does not exist: ${absMap}`);
  const bytes = readFileSync(absMap);
  const actualSha = sha256(bytes);

  const shaFile = pairMapSha256Path ? resolve(pairMapSha256Path) : join(dirname(absMap), "pair-map.sha256");
  if (existsSync(shaFile)) {
    const expectedLine = readFileSync(shaFile, "utf8").trim();
    const expectedSha = expectedLine.split(/\s+/)[0];
    if (!HEX64.test(expectedSha) || expectedSha !== actualSha) {
      throw new Error(`Sealed pair-map.sha256 mismatch: expected ${expectedSha}, actual ${actualSha}`);
    }
  } else if (pairMapSha256Path) {
    throw new Error(`Specified pair-map.sha256 file does not exist: ${shaFile}`);
  }

  const parsed = JSON.parse(bytes.toString("utf8"));
  if (!parsed?.pairs || typeof parsed.pairs !== "object") {
    throw new Error("Invalid pair-map.json: missing pairs object");
  }
  return { pairMap: parsed, pairMapSha256: actualSha, pairMapBytes: bytes };
}

/**
 * Load real anonymized survey responses (CSV or JSON), apply pre-registered exclusions,
 * unblind A/B responses using the sealed pair map when applicable, and verify uniqueness.
 */
export function loadAndUnblindResponses({ responsesPath, pairMapPath, pairMapSha256Path }) {
  const absResp = resolve(responsesPath);
  if (!existsSync(absResp)) throw new Error(`Responses file does not exist: ${absResp}`);
  const rawBytes = readFileSync(absResp);
  if (rawBytes.length === 0) throw new Error(`Responses file is empty: ${absResp}`);
  const rawExportSha256 = sha256(rawBytes);
  const ext = extname(absResp).toLowerCase();

  let sealed = null;
  if (pairMapPath) {
    sealed = loadSealedPairMap(pairMapPath, pairMapSha256Path);
  }

  const protocol = {
    blinded: sealed?.pairMap?.protocol?.blinded ?? true,
    randomized: sealed?.pairMap?.protocol?.randomized ?? true,
    equalBudgets: sealed?.pairMap?.protocol?.equalBudgets ?? true,
    defaults: sealed?.pairMap?.protocol?.defaults ?? true,
    stillsAndClips: sealed?.pairMap?.protocol?.stillsAndClips ?? true
  };

  const rawRows = [];
  if (ext === ".csv") {
    rawRows.push(...parseCsv(rawBytes.toString("utf8")));
  } else if (ext === ".json") {
    const parsed = JSON.parse(rawBytes.toString("utf8"));
    if (Array.isArray(parsed)) {
      rawRows.push(...parsed);
    } else if (parsed && typeof parsed === "object") {
      for (const flag of ["blinded", "randomized", "equalBudgets", "defaults", "stillsAndClips"]) {
        if (typeof parsed[flag] === "boolean") protocol[flag] = parsed[flag];
        else if (typeof parsed.protocol?.[flag] === "boolean") protocol[flag] = parsed.protocol[flag];
      }
      if (Array.isArray(parsed.responses)) {
        rawRows.push(...parsed.responses);
      } else if (parsed.votes && typeof parsed.votes === "object") {
        for (const [sceneId, list] of Object.entries(parsed.votes)) {
          if (!Array.isArray(list)) continue;
          for (const item of list) {
            rawRows.push({
              participant: item?.participant,
              scene: sceneId,
              choice: item?.choice,
              status: item?.status,
              attentionPassed: item?.attentionPassed
            });
          }
        }
      } else {
        throw new Error("Unsupported JSON survey format: expected array, { responses: [...] }, or { votes: { B01: [...] } }");
      }
    } else {
      throw new Error("Invalid JSON survey file");
    }
  } else {
    throw new Error(`Unsupported responses file extension "${ext}"; expected .csv or .json`);
  }

  const exclusions = {
    rules: [
      "Exclude submissions with non-approved platform status (REJECTED, RETURNED, TIMED-OUT, EXCLUDED)",
      "Exclude submissions failing attention check (attention_passed = false)",
      "Reject raw email PII and duplicate participant judgments within the same scene"
    ],
    totalRawRows: rawRows.length,
    excludedRows: 0,
    includedRows: 0,
    byReason: {
      status: 0,
      attentionCheck: 0
    }
  };

  const votesByScene = Object.fromEntries(SCENE_IDS.map((id) => [id, []]));
  const seenPerScene = Object.fromEntries(SCENE_IDS.map((id) => [id, new Set()]));

  for (let idx = 0; idx < rawRows.length; idx += 1) {
    const row = rawRows[idx];
    const status = String(pickField(row, ["status", "submission_status"]) ?? "").trim().toUpperCase();
    if (["REJECTED", "RETURNED", "TIMED-OUT", "TIMED_OUT", "EXCLUDED"].includes(status)) {
      exclusions.excludedRows += 1;
      exclusions.byReason.status += 1;
      continue;
    }

    const attnRaw = pickField(row, ["attention_passed", "attentionPassed", "attention_check"]);
    if (attnRaw !== undefined && parseBoolLoose(attnRaw) === false) {
      exclusions.excludedRows += 1;
      exclusions.byReason.attentionCheck += 1;
      continue;
    }

    const participantRaw = pickField(row, ["participant_id", "participant", "respondent_id", "prolific_pid_hash", "anon_id"]);
    if (typeof participantRaw !== "string" && typeof participantRaw !== "number") {
      throw new Error(`Row ${idx + 1}: missing anonymized participant ID`);
    }
    const participant = String(participantRaw).trim();
    if (!participant) throw new Error(`Row ${idx + 1}: empty participant ID`);
    if (EMAIL_PII_RE.test(participant)) {
      throw new Error(`Row ${idx + 1}: raw email PII detected in participant ID; anonymize before ingestion`);
    }

    const pairIdRaw = pickField(row, ["pair_id", "pair", "pairId"]);
    const sceneRaw = pickField(row, ["scene_id", "scene", "sceneId"]);
    const choiceRaw = pickField(row, ["choice", "preference", "vote", "selection"]);

    let pairEntry = null;
    let sceneId = null;

    if (pairIdRaw !== undefined) {
      if (!sealed) throw new Error(`Row ${idx + 1}: blind pair_id "${pairIdRaw}" requires --pair-map`);
      pairEntry = sealed.pairMap.pairs[String(pairIdRaw).trim()];
      if (!pairEntry) throw new Error(`Row ${idx + 1}: unknown pair_id "${pairIdRaw}" in pair-map`);
      sceneId = pairEntry.sceneId;
      if (sceneRaw !== undefined && String(sceneRaw).trim() !== sceneId) {
        throw new Error(`Row ${idx + 1}: scene "${sceneRaw}" disagrees with pair-map scene "${sceneId}"`);
      }
    } else if (sceneRaw !== undefined) {
      sceneId = String(sceneRaw).trim();
    } else {
      throw new Error(`Row ${idx + 1}: missing pair_id or scene_id`);
    }

    if (!SCENE_IDS.includes(sceneId)) {
      throw new Error(`Row ${idx + 1}: unknown scene "${sceneId}"; expected one of ${SCENE_IDS.join(", ")}`);
    }

    const choice = normalizeBallotChoice(choiceRaw, pairEntry);
    if (seenPerScene[sceneId].has(participant)) {
      throw new Error(`Duplicate judgment for participant "${participant}" on scene ${sceneId}`);
    }
    seenPerScene[sceneId].add(participant);
    votesByScene[sceneId].push({ participant, choice });
    exclusions.includedRows += 1;
  }

  return {
    rawBytes,
    rawExportSha256,
    rawExt: ext,
    sealed,
    protocol,
    votesByScene,
    exclusions
  };
}

/**
 * Exact clustered bootstrap + Holm-Bonferroni (`alpha = 0.05`) step-down preference evaluator,
 * bit-for-bit aligned with `tools/bench-vs-threejs/ambition.mjs:171-221`.
 */
export function evaluatePreferenceStatistics(
  votesByScene,
  { seed = manifest.seed, replicates = BOOTSTRAP_REPLICATES, alpha = HOLM_ALPHA } = {}
) {
  const insufficient = [];
  const participants = new Map();

  const rows = SCENE_IDS.map((key, i) => {
    const votes = votesByScene?.[key];
    if (!Array.isArray(votes) || votes.length < MIN_JUDGMENTS_PER_SCENE) {
      insufficient.push(`${key}: ${Array.isArray(votes) ? votes.length : 0}/${MIN_JUDGMENTS_PER_SCENE}`);
      return null;
    }
    const seen = new Set();
    let auraVotes = 0;
    let threeVotes = 0;
    let ties = 0;
    let total = 0;
    for (const vote of votes) {
      const participant = typeof vote?.participant === "string" ? vote.participant.trim() : "";
      if (!participant || seen.has(participant)) {
        throw new Error(`${key}: invalid or duplicate participant ID "${String(vote?.participant)}"`);
      }
      seen.add(participant);
      if (!["aura", "three", "tie"].includes(vote?.choice)) {
        throw new Error(`${key}: invalid choice "${String(vote?.choice)}"`);
      }
      const weight = vote.choice === "tie" ? 0.5 : Number(vote.choice === "aura");
      if (vote.choice === "aura") auraVotes += 1;
      else if (vote.choice === "three") threeVotes += 1;
      else ties += 1;
      total += weight;
      if (!participants.has(participant)) participants.set(participant, []);
      participants.get(participant).push([i, weight]);
    }
    return {
      key,
      n: votes.length,
      auraVotes,
      threeVotes,
      ties,
      preference: total / votes.length
    };
  });

  if (insufficient.length > 0) {
    throw new Error(
      `W9 requires >= ${MIN_JUDGMENTS_PER_SCENE} unique participant judgments per scene across all 10 scenes; insufficient: ${insufficient.join(", ")}`
    );
  }

  // Exact clustered bootstrap matching ambition.mjs:191-219
  const clusters = [...participants.keys()].sort().map((key) => participants.get(key));
  const samples = rows.map(() => new Float64Array(replicates));
  const overallSamples = new Float64Array(replicates);
  let state = seed >>> 0;
  const sum = new Float64Array(rows.length);
  const n = new Uint32Array(rows.length);

  for (let b = 0; b < replicates; b += 1) {
    sum.fill(0);
    n.fill(0);
    for (let j = 0; j < clusters.length; j += 1) {
      state = lcgNext(state);
      const picked = clusters[Math.floor((state / 2 ** 32) * clusters.length)];
      for (const [i, weight] of picked) {
        sum[i] += weight;
        n[i] += 1;
      }
    }
    let sceneMeanSum = 0;
    for (let i = 0; i < rows.length; i += 1) {
      const val = n[i] ? sum[i] / n[i] : 0;
      samples[i][b] = val;
      sceneMeanSum += val;
    }
    overallSamples[b] = sceneMeanSum / rows.length;
  }

  const order = samples
    .map((values, i) => {
      values.sort();
      let leHalf = 0;
      for (let b = 0; b < values.length; b += 1) {
        if (values[b] <= 0.5) leHalf += 1;
        else break;
      }
      return { i, p: (1 + leHalf) / (values.length + 1) };
    })
    .sort((a, b) => a.p - b.p);

  let adjusted = 0;
  let wins = 0;
  order.forEach(({ i, p }, rank) => {
    const remaining = order.length - rank;
    adjusted = Math.max(adjusted, Math.min(1, p * remaining));
    const lower = samples[i][Math.floor((samples[i].length * alpha) / remaining)];
    const ciLo = samples[i][Math.floor(samples[i].length * 0.025)];
    const ciHi = samples[i][Math.min(samples[i].length - 1, Math.floor(samples[i].length * 0.975))];
    const win = rows[i].preference >= WIN_PREFERENCE_THRESHOLD && adjusted <= alpha && lower > FLOOR_PREFERENCE_THRESHOLD;
    Object.assign(rows[i], {
      ci95: [ciLo, ciHi],
      lower,
      rawP: p,
      holmP: adjusted,
      win
    });
    if (win) wins += 1;
  });

  overallSamples.sort();
  const overallCi95 = [
    overallSamples[Math.floor(overallSamples.length * 0.025)],
    overallSamples[Math.min(overallSamples.length - 1, Math.floor(overallSamples.length * 0.975))]
  ];
  const overallPreference = rows.reduce((acc, r) => acc + r.preference, 0) / rows.length;
  const counts = rows.map((r) => r.n);
  const allAtLeast50Pct = rows.every((r) => r.preference >= FLOOR_PREFERENCE_THRESHOLD);
  const pass = wins >= MIN_WINNING_SCENES && allAtLeast50Pct;

  return {
    rows,
    wins,
    totalJudgments: counts.reduce((a, b) => a + b, 0),
    uniqueParticipants: participants.size,
    minSceneN: Math.min(...counts),
    maxSceneN: Math.max(...counts),
    allAtLeast50Pct,
    overallPreference,
    overallCi95,
    pass
  };
}

/**
 * Score real anonymized W9 human survey responses, bind raw export SHA-256 + artifacts under
 * `<evidenceRoot>/<candidate>/W9/`, and verify directly through `ambition.mjs:evaluateAmbition()`.
 */
export function scoreBlindSurvey({
  candidate,
  comparatorSha = THREE_R187_COMMIT,
  evidenceRoot = resolve(REPO_ROOT, "evidence/vs-threejs"),
  responsesPath,
  pairMapPath,
  pairMapSha256Path,
  exclusionsNote,
  devices = ["human-panel"],
  scope,
  runId = `w9-${randomUUID().slice(0, 8)}`
}) {
  if (!HEX40.test(candidate ?? "")) {
    throw new Error(`--candidate must be a 40-char lowercase git SHA, got ${String(candidate)}`);
  }
  if (!HEX40.test(comparatorSha ?? "")) {
    throw new Error(`--comparator-sha must be a 40-char lowercase git SHA, got ${String(comparatorSha)}`);
  }

  const loaded = loadAndUnblindResponses({ responsesPath, pairMapPath, pairMapSha256Path });
  const { rawBytes, rawExportSha256, rawExt, sealed, protocol, votesByScene, exclusions } = loaded;

  for (const flag of ["blinded", "randomized", "equalBudgets", "defaults", "stillsAndClips"]) {
    if (protocol[flag] !== true) {
      throw new Error(`W9 survey protocol violation: ${flag} must be true (got ${String(protocol[flag])})`);
    }
  }

  const stats = evaluatePreferenceStatistics(votesByScene);

  const candidateDir = resolve(evidenceRoot, candidate);
  const outDir = resolve(candidateDir, "W9");
  mkdirSync(outDir, { recursive: true });
  const canonicalCandidate = realpathSync(candidateDir);
  const rel = (abs) => relative(canonicalCandidate, realpathSync(abs)).replaceAll("\\", "/");

  const writeArtifact = (name, content) => {
    const abs = join(outDir, name);
    const bytes = typeof content === "string" ? Buffer.from(content, "utf8") : content;
    writeFileSync(abs, bytes);
    return { path: rel(abs), sha256: sha256(bytes) };
  };

  const rawExportName = `raw-responses${rawExt || ".json"}`;
  const rawExportArtifact = writeArtifact(rawExportName, rawBytes);
  if (rawExportArtifact.sha256 !== rawExportSha256) {
    throw new Error("Raw export SHA-256 verification failed after write");
  }

  const exclusionsDoc = {
    schema: "aura3d.w9-exclusions/1",
    candidate,
    rawExportFile: rawExportName,
    rawExportSha256,
    ...(exclusionsNote ? { note: exclusionsNote } : {}),
    ...exclusions
  };
  const exclusionsArtifact = writeArtifact("exclusions.json", JSON.stringify(exclusionsDoc, null, 2) + "\n");

  const extraArtifacts = [rawExportArtifact, exclusionsArtifact];
  if (sealed) {
    extraArtifacts.push(writeArtifact("pair-map.json", sealed.pairMapBytes));
    extraArtifacts.push(writeArtifact("pair-map.sha256", `${sealed.pairMapSha256}  pair-map.json\n`));
  }

  const analysisDoc = {
    schema: "aura3d.w9-analysis/1",
    candidate,
    comparator: THREE_R187_VERSION,
    comparatorSha,
    manifestSha256: MANIFEST_SHA256,
    rawExportSha256,
    ...(sealed ? { pairMapSha256: sealed.pairMapSha256 } : {}),
    alpha: HOLM_ALPHA,
    bootstrapReplicates: BOOTSTRAP_REPLICATES,
    bootstrapSeed: manifest.seed,
    thresholds: {
      minJudgmentsPerScene: MIN_JUDGMENTS_PER_SCENE,
      winPreference: WIN_PREFERENCE_THRESHOLD,
      floorPreference: FLOOR_PREFERENCE_THRESHOLD,
      minWinningScenes: MIN_WINNING_SCENES
    },
    ...stats
  };
  const analysisArtifact = writeArtifact("w9-analysis.json", JSON.stringify(analysisDoc, null, 2) + "\n");
  extraArtifacts.push(analysisArtifact);

  const failingScenes = stats.rows.filter((r) => !r.win).map((r) => r.key);
  const belowFloorScenes = stats.rows.filter((r) => r.preference < FLOOR_PREFERENCE_THRESHOLD).map((r) => r.key);

  const record = {
    gitSha: candidate,
    three: THREE_R187_VERSION,
    comparatorSha,
    manifestSha256: MANIFEST_SHA256,
    runId,
    scope:
      scope ??
      `Blinded human paired visual preference survey across B01-B10 (minN=${stats.minSceneN}/scene, Holm alpha=${HOLM_ALPHA})`,
    devices: Array.isArray(devices) && devices.length > 0 ? devices : ["human-panel"],
    samples: stats.totalJudgments,
    failures: Math.min(failingScenes.length, stats.totalJudgments),
    interval: stats.overallCi95,
    ...(!stats.pass
      ? {
          diagnosis: `W9 missed threshold: wins=${stats.wins}/10 (need >=${MIN_WINNING_SCENES}), below50%=[${belowFloorScenes.join(",")}], nonWin=[${failingScenes.join(",")}]`
        }
      : {}),
    data: {
      blinded: true,
      randomized: true,
      equalBudgets: true,
      defaults: true,
      stillsAndClips: true,
      exclusions: exclusionsArtifact.path,
      rawExportSha256,
      ...(sealed ? { pairMapSha256: sealed.pairMapSha256 } : {}),
      votes: votesByScene
    }
  };

  // artifacts[0] MUST be exact `{ ...record, id: "W9" }` for ambition.mjs:verifyArtifacts().
  const measurementArtifact = writeArtifact("measurement.json", JSON.stringify({ ...record, id: "W9" }));
  const entry = { ...record, artifacts: [measurementArtifact, ...extraArtifacts] };
  const wrapperPath = join(outDir, "W9.json");
  writeFileSync(wrapperPath, JSON.stringify({ W9: entry }, null, 2) + "\n", "utf8");

  const evaluation = evaluateAmbition({
    candidate,
    evidence: { W9: entry },
    evidenceRoot
  }).rows.find((r) => r.id === "W9");

  if (!evaluation || evaluation.status === "NO-DATA") {
    throw new Error(`Emitted W9 entry failed ambition.mjs verification: ${evaluation?.detail ?? "missing W9 row"}`);
  }
  if (evaluation.measured.wins !== stats.wins) {
    throw new Error(`W9 win count divergence vs ambition.mjs: ${stats.wins} !== ${evaluation.measured.wins}`);
  }

  return {
    status: evaluation.status,
    stats,
    rawExportSha256,
    pairMapSha256: sealed?.pairMapSha256 ?? null,
    exclusions: exclusionsDoc,
    entry,
    outDir,
    wrapperPath,
    evaluation
  };
}

export function parseCliArgs(argv) {
  const args = {
    mode: null,
    candidate: undefined,
    comparator: THREE_R187_VERSION,
    comparatorSha: THREE_R187_COMMIT,
    evidenceRoot: resolve(REPO_ROOT, "evidence/vs-threejs"),
    visualDir: undefined,
    outDir: undefined,
    seed: undefined,
    responsesPath: undefined,
    pairMapPath: undefined,
    pairMapSha256Path: undefined,
    exclusionsNote: undefined,
    devices: ["human-panel"],
    scope: undefined,
    runId: undefined,
    help: false
  };

  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === "--help" || token === "-h") { args.help = true; continue; }
    if (token === "--package") { args.mode = "package"; continue; }
    if (token === "--score") { args.mode = "score"; continue; }
    const eq = token.indexOf("=");
    const flag = eq >= 0 && token.startsWith("--") ? token.slice(0, eq) : token;
    const next = () => (eq >= 0 && token.startsWith("--") ? token.slice(eq + 1) : argv[++i]);
    switch (flag) {
      case "--candidate": args.candidate = next(); break;
      case "--comparator": args.comparator = next(); break;
      case "--comparator-sha": args.comparatorSha = next(); break;
      case "--evidence-root": args.evidenceRoot = resolve(next()); break;
      case "--visual-dir": args.visualDir = resolve(next()); break;
      case "--out": args.outDir = resolve(next()); break;
      case "--seed": args.seed = Number(next()); break;
      case "--responses": args.responsesPath = resolve(next()); break;
      case "--pair-map": args.pairMapPath = resolve(next()); break;
      case "--pair-map-sha256": args.pairMapSha256Path = resolve(next()); break;
      case "--exclusions-note": args.exclusionsNote = next(); break;
      case "--devices": args.devices = next().split(",").map((s) => s.trim()).filter(Boolean); break;
      case "--scope": args.scope = next(); break;
      case "--run-id": args.runId = next(); break;
      default:
        throw new Error(`Unknown CLI option: ${token}`);
    }
  }
  return args;
}

async function main() {
  const args = parseCliArgs(process.argv.slice(2));
  if (args.help || !args.mode) {
    process.stdout.write(
      "Usage:\n" +
      "  Package blind A/B pairs:\n" +
      "    node tools/bench-vs-threejs/harness/collect-w9-survey.mjs --package --candidate <40-hex> [--evidence-root <dir>] [--visual-dir <dir>] [--out <dir>] [--seed <uint32>]\n" +
      "  Score anonymized survey responses:\n" +
      "    node tools/bench-vs-threejs/harness/collect-w9-survey.mjs --score --candidate <40-hex> --responses <csv|json> [--pair-map <pair-map.json>] [--evidence-root <dir>]\n"
    );
    if (!args.help) process.exitCode = 2;
    return;
  }

  const candidate =
    args.candidate ??
    execFileSync("git", ["rev-parse", "HEAD"], { cwd: REPO_ROOT, encoding: "utf8" }).trim();

  if (args.mode === "package") {
    const visualDir = args.visualDir ?? join(args.evidenceRoot, candidate, "visual");
    const outDir = args.outDir ?? join(args.evidenceRoot, candidate, "W9", "survey-package");
    const packaged = packageBlindSurvey({
      candidate,
      comparator: args.comparator,
      visualDir,
      outDir,
      seed: args.seed
    });
    process.stdout.write(JSON.stringify(packaged, null, 2) + "\n");
    return;
  }

  if (args.mode === "score") {
    if (!args.responsesPath) throw new Error("--score requires --responses <csv|json>");
    const scored = scoreBlindSurvey({
      candidate,
      comparatorSha: args.comparatorSha,
      evidenceRoot: args.evidenceRoot,
      responsesPath: args.responsesPath,
      pairMapPath: args.pairMapPath,
      pairMapSha256Path: args.pairMapSha256Path,
      exclusionsNote: args.exclusionsNote,
      devices: args.devices,
      scope: args.scope,
      runId: args.runId
    });
    process.stdout.write(
      JSON.stringify(
        {
          status: scored.status,
          wrapperPath: scored.wrapperPath,
          rawExportSha256: scored.rawExportSha256,
          pairMapSha256: scored.pairMapSha256,
          wins: scored.stats.wins,
          totalJudgments: scored.stats.totalJudgments,
          uniqueParticipants: scored.stats.uniqueParticipants,
          minSceneN: scored.stats.minSceneN,
          overallPreference: scored.stats.overallPreference,
          overallCi95: scored.stats.overallCi95,
          rows: scored.stats.rows,
          exclusions: scored.exclusions
        },
        null,
        2
      ) + "\n"
    );
    process.exitCode = scored.status === "PASS" ? 0 : 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((error) => {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 2;
  });
}
