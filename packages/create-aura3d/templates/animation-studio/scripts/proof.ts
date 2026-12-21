#!/usr/bin/env tsx
/**
 * proof.ts — "prove the hardest beat" (ExplainerMotion Part II, LR-WP-4).
 *
 *   animation-scene proof [--beat <shotId>] [--aspect 16:9|9:16|both] [--control]
 *                         [--backend auto|webgpu|webgl2] [--allow-swiftshader] [--fps n] [--dry-run] [--json]
 *
 * Renders the proof shot's window `[start − 1, end + 1]` at FINAL quality for every requested
 * aspect through `render-live.ts --range` (no second renderer), muxes audio onto each take (the
 * current broadcast mix `dist/episodes/broadcast/master.wav` when it exists, else the procedural
 * bed + Foley synthesized from the document), optionally renders the matched `--control` take, and
 * writes `dist/episodes/proof/proof.json` carrying `docRenderFingerprint`.
 *
 * `scene render` (full, final quality) refuses to run until a proof matches the current
 * fingerprint (`checkProofGate`); `--skip-proof` overrides and is recorded in the plate manifest
 * as `proofSkipped: true` (`markPlateManifestsProofSkipped`), which QC reports as an advisory.
 */
import { execFile, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { promisify } from "node:util";
import type { EpisodeDocument, ShotSpec } from "../src/episode-document.js";
import { hashSeed } from "../src/audio/prng.js";
import { isScoreBedId, synthScoreBed } from "../src/audio/score-beds.js";
import { proofWindow, selectProofBeat, type ProofBeatSelection } from "../src/proof-beat.js";
import { TEMPLATE_DIR, argFlag, argOpt, loadWorkingDoc, workingDocPath } from "./lib/doc-store.js";

export { proofWindow, scoreProofBeats, selectProofBeat, markProofBeat } from "../src/proof-beat.js";

const execFileAsync = promisify(execFile);

export const PROOF_SCHEMA = "aura3d.proof/1.0" as const;
export const PROOF_DIR = resolve(TEMPLATE_DIR, "dist", "episodes", "proof");
export const PROOF_FILE = "proof.json";
/** Current broadcast mix written by `scene mix` (mix-broadcast.ts). */
export const BROADCAST_MASTER_WAV = resolve(TEMPLATE_DIR, "dist", "episodes", "broadcast", "master.wav");
const SAMPLE_RATE = 48_000;

type Aspect = "16:9" | "9:16";

// ---------------------------------------------------------------------------
// Fingerprint
// ---------------------------------------------------------------------------
/** JSON with object keys sorted recursively and `undefined` members dropped (stable across key order). */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value ?? null);
  if (Array.isArray(value)) return `[${value.map((v) => (v === undefined ? "null" : canonicalJson(v))).join(",")}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(",")}}`;
}

/** The document fields a render depends on (LR-WP-4): shots, blocking, explainer3d, set, editorial, audio master settings. */
export function docRenderFingerprintInput(doc: EpisodeDocument): Record<string, unknown> {
  const am = doc.audioMaster;
  return {
    // The proof mark itself is bookkeeping, not picture: moving it must not invalidate a proof.
    shots: doc.shots.map((s) => {
      const { proofBeat: _mark, ...rest } = s;
      return rest as Omit<ShotSpec, "proofBeat">;
    }),
    blocking: doc.blocking,
    explainer3d: doc.explainer3d ?? [],
    set: doc.set,
    editorial: doc.editorial ?? null,
    audioMaster: am
      ? {
          targetLufs: am.targetLufs,
          truePeakDbtp: am.truePeakDbtp,
          duckAttackMs: am.duckAttackMs,
          duckReleaseMs: am.duckReleaseMs,
          musicBedId: am.musicBedId,
          proceduralBed: am.proceduralBed,
          foley: am.foley
        }
      : null
  };
}

/** Stable `sha256:<hex>` over {@link docRenderFingerprintInput}. */
export function computeDocRenderFingerprint(doc: EpisodeDocument): string {
  return `sha256:${createHash("sha256").update(canonicalJson(docRenderFingerprintInput(doc))).digest("hex")}`;
}
/** PRD §II.3 name. */
export const docRenderFingerprint = computeDocRenderFingerprint;

// ---------------------------------------------------------------------------
// Proof record + render gate
// ---------------------------------------------------------------------------
export interface ProofTake {
  readonly aspect: Aspect;
  /** Muxed proof MP4 (picture + audio), relative to the proof dir. */
  readonly mp4: string;
  /** Silent render-live plate, relative to the proof dir. */
  readonly plateMp4: string;
  readonly plateManifest: string;
  readonly realGpuVerified: boolean;
  readonly control?: { readonly mp4: string; readonly recipeId: string | null; readonly reportedByRenderer: boolean };
}

export interface ProofRecord {
  readonly schema: typeof PROOF_SCHEMA;
  /** Same value as `docRenderFingerprint` (PRD §II.2.2 field name). */
  readonly docFingerprint: string;
  readonly docRenderFingerprint: string;
  readonly shotId: string;
  readonly score: number | null;
  readonly range: readonly [number, number];
  /** First take's aspect / MP4 (PRD §II.2.2 shape); every take is in `takes`. */
  readonly aspect: Aspect;
  readonly mp4: string;
  readonly control?: { readonly mp4: string; readonly recipeId: string | null };
  readonly aspects: readonly Aspect[];
  readonly takes: readonly ProofTake[];
  readonly quality: "final";
  readonly audio: { readonly source: "mix" | "procedural" | "none"; readonly path: string | null };
  readonly realGpuVerified: boolean;
  readonly createdAt: string;
}

export function readProofRecord(proofDir: string = PROOF_DIR): ProofRecord | null {
  const p = join(proofDir, PROOF_FILE);
  if (!existsSync(p)) return null;
  try {
    const rec = JSON.parse(readFileSync(p, "utf8")) as ProofRecord;
    return rec && rec.schema === PROOF_SCHEMA && typeof rec.docRenderFingerprint === "string" ? rec : null;
  } catch {
    return null;
  }
}

export interface ProofGateResult {
  readonly ok: boolean;
  readonly fingerprint: string;
  readonly proof: ProofRecord | null;
  readonly message: string;
}

/** Does a proof exist for the document as it is now? */
export function checkProofGate(doc: EpisodeDocument, proofDir: string = PROOF_DIR): ProofGateResult {
  const fingerprint = computeDocRenderFingerprint(doc);
  const proof = readProofRecord(proofDir);
  if (proof && proof.docRenderFingerprint === fingerprint) {
    return { ok: true, fingerprint, proof, message: `proof ${proof.shotId} [${proof.range[0]}, ${proof.range[1]}] s matches ${fingerprint.slice(0, 19)}` };
  }
  const why = proof
    ? `the proof in ${join(proofDir, PROOF_FILE)} was made for ${proof.docRenderFingerprint.slice(0, 19)}, the document is now ${fingerprint.slice(0, 19)}`
    : `no proof found at ${join(proofDir, PROOF_FILE)}`;
  return {
    ok: false,
    fingerprint,
    proof,
    message: `full render refused: ${why}. Run \`pnpm scene proof\` (renders the hardest beat at final quality) first, or pass --skip-proof to override (recorded as proofSkipped in the plate manifest).`
  };
}

/** A full render is final quality over the whole episode (no `--range`). */
export function isFullFinalRender(opts: { readonly quality?: string; readonly range?: string }): boolean {
  return opts.quality === "final" && !(opts.range && opts.range.trim());
}

/** Set `proofSkipped: true` on every plate manifest a render wrote under `outDir`; returns the patched paths. */
export function markPlateManifestsProofSkipped(outDir: string): string[] {
  const candidates = [
    join(outDir, "plate-manifest.json"),
    join(outDir, "plate-manifest-16x9.json"),
    join(outDir, "plate-manifest-9x16.json"),
    join(outDir, "16x9", "plate-manifest.json"),
    join(outDir, "9x16", "plate-manifest.json")
  ];
  const patched: string[] = [];
  for (const p of candidates) {
    if (!existsSync(p)) continue;
    try {
      const m = JSON.parse(readFileSync(p, "utf8")) as Record<string, unknown>;
      writeFileSync(p, `${JSON.stringify({ ...m, proofSkipped: true }, null, 2)}\n`, "utf8");
      patched.push(p);
    } catch {
      // A malformed manifest is left alone; QC reports it on its own.
    }
  }
  return patched;
}

// ---------------------------------------------------------------------------
// Plan
// ---------------------------------------------------------------------------
export interface ProofPlan {
  readonly shotId: string;
  readonly score: number | null;
  readonly range: readonly [number, number];
  readonly aspects: readonly Aspect[];
  readonly control: boolean;
  readonly fingerprint: string;
  readonly takeDir: string;
  readonly controlDir: string;
  /** Arguments for `render-live.ts` (the control render appends `--control` and its own `--out`). */
  readonly renderArgs: readonly string[];
}

export interface ProofPlanOptions {
  readonly beat?: string;
  readonly aspect?: "16:9" | "9:16" | "both";
  readonly control?: boolean;
  readonly proofDir?: string;
  readonly passthrough?: readonly string[];
}

function docAspects(doc: EpisodeDocument): Aspect[] {
  const ratios = doc.editorial?.aspectRatios;
  if (ratios && ratios.length > 0) return [...new Set(ratios)] as Aspect[];
  return doc.youtube?.format === "short" ? ["9:16"] : ["16:9"];
}

/** Pick the shot (`--beat`, else the storyboard's `proofBeat` mark, else `selectProofBeat`) and build the render plan. */
export function planProof(doc: EpisodeDocument, opts: ProofPlanOptions = {}): ProofPlan {
  let shot: ShotSpec | undefined;
  let selection: ProofBeatSelection | null = null;
  if (opts.beat) {
    shot = doc.shots.find((s) => s.shotId === opts.beat);
    if (!shot) throw new Error(`--beat "${opts.beat}" is not a shot id (shots: ${doc.shots.map((s) => s.shotId).join(", ") || "none"})`);
  } else {
    shot = doc.shots.find((s) => s.proofBeat === true);
    if (!shot) {
      selection = selectProofBeat(doc);
      shot = selection ? doc.shots.find((s) => s.shotId === selection!.shotId) : undefined;
    }
  }
  if (!shot) throw new Error("the document has no shots to prove; run `animation-scene storyboard` or `shot add` first");
  const score = selection?.score ?? selectProofBeat(doc)?.scores.find((s) => s.shotId === shot!.shotId)?.score ?? null;
  const range = proofWindow(doc, shot);
  const aspects: Aspect[] = opts.aspect === "both" ? ["16:9", "9:16"] : opts.aspect ? [opts.aspect] : docAspects(doc);
  const proofDir = opts.proofDir ?? PROOF_DIR;
  const takeDir = join(proofDir, "take");
  return {
    shotId: shot.shotId,
    score,
    range,
    aspects,
    control: Boolean(opts.control),
    fingerprint: computeDocRenderFingerprint(doc),
    takeDir,
    controlDir: join(proofDir, "control"),
    renderArgs: [
      "--range",
      `${range[0]}-${range[1]}`,
      "--quality",
      "final",
      "--aspect",
      aspects.length > 1 ? "both" : aspects[0]!,
      "--format",
      "mp4",
      ...(opts.passthrough ?? [])
    ]
  };
}

/** Where render-live puts the plate for `aspect` (subdirectories only for `--aspect both`). */
export function plateDirFor(outDir: string, aspect: Aspect, aspectCount: number): string {
  return aspectCount > 1 ? join(outDir, aspect === "9:16" ? "9x16" : "16x9") : outDir;
}

// ---------------------------------------------------------------------------
// Audio
// ---------------------------------------------------------------------------
/** Slice interleaved stereo PCM to `[startSec, endSec)`, zero-padding past the end. */
export function sliceStereo(pcm: Float32Array, sampleRate: number, startSec: number, endSec: number): Float32Array {
  const a = Math.max(0, Math.round(startSec * sampleRate));
  const frames = Math.max(0, Math.round((endSec - startSec) * sampleRate));
  const out = new Float32Array(frames * 2);
  const src = pcm.subarray(Math.min(pcm.length, a * 2), Math.min(pcm.length, (a + frames) * 2));
  out.set(src);
  return out;
}

/** Procedural bed + Foley for the proof window (no narration), or null when the document has neither. */
export async function synthProceduralProofAudio(doc: EpisodeDocument, range: readonly [number, number]): Promise<Float32Array | null> {
  const { buildFoleySfxClips, mixBroadcastBuffers } = await import("./mix-broadcast.js");
  const bedId = doc.audioMaster?.proceduralBed;
  const bedStereo = bedId && isScoreBedId(bedId) ? synthScoreBed(bedId, doc.duration, { seed: hashSeed(`${doc.id}:${bedId}`), sampleRate: SAMPLE_RATE }) : null;
  const sfxClips = buildFoleySfxClips(doc, doc.duration, SAMPLE_RATE);
  if (!bedStereo && sfxClips.length === 0) return null;
  const foley = doc.audioMaster?.foley;
  const mixed = mixBroadcastBuffers({
    durationSec: doc.duration,
    sampleRate: SAMPLE_RATE,
    speechClips: [],
    bedStereo,
    sfxClips,
    ...(Number.isFinite(foley?.busGainDb) ? { sfxBusGain: Math.pow(10, (foley!.busGainDb as number) / 20) } : {})
  });
  return sliceStereo(mixed.pcmStereo, SAMPLE_RATE, range[0], range[1]);
}

// ---------------------------------------------------------------------------
// Runner
// ---------------------------------------------------------------------------
const REPO = resolve(TEMPLATE_DIR, "..", "..", "..", "..");
const IS_MONOREPO =
  existsSync(resolve(REPO, "tsconfig.base.json")) &&
  existsSync(resolve(REPO, "packages", "create-aura3d", "templates", "animation-studio", "scripts", "render-live.ts"));

/** Spawn `scripts/render-live.ts` the same way `animation-scene render` does. */
function spawnRenderLive(args: readonly string[], env: Record<string, string>): number {
  const merged: NodeJS.ProcessEnv = { ...process.env, ...env };
  const r = IS_MONOREPO
    ? spawnSync("pnpm", ["exec", "tsx", "--tsconfig", "tsconfig.base.json", "packages/create-aura3d/templates/animation-studio/scripts/render-live.ts", ...args], {
        cwd: REPO,
        stdio: "inherit",
        env: merged
      })
    : spawnSync("npx", ["tsx", resolve(TEMPLATE_DIR, "scripts", "render-live.ts"), ...args], { cwd: TEMPLATE_DIR, stdio: "inherit", env: merged });
  return r.status ?? 1;
}

async function muxProof(ffmpeg: string, video: string, audio: { readonly wav: string; readonly fromSec?: number; readonly durSec?: number } | null, out: string): Promise<void> {
  const args = ["-y", "-v", "error", "-i", video];
  if (audio) {
    if (audio.fromSec !== undefined) args.push("-ss", String(audio.fromSec), "-t", String(audio.durSec));
    args.push("-i", audio.wav, "-map", "0:v:0", "-map", "1:a:0", "-c:v", "copy", "-c:a", "aac", "-b:a", "192k", "-ar", String(SAMPLE_RATE), "-ac", "2", "-shortest");
  } else {
    args.push("-c", "copy");
  }
  args.push("-movflags", "+faststart", out);
  await execFileAsync(ffmpeg, args);
}

function readManifest(path: string): Record<string, unknown> | null {
  try {
    return existsSync(path) ? (JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

const USAGE =
  "usage: proof [--beat <shotId>] [--aspect 16:9|9:16|both] [--control] [--backend auto|webgpu|webgl2] [--allow-swiftshader] [--fps n] [--dry-run] [--json]";

/** `animation-scene proof …` — returns a process exit code. */
export async function runProofVerb(argv: readonly string[]): Promise<number> {
  const json = argFlag(argv, "json");
  const say = (payload: unknown, text: string): void => console.log(json ? JSON.stringify(payload, null, 2) : text);
  if (argv.includes("--help") || argv.includes("-h")) {
    say({ ok: true, usage: USAGE }, USAGE);
    return 0;
  }
  const fail = (message: string): number => {
    if (json) console.log(JSON.stringify({ ok: false, error: message }));
    else console.error(`proof: ${message}`);
    return 1;
  };
  const aspectRaw = argOpt(argv, "aspect");
  if (aspectRaw !== undefined && aspectRaw !== "16:9" && aspectRaw !== "9:16" && aspectRaw !== "both") {
    return fail(`invalid --aspect "${aspectRaw}" (expected 16:9|9:16|both)`);
  }
  const passthrough: string[] = [];
  for (const flag of ["backend", "fps"]) {
    const v = argOpt(argv, flag);
    if (v !== undefined) passthrough.push(`--${flag}`, v);
  }
  if (argFlag(argv, "allow-swiftshader")) passthrough.push("--allow-swiftshader");

  let doc: EpisodeDocument;
  let plan: ProofPlan;
  try {
    doc = loadWorkingDoc();
    plan = planProof(doc, { beat: argOpt(argv, "beat"), aspect: aspectRaw as ProofPlanOptions["aspect"], control: argFlag(argv, "control"), passthrough });
  } catch (err) {
    return fail(err instanceof Error ? err.message : String(err));
  }
  if (argFlag(argv, "dry-run")) {
    say({ ok: true, dryRun: true, plan }, `proof (dry run): shot ${plan.shotId} [${plan.range[0]}, ${plan.range[1]}] s · ${plan.aspects.join(" + ")}${plan.control ? " + control" : ""} · ${plan.fingerprint.slice(0, 19)}`);
    return 0;
  }

  const docPath = workingDocPath();
  const proofDir = dirname(plan.takeDir);
  mkdirSync(proofDir, { recursive: true });
  const renderEnv = (outDir: string): Record<string, string> => ({
    AURA_DOCUMENT: docPath,
    AURA_OUTPUT_DIR: outDir,
    AURA_QUALITY: "final",
    AURA_PREVIEW_RANGE: `${plan.range[0]}-${plan.range[1]}`,
    AURA_ASPECT: plan.aspects.length > 1 ? "both" : plan.aspects[0]!
  });

  const takeCode = spawnRenderLive([...plan.renderArgs, "--out", plan.takeDir], renderEnv(plan.takeDir));
  if (takeCode !== 0) return fail(`render-live exited ${takeCode} rendering the proof take`);
  if (plan.control) {
    const controlCode = spawnRenderLive([...plan.renderArgs, "--control", "--out", plan.controlDir], renderEnv(plan.controlDir));
    if (controlCode !== 0) return fail(`render-live exited ${controlCode} rendering the control take`);
  }

  // Audio: the current broadcast mix if there is one, else the procedural bed + Foley.
  let audio: { readonly wav: string; readonly fromSec?: number; readonly durSec?: number } | null = null;
  let audioSource: ProofRecord["audio"]["source"] = "none";
  if (existsSync(BROADCAST_MASTER_WAV)) {
    audio = { wav: BROADCAST_MASTER_WAV, fromSec: plan.range[0], durSec: Number((plan.range[1] - plan.range[0]).toFixed(3)) };
    audioSource = "mix";
  } else {
    const pcm = await synthProceduralProofAudio(doc, plan.range);
    if (pcm) {
      const { encodeWavFloat32Stereo } = await import("./mix-broadcast.js");
      const wav = join(proofDir, "proof-audio.wav");
      writeFileSync(wav, encodeWavFloat32Stereo(pcm, SAMPLE_RATE));
      audio = { wav };
      audioSource = "procedural";
    }
  }

  const { resolveFfBinary } = await import("./audio-prism.js");
  const ffmpeg = resolveFfBinary("ffmpeg");
  const rel = (p: string): string => relative(proofDir, p).replace(/\\/g, "/");
  const takes: ProofTake[] = [];
  for (const aspect of plan.aspects) {
    const tag = aspect === "9:16" ? "9x16" : "16x9";
    const plateDir = plateDirFor(plan.takeDir, aspect, plan.aspects.length);
    const manifestPath = join(plateDir, "plate-manifest.json");
    const manifest = readManifest(manifestPath);
    const plateMp4 = join(plateDir, typeof manifest?.videoMp4 === "string" ? manifest.videoMp4 : "episode-3d.mp4");
    if (!existsSync(plateMp4)) return fail(`render-live wrote no MP4 for ${aspect} (expected ${plateMp4})`);
    const mp4 = join(proofDir, `proof-${tag}.mp4`);
    await muxProof(ffmpeg, plateMp4, audio, mp4);
    let control: ProofTake["control"];
    if (plan.control) {
      const cDir = plateDirFor(plan.controlDir, aspect, plan.aspects.length);
      const cManifest = readManifest(join(cDir, "plate-manifest.json"));
      const cPlate = join(cDir, typeof cManifest?.videoMp4 === "string" ? cManifest.videoMp4 : "episode-3d.mp4");
      if (!existsSync(cPlate)) return fail(`render-live wrote no control MP4 for ${aspect} (expected ${cPlate})`);
      const cMp4 = join(proofDir, `proof-control-${tag}.mp4`);
      await muxProof(ffmpeg, cPlate, audio, cMp4);
      control = { mp4: rel(cMp4), recipeId: doc.lookRecipeId ?? null, reportedByRenderer: Boolean(cManifest && "control" in cManifest && cManifest.control) };
    }
    takes.push({
      aspect,
      mp4: rel(mp4),
      plateMp4: rel(plateMp4),
      plateManifest: rel(manifestPath),
      realGpuVerified: manifest?.realGpuVerified === true,
      ...(control ? { control } : {})
    });
  }

  const record: ProofRecord = {
    schema: PROOF_SCHEMA,
    docFingerprint: plan.fingerprint,
    docRenderFingerprint: plan.fingerprint,
    shotId: plan.shotId,
    score: plan.score,
    range: plan.range,
    aspect: takes[0]!.aspect,
    mp4: takes[0]!.mp4,
    ...(takes[0]!.control ? { control: { mp4: takes[0]!.control.mp4, recipeId: takes[0]!.control.recipeId } } : {}),
    aspects: plan.aspects,
    takes,
    quality: "final",
    audio: { source: audioSource, path: audio ? rel(audio.wav) : null },
    realGpuVerified: takes.every((t) => t.realGpuVerified),
    createdAt: new Date().toISOString()
  };
  writeFileSync(join(proofDir, PROOF_FILE), `${JSON.stringify(record, null, 2)}\n`, "utf8");
  const warnings: string[] = [];
  if (!record.realGpuVerified) warnings.push("proof was not rendered on a verified real GPU");
  if (audioSource === "none") warnings.push("no mix, procedural bed or Foley: the proof is silent");
  if (takes.some((t) => t.control && !t.control.reportedByRenderer)) warnings.push("render-live did not report a control take in its plate manifest; check that it supports --control");
  say(
    { ok: true, proof: record, path: join(proofDir, PROOF_FILE), warnings },
    `proof: ${plan.shotId} [${plan.range[0]}, ${plan.range[1]}] s · ${takes.map((t) => t.mp4).join(", ")} · audio ${audioSource}\n` +
      `  fingerprint ${plan.fingerprint}\n${warnings.map((w) => `  warn: ${w}`).join("\n")}`.trimEnd()
  );
  return 0;
}

function isDirectMain(metaUrl: string): boolean {
  if (!process.argv[1]) return false;
  try {
    return pathToFileURL(realpathSync(fileURLToPath(metaUrl))).href === pathToFileURL(realpathSync(process.argv[1])).href;
  } catch {
    return metaUrl === pathToFileURL(resolve(process.argv[1])).href;
  }
}

if (isDirectMain(import.meta.url)) {
  runProofVerb(process.argv.slice(2)).then((code) => process.exit(code));
}
