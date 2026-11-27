/**
 * ElevenLabs game audio generator (music + sound effects) through Kiro Prism.
 *
 *   npx tsx --tsconfig tsconfig.base.json tools/audio/elevenlabs-game-audio.mts <route-dir> [--dry-run] [--only id,id] [--force]
 *
 * Reads `<route-dir>/audio/elevenlabs.spec.json`:
 *   {
 *     "game": "bank-shot",
 *     "music": [{ "id": "bed", "prompt": "...", "seconds": 90, "loop": true }],
 *     "sfx":   [{ "id": "cue-strike", "prompt": "...", "seconds": 0.8, "influence": 0.6, "class": "one-shot", "loop": false }]
 *   }
 *
 * Per entry it calls Prism's ElevenLabs proxy (`/v1/voice/elevenlabs/v1/music` or `/v1/sound-generation`), masters the
 * result to the repo's §6.9 targets with `@aura3d/audio` loudness math (one-shots −1 dBTP, loops/ambience −20 LUFS,
 * music −16 LUFS), and writes `assets/packs/<game>/<id>.opus.webm` + `<id>.m4a` at the repo root (the two encodings the
 * GameSoundEngine `{format}` probe picks between; `public/packs` links there and the site build ships `/packs/`, so a
 * cue uses `/packs/<game>/<id>.{format}`). Route `public/` folders are git-excluded in this repo, which is why the
 * shared packs tree is used. Every file gets a provenance row in `<route-dir>/audio/elevenlabs.manifest.json` with the
 * prompt, model, Prism key id, character cost, loudness and hashes; raw provider bytes stay in /tmp.
 *
 * Generation is skipped when the manifest already holds the same prompt + parameters (idempotent re-runs); `--force`
 * regenerates. The Prism key is read from PRISM_KEY or ~/prism/.prism_key.txt and is never printed or written.
 */

import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { gainForTarget, measureLoudness } from "../../packages/audio/src/game-sound/loudness";

type MasteringClass = "one-shot" | "loop" | "ambience" | "music";

interface MusicSpec { readonly id: string; readonly prompt: string; readonly seconds: number; readonly loop?: boolean; readonly model?: string }
interface SfxSpec { readonly id: string; readonly prompt: string; readonly seconds?: number; readonly influence?: number; readonly class?: MasteringClass; readonly loop?: boolean; readonly model?: string }
interface Spec { readonly game: string; readonly music?: readonly MusicSpec[]; readonly sfx?: readonly SfxSpec[] }

interface ManifestEntry {
  readonly id: string;
  readonly kind: "music" | "sfx";
  readonly class: MasteringClass;
  readonly paramsHash: string;
  readonly prompt: string;
  readonly endpoint: string;
  readonly model: string;
  readonly provider: "elevenlabs";
  readonly prismVoiceKey: string | null;
  readonly songId: string | null;
  readonly characterCost: string | null;
  readonly generatedAt: string;
  readonly durationSeconds: number;
  readonly sourceLufs: number;
  readonly sourceTruePeakDb: number;
  readonly gainDb: number;
  readonly files: { readonly opus: string; readonly m4a: string; readonly url: string };
  readonly sha256: { readonly source: string; readonly opus: string; readonly m4a: string };
  readonly license: string;
  readonly terms: string;
}

const PRISM = "https://prism.auraone.ai/v1/voice/elevenlabs";
const TERMS = "ElevenLabs output generated on a paid ElevenLabs plan through the Kiro Prism key pool; paid plans permit commercial use (ElevenLabs Terms of Service §1(c)). Prompts name no artist, song, brand or real person.";

const args = process.argv.slice(2);
const routeDir = args[0] && !args[0].startsWith("-") ? resolve(args[0]) : undefined;
const dryRun = args.includes("--dry-run");
const force = args.includes("--force");
const onlyIdx = args.indexOf("--only");
const only = onlyIdx >= 0 ? new Set((args[onlyIdx + 1] ?? "").split(",").filter(Boolean)) : undefined;
if (!routeDir) {
  console.error("usage: elevenlabs-game-audio.mts <route-dir> [--dry-run] [--only id,id] [--force]");
  process.exit(2);
}

const specPath = join(routeDir, "audio", "elevenlabs.spec.json");
if (!existsSync(specPath)) {
  console.error(`missing ${specPath}`);
  process.exit(2);
}
const spec = JSON.parse(readFileSync(specPath, "utf8")) as Spec;
const manifestPath = join(routeDir, "audio", "elevenlabs.manifest.json");
const manifest: { schema: string; game: string; entries: ManifestEntry[] } = existsSync(manifestPath)
  ? JSON.parse(readFileSync(manifestPath, "utf8"))
  : { schema: "aura3d.elevenlabs-audio/1", game: spec.game, entries: [] };

const prismKey = (): string => {
  const env = process.env.PRISM_KEY?.trim();
  if (env) return env;
  const file = join(homedir(), "prism", ".prism_key.txt");
  if (!existsSync(file)) throw new Error("no Prism key: set PRISM_KEY or create ~/prism/.prism_key.txt");
  return readFileSync(file, "utf8").trim();
};

const sha = (buf: Buffer): string => createHash("sha256").update(buf).digest("hex");
const ffmpeg = (...a: string[]): Buffer => execFileSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", ...a], { maxBuffer: 1 << 29 }) as Buffer;

async function generate(endpoint: string, body: Record<string, unknown>): Promise<{ bytes: Buffer; key: string | null; songId: string | null; cost: string | null }> {
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    const res = await fetch(`${PRISM}${endpoint}?output_format=mp3_44100_192`, {
      method: "POST",
      headers: { "X-Prism-Key": prismKey(), "Content-Type": "application/json" },
      body: JSON.stringify(body)
    });
    if (res.status === 409) {
      // Prism reserved a charge with an unknown outcome; per Prism docs never auto-resend.
      throw new Error(`Prism 409 outcome_unknown for ${endpoint}: reconcile before retrying`);
    }
    if (res.status === 429 || res.status >= 500) {
      if (attempt === 3) throw new Error(`${endpoint} failed ${res.status}: ${(await res.text()).slice(0, 200)}`);
      await new Promise((r) => setTimeout(r, 4000 * attempt));
      continue;
    }
    if (!res.ok) throw new Error(`${endpoint} failed ${res.status}: ${(await res.text()).slice(0, 300)}`);
    return {
      bytes: Buffer.from(await res.arrayBuffer()),
      key: res.headers.get("x-prism-voice-key"),
      songId: res.headers.get("song-id"),
      cost: res.headers.get("character-cost")
    };
  }
  throw new Error("unreachable");
}

function master(src: string, cls: MasteringClass, loop: boolean, outBase: string): { lufs: number; truePeakDb: number; gainDb: number; duration: number } {
  const pcm = ffmpeg("-i", src, "-f", "f32le", "-ac", "2", "-ar", "48000", "-");
  const n = pcm.length / 8;
  const l = new Float32Array(n);
  const r = new Float32Array(n);
  for (let i = 0; i < n; i += 1) { l[i] = pcm.readFloatLE(i * 8); r[i] = pcm.readFloatLE(i * 8 + 4); }
  const measured = measureLoudness({ channels: [l, r], sampleRate: 48_000 });
  const gainDb = gainForTarget(measured, cls);
  // Loops get a short fade at both ends so a seamless-loop render never clicks at the seam; one-shots only trim silence.
  const filters: string[] = [];
  if (gainDb !== 0) filters.push(`volume=${gainDb}dB`);
  if (loop) {
    const dur = measured.durationSeconds;
    filters.push(`afade=t=in:st=0:d=0.02`, `afade=t=out:st=${Math.max(0, dur - 0.03).toFixed(3)}:d=0.03`);
  } else {
    filters.push("silenceremove=start_periods=1:start_threshold=-60dB");
  }
  const af = ["-af", filters.join(",")];
  ffmpeg("-i", src, ...af, "-c:a", "libopus", "-b:a", cls === "music" ? "128k" : "96k", `${outBase}.opus.webm`);
  ffmpeg("-i", src, ...af, "-c:a", "aac", "-b:a", cls === "music" ? "160k" : "128k", "-movflags", "+faststart", `${outBase}.m4a`);
  return { lufs: measured.lufs, truePeakDb: measured.truePeakDb, gainDb, duration: measured.durationSeconds };
}

const repoRoot = resolve(new URL("../..", import.meta.url).pathname);
if (!/^[a-z0-9][a-z0-9-]*$/.test(spec.game)) throw new Error(`bad game slug "${spec.game}"`);
const outDir = join(repoRoot, "assets", "packs", spec.game);
const srcDir = join("/tmp", "elevenlabs-audio-src", spec.game);
const jobs: { kind: "music" | "sfx"; id: string; cls: MasteringClass; loop: boolean; endpoint: string; body: Record<string, unknown>; model: string; prompt: string }[] = [];
for (const m of spec.music ?? []) {
  if (m.seconds < 3 || m.seconds > 600) throw new Error(`music "${m.id}": seconds must be 3-600 (got ${m.seconds})`);
  const model = m.model ?? "music_v1";
  jobs.push({ kind: "music", id: m.id, cls: "music", loop: m.loop ?? true, endpoint: "/v1/music", model, prompt: m.prompt,
    body: { prompt: m.prompt, music_length_ms: Math.round(m.seconds * 1000), model_id: model, force_instrumental: true } });
}
for (const s of spec.sfx ?? []) {
  // ElevenLabs rejects duration_seconds outside 0.5-30 (a 0.4 s request came back from Prism as a 409); fail fast instead.
  if (s.seconds !== undefined && (s.seconds < 0.5 || s.seconds > 30)) throw new Error(`sfx "${s.id}": seconds must be 0.5-30 (got ${s.seconds})`);
  const model = s.model ?? "eleven_text_to_sound_v2";
  const cls = s.class ?? (s.loop ? "loop" : "one-shot");
  jobs.push({ kind: "sfx", id: s.id, cls, loop: s.loop ?? false, endpoint: "/v1/sound-generation", model, prompt: s.prompt,
    body: { text: s.prompt, ...(s.seconds ? { duration_seconds: s.seconds } : {}), prompt_influence: s.influence ?? 0.5, loop: s.loop ?? false, model_id: model } });
}

const ids = new Set<string>();
for (const j of jobs) {
  if (!/^[a-z0-9][a-z0-9.-]*$/.test(j.id)) throw new Error(`bad id "${j.id}": use lower-case letters, digits, dots and dashes`);
  if (ids.has(j.id)) throw new Error(`duplicate id "${j.id}"`);
  ids.add(j.id);
}

let made = 0;
let skipped = 0;
for (const j of jobs) {
  if (only && !only.has(j.id)) continue;
  const paramsHash = sha(Buffer.from(JSON.stringify({ e: j.endpoint, b: j.body }))).slice(0, 16);
  const prior = manifest.entries.find((e) => e.id === j.id);
  const outBase = join(outDir, j.id);
  if (!force && prior && prior.paramsHash === paramsHash && existsSync(`${outBase}.opus.webm`) && existsSync(`${outBase}.m4a`)) {
    skipped += 1;
    continue;
  }
  if (dryRun) {
    console.log(`would generate ${j.kind} ${j.id} (${j.cls}${j.loop ? ", loop" : ""})`);
    continue;
  }
  mkdirSync(outDir, { recursive: true });
  mkdirSync(srcDir, { recursive: true });
  const got = await generate(j.endpoint, j.body);
  const srcPath = join(srcDir, `${j.id}.mp3`);
  writeFileSync(srcPath, got.bytes);
  const m = master(srcPath, j.cls, j.loop, outBase);
  const entry: ManifestEntry = {
    id: j.id, kind: j.kind, class: j.cls, paramsHash, prompt: j.prompt, endpoint: j.endpoint, model: j.model,
    provider: "elevenlabs", prismVoiceKey: got.key, songId: got.songId, characterCost: got.cost,
    generatedAt: new Date().toISOString(), durationSeconds: Math.round(m.duration * 1000) / 1000,
    sourceLufs: Math.round(m.lufs * 100) / 100, sourceTruePeakDb: Math.round(m.truePeakDb * 100) / 100, gainDb: m.gainDb,
    files: { opus: `assets/packs/${spec.game}/${j.id}.opus.webm`, m4a: `assets/packs/${spec.game}/${j.id}.m4a`, url: `/packs/${spec.game}/${j.id}.{format}` },
    sha256: { source: sha(got.bytes), opus: sha(readFileSync(`${outBase}.opus.webm`)), m4a: sha(readFileSync(`${outBase}.m4a`)) },
    license: "LicenseRef-elevenlabs-paid-output", terms: TERMS
  };
  manifest.entries = manifest.entries.filter((e) => e.id !== j.id);
  manifest.entries.push(entry);
  manifest.entries.sort((a, b) => a.id.localeCompare(b.id));
  writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + "\n");
  made += 1;
  console.log(`${j.kind} ${j.id}: ${entry.durationSeconds}s, ${entry.sourceLufs} LUFS -> gain ${entry.gainDb} dB, key ${got.key ?? "?"}`);
}
console.log(`${spec.game}: ${made} generated, ${skipped} unchanged${dryRun ? " (dry-run)" : ""}`);
