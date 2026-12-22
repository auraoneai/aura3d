#!/usr/bin/env tsx
/**
 * foley.ts — procedural Foley + score-bed sub-CLI for the working EpisodeDocument.
 *
 * Usage (dispatched by `animation-scene foley …` / `animation-scene bed …`, or run directly):
 *   tsx scripts/foley.ts auto [--replace] [--json]
 *   tsx scripts/foley.ts contact [--replace] [--samples <rig-samples.json>] [--json]
 *   tsx scripts/foley.ts add --t <sec> --sfx <FoleySfxId> [--gain 0.4] [--pan -0.3] [--punch] [--json]
 *   tsx scripts/foley.ts list [--json]
 *   tsx scripts/foley.ts clear [--json]
 *   tsx scripts/foley.ts render-bank [--out <dir>] [--json]
 *   tsx scripts/foley.ts bed --procedural <ScoreBedId> [--json]
 *
 * All edits go through `editWorkingDoc` (shape-validated, 50-step undo history).
 */
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { BroadcastAudioSpec, EpisodeDocument, FoleySfxId, SoundEvent } from "../src/episode-document.js";
import { foleyMapFor } from "./lib/foley-map.js";
import { autoPlaceFoley, mergeContactEvents } from "../src/audio/foley-auto.js";
import { contactEventsFromSamples, contactSoundEvents } from "../src/audio/contact-foley.js";
import { declaredContacts } from "../src/rig/build-samples.js";
import { parseRigSamples, RIG_SAMPLES_FILE } from "../src/rig/samples.js";
import { FOLEY_SAMPLE_RATE, FOLEY_SFX_IDS, SFX_DEFAULT_GAIN, isFoleySfxId, synthSfx } from "../src/audio/foley-synth.js";
import { hashSeed } from "../src/audio/prng.js";
import { SCORE_BED_IDS, isScoreBedId } from "../src/audio/score-beds.js";
import { TEMPLATE_DIR, argFlag, argOpt, argPositionals, editWorkingDoc, loadWorkingDoc } from "./lib/doc-store.js";
import { encodeWavFloat32Stereo } from "./mix-broadcast.js";

/** Same default narrator as `audio-prism.ts` (`DEFAULT_ELEVENLABS_VOICE_ID`); `??` there would keep an empty string. */
export const DEFAULT_BED_VOICE_ID = "21m00Tcm4TlvDq8ikWAM";

export const FOLEY_BANK_DIR = resolve(TEMPLATE_DIR, "dist", "episodes", "audio", "foley");

const USAGE =
  "usage: foley auto [--replace] | contact [--replace] [--samples <rig-samples.json>] | add --t <sec> --sfx <id> [--gain g] [--pan p] [--punch] | list | clear | render-bank [--out dir]  (all accept --json)";

export interface FoleyBankEntry {
  readonly sfx: FoleySfxId;
  readonly seed: number;
  readonly pan: number;
  readonly path: string;
  readonly cached: boolean;
}

function eventSeed(ev: SoundEvent): number {
  return Number.isFinite(ev.seed) ? (ev.seed as number) >>> 0 : hashSeed(ev.id);
}

/**
 * Synthesize one WAV per distinct (sfx, seed) in `doc.soundEvents` to
 * `<outDir>/<sfx>-<seed>.wav`. Existing files are reused (pure f(sfx, seed) → cache-safe).
 * Bank files are rendered centre-panned; the mixer applies per-event pan at mix time.
 */
export function renderFoleyBank(doc: EpisodeDocument, outDir: string = FOLEY_BANK_DIR): FoleyBankEntry[] {
  mkdirSync(outDir, { recursive: true });
  const seen = new Set<string>();
  const entries: FoleyBankEntry[] = [];
  for (const ev of doc.soundEvents ?? []) {
    if (!isFoleySfxId(ev.sfx)) continue;
    const seed = eventSeed(ev);
    const c = ev.source === "contact" ? ev.contact : undefined;
    const key = c ? `${ev.sfx}-${seed}-${c.material}${c.wet ? "-wet" : ""}-${Math.round(c.intensity * 1000)}` : `${ev.sfx}-${seed}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const path = join(outDir, `${key}.wav`);
    const cached = existsSync(path);
    if (!cached) {
      const contact = c ? { material: c.material, wet: c.wet === true, intensity: c.intensity, effector: c.effector } : undefined;
      writeFileSync(path, encodeWavFloat32Stereo(synthSfx(ev.sfx, { seed, pan: 0, sampleRate: FOLEY_SAMPLE_RATE, ...(contact ? { contact } : {}) }), FOLEY_SAMPLE_RATE));
    }
    entries.push({ sfx: ev.sfx, seed, pan: 0, path, cached });
  }
  return entries;
}

function out(json: boolean, payload: unknown, text: string): void {
  console.log(json ? JSON.stringify(payload, null, 2) : text);
}

function fail(json: boolean, message: string, hint: string): number {
  if (json) console.log(JSON.stringify({ ok: false, error: message, hint }));
  else console.error(`foley: ${message}\n  fix: ${hint}`);
  return 1;
}

function pad(s: string, n: number): string {
  return s.length >= n ? s.slice(0, n) : s + " ".repeat(n - s.length);
}

function formatTable(events: readonly SoundEvent[]): string {
  if (events.length === 0) return "(no sound events)";
  const rows = [`${pad("t(s)", 9)}${pad("sfx", 15)}${pad("gain", 7)}${pad("pan", 7)}${pad("punch", 7)}${pad("source", 11)}id`];
  for (const e of events) {
    rows.push(
      `${pad(e.t.toFixed(3), 9)}${pad(e.sfx, 15)}${pad((e.gain ?? SFX_DEFAULT_GAIN[e.sfx]).toFixed(2), 7)}` +
        `${pad((e.pan ?? 0).toFixed(2), 7)}${pad(e.punch ? "yes" : "", 7)}${pad(e.source, 11)}${e.id}`
    );
  }
  return rows.join("\n");
}

function sortEvents(events: readonly SoundEvent[]): SoundEvent[] {
  return [...events].sort((a, b) => a.t - b.t || a.id.localeCompare(b.id));
}

/** Default `rig-samples.json`: the full scene render, then its 16:9 / 9:16 subdirs, then the proof take. */
export function resolveRigSamplesPath(explicit?: string): string | null {
  if (explicit) return existsSync(resolve(explicit)) ? resolve(explicit) : null;
  const scene = resolve(TEMPLATE_DIR, "dist", "episodes", "scene");
  const proof = resolve(TEMPLATE_DIR, "dist", "episodes", "proof", "take");
  const candidates = [scene, join(scene, "16x9"), join(scene, "9x16"), proof, join(proof, "16x9"), join(proof, "9x16")].map((d) => join(d, RIG_SAMPLES_FILE));
  return candidates.find((p) => existsSync(p)) ?? null;
}

/** `foley <auto|contact|add|list|clear|render-bank>` — returns a process exit code. */
export async function runFoleyVerb(argv: readonly string[]): Promise<number> {
  const json = argFlag(argv, "json");
  const [verb] = argPositionals(argv);
  // `--help` must print usage, never run the verb (render-bank / auto write files).
  if (argv.includes("--help") || argv.includes("-h")) {
    out(json, { ok: true, usage: USAGE }, USAGE);
    return 0;
  }
  try {
    switch (verb) {
      case "auto": {
        const replace = argFlag(argv, "replace");
        let added: SoundEvent[] = [];
        let removed = 0;
        const next = editWorkingDoc((doc) => {
          const existing = doc.soundEvents ?? [];
          const autoExisting = existing.filter((e) => e.source === "auto");
          if (autoExisting.length > 0 && !replace) {
            throw new Error(`${autoExisting.length} auto events already placed; rerun with --replace to regenerate`);
          }
          removed = autoExisting.length;
          const kept = existing.filter((e) => e.source !== "auto");
          added = autoPlaceFoley({ ...doc, soundEvents: kept }, foleyMapFor(doc.stylePackId));
          // Contact events yield to auto triggers: re-merge them around the new placement.
          const fixed = kept.filter((e) => e.source !== "contact");
          const contact = mergeContactEvents([...fixed, ...added], kept.filter((e) => e.source === "contact")).accepted;
          return { ...doc, soundEvents: sortEvents([...fixed, ...added, ...contact]) };
        });
        out(
          json,
          { ok: true, added: added.length, removed, total: next.soundEvents?.length ?? 0, events: added },
          `foley auto: +${added.length} auto events (${removed} replaced), ${next.soundEvents?.length ?? 0} total\n${formatTable(added)}`
        );
        return 0;
      }
      case "contact": {
        const replace = argFlag(argv, "replace");
        const samplesPath = resolveRigSamplesPath(argOpt(argv, "samples"));
        if (!samplesPath) {
          return fail(json, `no ${RIG_SAMPLES_FILE} found`, "render first (`animation-scene render` or `proof`) or pass --samples <rig-samples.json>");
        }
        const parsed = parseRigSamples(JSON.parse(readFileSync(samplesPath, "utf8")));
        if (!parsed.file) return fail(json, `invalid ${samplesPath}: ${parsed.errors.join("; ")}`, "re-render to regenerate rig samples");
        let added: SoundEvent[] = [];
        let dropped: SoundEvent[] = [];
        let removed = 0;
        let missing: readonly { id: string; reason: string }[] = [];
        const next = editWorkingDoc((doc) => {
          const existing = doc.soundEvents ?? [];
          const contactExisting = existing.filter((e) => e.source === "contact");
          if (contactExisting.length > 0 && !replace) {
            throw new Error(`${contactExisting.length} contact events already placed; rerun with --replace to regenerate`);
          }
          removed = contactExisting.length;
          const kept = existing.filter((e) => e.source !== "contact");
          // The document's current contacts win over the copy stored in the samples file.
          const declared = declaredContacts(doc);
          const analysis = contactEventsFromSamples(parsed.file!, declared.length > 0 ? declared : parsed.file!.contacts);
          missing = analysis.missing;
          const merged = mergeContactEvents(kept, contactSoundEvents(analysis.events, doc.duration));
          added = merged.accepted;
          dropped = merged.dropped;
          return { ...doc, soundEvents: sortEvents([...kept, ...added]) };
        });
        out(
          json,
          { ok: true, samples: samplesPath, added: added.length, dropped: dropped.length, removed, missing, total: next.soundEvents?.length ?? 0, events: added },
          `foley contact: +${added.length} contact events (${removed} replaced, ${dropped.length} dropped for spacing) from ${samplesPath}` +
            `${missing.length > 0 ? `\n  ${missing.length} contact(s) without samples: ${missing.map((m) => `${m.id} (${m.reason})`).join("; ")}` : ""}\n${formatTable(added)}`
        );
        return 0;
      }
      case "add": {
        const tRaw = argOpt(argv, "t");
        const sfx = argOpt(argv, "sfx");
        const t = Number(tRaw);
        if (tRaw === undefined || !Number.isFinite(t)) return fail(json, "missing or invalid --t", "pass --t <seconds>, e.g. --t 4.2");
        if (!sfx || !isFoleySfxId(sfx)) return fail(json, `invalid --sfx "${sfx ?? ""}"`, `use one of: ${FOLEY_SFX_IDS.join(", ")}`);
        const gainRaw = argOpt(argv, "gain");
        const panRaw = argOpt(argv, "pan");
        const gain = gainRaw === undefined ? undefined : Number(gainRaw);
        const pan = panRaw === undefined ? undefined : Number(panRaw);
        if (gain !== undefined && !(Number.isFinite(gain) && gain >= 0 && gain <= 1)) return fail(json, "invalid --gain", "use a linear gain 0..1");
        if (pan !== undefined && !(Number.isFinite(pan) && pan >= -1 && pan <= 1)) return fail(json, "invalid --pan", "use -1 (left) .. 1 (right)");
        let event: SoundEvent | undefined;
        editWorkingDoc((doc) => {
          const existing = doc.soundEvents ?? [];
          const base = `foley-manual-${sfx}-${Math.round(t * 1000)}`;
          let id = base;
          for (let k = 2; existing.some((e) => e.id === id); k += 1) id = `${base}-${k}`;
          event = {
            id,
            t: Math.round(t * 1000) / 1000,
            sfx,
            ...(gain !== undefined ? { gain } : {}),
            ...(pan !== undefined ? { pan } : {}),
            seed: hashSeed(id),
            ...(argFlag(argv, "punch") ? { punch: true } : {}),
            source: "manual"
          };
          return { ...doc, soundEvents: sortEvents([...existing, event]) };
        });
        out(json, { ok: true, event }, `foley add: ${event!.id} @ ${event!.t.toFixed(3)} s`);
        return 0;
      }
      case "list": {
        const events = sortEvents(loadWorkingDoc().soundEvents ?? []);
        out(json, { ok: true, count: events.length, events }, formatTable(events));
        return 0;
      }
      case "clear": {
        let removed = 0;
        editWorkingDoc((doc) => {
          removed = doc.soundEvents?.length ?? 0;
          const { soundEvents: _drop, ...rest } = doc;
          return rest as EpisodeDocument;
        });
        out(json, { ok: true, removed }, `foley clear: removed ${removed} events (undo restores them)`);
        return 0;
      }
      case "render-bank": {
        const outDir = argOpt(argv, "out") ? resolve(argOpt(argv, "out")!) : FOLEY_BANK_DIR;
        const entries = renderFoleyBank(loadWorkingDoc(), outDir);
        const fresh = entries.filter((e) => !e.cached).length;
        out(
          json,
          { ok: true, outDir, rendered: fresh, cached: entries.length - fresh, entries },
          `foley render-bank: ${entries.length} clips (${fresh} rendered, ${entries.length - fresh} cached) -> ${outDir}`
        );
        return 0;
      }
      default:
        return fail(json, verb ? `unknown verb "${verb}"` : "missing verb", USAGE);
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const hint = /--replace/.test(message)
      ? `foley ${/contact events/.test(message) ? "contact" : "auto"} --replace`
      : "run `animation-scene new` first, or check the arguments";
    return fail(json, message, hint);
  }
}

/**
 * `bed --procedural <ScoreBedId>` — set `audioMaster.proceduralBed`. When `audioMaster` is
 * absent it is created with the same defaults `audio-prism.ts` resolves at synthesis time
 * (`elevenlabs` + the default narrator voice id).
 */
export async function runBedVerb(argv: readonly string[]): Promise<number> {
  const json = argFlag(argv, "json");
  const rest = argv[0] === "bed" ? argv.slice(1) : argv;
  if (rest.includes("--help") || rest.includes("-h")) {
    const usage = `usage: bed --procedural <ScoreBedId> [--json]  (ids: ${SCORE_BED_IDS.join(", ")})`;
    out(json, { ok: true, usage }, usage);
    return 0;
  }
  const id = argOpt(rest, "procedural");
  if (!id || !isScoreBedId(id)) {
    return fail(json, `invalid --procedural "${id ?? ""}"`, `use one of: ${SCORE_BED_IDS.join(", ")}`);
  }
  try {
    let created = false;
    const next = editWorkingDoc((doc) => {
      created = !doc.audioMaster;
      const audioMaster: BroadcastAudioSpec = doc.audioMaster
        ? { ...doc.audioMaster, proceduralBed: id }
        : { voiceProvider: "elevenlabs", voiceId: DEFAULT_BED_VOICE_ID, proceduralBed: id };
      return { ...doc, audioMaster };
    });
    out(
      json,
      { ok: true, proceduralBed: id, audioMasterCreated: created, audioMaster: next.audioMaster },
      `bed: procedural "${id}" set${created ? " (created audioMaster with elevenlabs defaults)" : ""}`
    );
    return 0;
  } catch (err) {
    return fail(json, err instanceof Error ? err.message : String(err), "run `animation-scene new` first");
  }
}

function isDirectMain(metaUrl: string): boolean {
  if (!process.argv[1]) return false;
  try {
    const argUrl = pathToFileURL(realpathSync(process.argv[1])).href;
    if (metaUrl === argUrl) return true;
    return pathToFileURL(realpathSync(fileURLToPath(metaUrl))).href === argUrl;
  } catch {
    return metaUrl === pathToFileURL(resolve(process.argv[1])).href;
  }
}

if (isDirectMain(import.meta.url)) {
  const argv = process.argv.slice(2);
  const run = argv[0] === "bed" ? runBedVerb(argv) : runFoleyVerb(argv);
  run.then((code) => process.exit(code));
}
