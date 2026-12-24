import { spawn } from "node:child_process";
import { cpSync, createReadStream, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { basename, dirname, extname, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig, type Plugin, type PluginOption, type ViteDevServer, version as viteVersion } from "vite";
import type { IncomingMessage, ServerResponse } from "node:http";

// Aura3D Animation Studio — unified 6.4.1 Animation & YouTube Broadcast Factory UI.
// Works both inside the Aura3D monorepo (`packages/create-aura3d/templates/animation-studio`)
// and inside standalone projects scaffolded with `create-aura3d --template animation-studio`.

const __dirname = dirname(fileURLToPath(import.meta.url));
// The template root (parent of this studio/ directory).
const TEMPLATE_DIR = resolve(__dirname, "..");
// Monorepo root when running inside `packages/create-aura3d/templates/animation-studio`.
const MONOREPO_ROOT = resolve(TEMPLATE_DIR, "..", "..", "..", "..");
const IS_MONOREPO =
  existsSync(resolve(MONOREPO_ROOT, "tsconfig.base.json")) &&
  existsSync(resolve(MONOREPO_ROOT, "packages", "create-aura3d", "templates", "animation-studio", "scripts", "animation-scene.ts"));

// The Scene-Tool CLI lives inside the template's scripts/ folder.
const SCENE_CLI = resolve(TEMPLATE_DIR, "scripts", "animation-scene.ts");
// Persisted working document the Scene-Tool CLI mutates.
const WORKING_DOC = resolve(TEMPLATE_DIR, "dist", "scene", "working.document.json");
// Command/result history alongside the working document.
const WORKING_HISTORY = resolve(TEMPLATE_DIR, "dist", "scene", "working.history.json");
// Episode output directories under dist/episodes/
const EPISODES_DIR = resolve(TEMPLATE_DIR, "dist", "episodes");
const RENDER_OUT_DIR = resolve(EPISODES_DIR, "scene");
const EDITORIAL_OUT_DIR = resolve(EPISODES_DIR, "editorial");
const BROADCAST_OUT_DIR = resolve(EPISODES_DIR, "broadcast");
const AUDIO_OUT_DIR = resolve(EPISODES_DIR, "audio");
const CUTAWAYS_OUT_DIR = resolve(EPISODES_DIR, "cutaways");

const VALID_COMPOSITIONS = new Set([
  "ShortsVertical",
  "DocMaster16x9",
  "EpisodeCut",
  "Hero3D12",
  "Demo30",
  "Trailer15",
  "Data15",
  "Portrait12",
  "Voice20"
]);

const VALID_RATIOS = new Set(["16:9", "9:16", "both"]);

const VALID_BROADCAST_STEPS = new Set([
  "audio-sync",
  "repace",
  "mix",
  "qc",
  "thumbnail",
  "publish-dry-run"
]);

const MIME: Record<string, string> = {
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
  ".vtt": "text/vtt; charset=utf-8",
  ".srt": "text/plain; charset=utf-8",
  ".json": "application/json"
};

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((res, rej) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => res(Buffer.concat(chunks).toString("utf8")));
    req.on("error", rej);
  });
}

function json(res: ServerResponse, code: number, body: unknown): void {
  res.statusCode = code;
  res.setHeader("content-type", "application/json");
  res.end(JSON.stringify(body));
}

function safeReadJson<T = Record<string, unknown>>(filePath: string): T | null {
  try {
    if (!existsSync(filePath)) return null;
    return JSON.parse(readFileSync(filePath, "utf8")) as T;
  } catch {
    return null;
  }
}

function tokenize(command: string): string[] {
  const out: string[] = [];
  const re = /"([^"]*)"|'([^']*)'|(\S+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(command))) out.push(m[1] ?? m[2] ?? m[3] ?? "");
  return out;
}

/** Spawn the Scene-Tool CLI cleanly in both monorepo and standalone layouts. */
function runCli(args: string[], extraEnv: Record<string, string> = {}): Promise<{ code: number; out: string }> {
  return new Promise((res) => {
    const child = IS_MONOREPO
      ? spawn(
          "pnpm",
          [
            "exec",
            "tsx",
            "--tsconfig",
            "tsconfig.base.json",
            "packages/create-aura3d/templates/animation-studio/scripts/animation-scene.ts",
            ...args
          ],
          { cwd: MONOREPO_ROOT, env: { ...process.env, ...extraEnv } }
        )
      : spawn("npx", ["tsx", SCENE_CLI, ...args], {
          cwd: TEMPLATE_DIR,
          env: { ...process.env, ...extraEnv }
        });
    let out = "";
    child.stdout.on("data", (d: Buffer) => (out += d.toString("utf8")));
    child.stderr.on("data", (d: Buffer) => (out += d.toString("utf8")));
    child.on("error", (e) => res({ code: 1, out: out + String(e) }));
    child.on("close", (code) => res({ code: code ?? 0, out: out.trim() }));
  });
}

function docHash(): string {
  if (!existsSync(WORKING_DOC)) return "—";
  let h = 5381;
  const buf = readFileSync(WORKING_DOC);
  for (let i = 0; i < buf.length; i++) h = ((h << 5) + h + buf[i]!) >>> 0;
  return h.toString(16).slice(-3);
}

function toPreviewUrl(absPath: string): string | undefined {
  if (!existsSync(absPath)) return undefined;
  const relFromEpisodes = relative(EPISODES_DIR, absPath);
  if (!relFromEpisodes.startsWith("..") && !relFromEpisodes.startsWith("/")) {
    return `/preview/${relFromEpisodes.split(sep).join("/")}`;
  }
  return undefined;
}

function findPlateManifest(ratio: "16:9" | "9:16"): Record<string, unknown> | null {
  const tag = ratio === "9:16" ? "9x16" : "16x9";
  const explicit = [
    resolve(RENDER_OUT_DIR, `plate-manifest-${tag}.json`),
    resolve(RENDER_OUT_DIR, tag, "plate-manifest.json")
  ];
  for (const p of explicit) {
    const parsed = safeReadJson<Record<string, unknown>>(p);
    if (parsed) return parsed;
  }
  const single = safeReadJson<Record<string, unknown>>(resolve(RENDER_OUT_DIR, "plate-manifest.json"));
  if (single) {
    const aspect = typeof single.aspect === "string" ? single.aspect : "16:9";
    if (aspect === ratio) return single;
  }
  return null;
}

function findFirstMatchingFile(dir: string, predicate: (name: string) => boolean): string | null {
  if (!existsSync(dir)) return null;
  try {
    const entries = readdirSync(dir)
      .filter((name) => predicate(name))
      .map((name) => {
        const full = resolve(dir, name);
        const st = statSync(full);
        return { full, mtimeMs: st.mtimeMs, isFile: st.isFile() };
      })
      .filter((e) => e.isFile)
      .sort((a, b) => b.mtimeMs - a.mtimeMs);
    return entries[0]?.full ?? null;
  } catch {
    return null;
  }
}

function buildEditorialSnapshot(): Record<string, unknown> {
  const doc = safeReadJson<Record<string, unknown>>(WORKING_DOC);
  const plateManifest16x9 = findPlateManifest("16:9");
  const plateManifest9x16 = findPlateManifest("9:16");
  const qcReport =
    safeReadJson<Record<string, unknown>>(resolve(BROADCAST_OUT_DIR, "qc.json")) ??
    safeReadJson<Record<string, unknown>>(resolve(RENDER_OUT_DIR, "qc.json"));
  const beatSheet = safeReadJson<Record<string, unknown>>(resolve(AUDIO_OUT_DIR, "beat-sheet.json"));
  const editorialSummary = safeReadJson<Record<string, unknown>>(resolve(EDITORIAL_OUT_DIR, "editorial-summary.json"));

  const outputs: {
    mp416x9?: string;
    mp49x16?: string;
    masterMp4?: string;
    thumbnailPng?: string;
  } = {};

  const renders = Array.isArray(editorialSummary?.renders)
    ? (editorialSummary.renders as Array<{ ratio?: string; outputPath?: string }>)
    : [];

  for (const r of renders) {
    if (r.ratio === "16:9" && typeof r.outputPath === "string" && existsSync(r.outputPath)) {
      outputs.mp416x9 = toPreviewUrl(r.outputPath);
    }
    if (r.ratio === "9:16" && typeof r.outputPath === "string" && existsSync(r.outputPath)) {
      outputs.mp49x16 = toPreviewUrl(r.outputPath);
    }
  }

  if (!outputs.mp416x9) {
    const f =
      findFirstMatchingFile(EDITORIAL_OUT_DIR, (n) => n.endsWith("-16x9.mp4")) ??
      (existsSync(resolve(RENDER_OUT_DIR, "16x9", "episode-3d.mp4"))
        ? resolve(RENDER_OUT_DIR, "16x9", "episode-3d.mp4")
        : existsSync(resolve(RENDER_OUT_DIR, "episode-3d.mp4"))
          ? resolve(RENDER_OUT_DIR, "episode-3d.mp4")
          : null);
    if (f) outputs.mp416x9 = toPreviewUrl(f);
  }

  if (!outputs.mp49x16) {
    const f =
      findFirstMatchingFile(EDITORIAL_OUT_DIR, (n) => n.endsWith("-9x16.mp4")) ??
      (existsSync(resolve(RENDER_OUT_DIR, "9x16", "episode-3d.mp4"))
        ? resolve(RENDER_OUT_DIR, "9x16", "episode-3d.mp4")
        : null);
    if (f) outputs.mp49x16 = toPreviewUrl(f);
  }

  const masterCandidate =
    (existsSync(resolve(BROADCAST_OUT_DIR, "episode-master.mp4"))
      ? resolve(BROADCAST_OUT_DIR, "episode-master.mp4")
      : findFirstMatchingFile(BROADCAST_OUT_DIR, (n) => n.endsWith(".mp4"))) ?? null;
  if (masterCandidate) outputs.masterMp4 = toPreviewUrl(masterCandidate);

  const thumbCandidate =
    [
      resolve(BROADCAST_OUT_DIR, "thumbnail.png"),
      resolve(EDITORIAL_OUT_DIR, "thumbnail.png"),
      resolve(RENDER_OUT_DIR, "thumbnail.png")
    ].find((p) => existsSync(p)) ?? null;
  if (thumbCandidate) outputs.thumbnailPng = toPreviewUrl(thumbCandidate);

  return {
    editorial: doc?.editorial ?? null,
    audioMaster: doc?.audioMaster ?? null,
    youtube: doc?.youtube ?? null,
    plateManifest16x9,
    plateManifest9x16,
    qcReport,
    beatSheet,
    editorialSummary,
    outputs
  };
}

/** Resolve `/preview/*` request path safely into `dist/episodes/{scene,editorial,broadcast,cutaways,audio}`. */
function resolvePreviewFile(rawUrl: string): string | null {
  const cleanRel = decodeURIComponent(rawUrl.split("?")[0] ?? "/").replace(/^\/+/, "");
  if (!cleanRel || cleanRel.includes("\0")) return null;

  const prefixRoots: Array<[string, string]> = [
    ["scene/", RENDER_OUT_DIR],
    ["editorial/", EDITORIAL_OUT_DIR],
    ["broadcast/", BROADCAST_OUT_DIR],
    ["cutaways/", CUTAWAYS_OUT_DIR],
    ["audio/", AUDIO_OUT_DIR]
  ];

  for (const [prefix, rootDir] of prefixRoots) {
    if (cleanRel.startsWith(prefix)) {
      const sub = cleanRel.slice(prefix.length);
      const target = resolve(rootDir, sub);
      if ((target === rootDir || target.startsWith(rootDir + sep)) && existsSync(target) && statSync(target).isFile()) {
        return target;
      }
      return null;
    }
  }

  // Legacy `/preview/episode-3d.webm` and `/preview/frames/first.png` resolve under `dist/episodes/scene`.
  const legacyTarget = resolve(RENDER_OUT_DIR, cleanRel);
  if (
    (legacyTarget === RENDER_OUT_DIR || legacyTarget.startsWith(RENDER_OUT_DIR + sep)) &&
    existsSync(legacyTarget) &&
    statSync(legacyTarget).isFile()
  ) {
    return legacyTarget;
  }
  return null;
}

/** Serve a static preview asset with full HTTP Range (`206 Partial Content`) support for video scrubbing. */
function serveFileWithRange(req: IncomingMessage, res: ServerResponse, filePath: string): void {
  const stat = statSync(filePath);
  const totalSize = stat.size;
  const contentType = MIME[extname(filePath).toLowerCase()] ?? "application/octet-stream";

  res.setHeader("Content-Type", contentType);
  res.setHeader("Accept-Ranges", "bytes");
  res.setHeader("Cache-Control", "no-store");

  const rangeHeader = req.headers.range;
  if (rangeHeader && /^bytes=/i.test(rangeHeader)) {
    const rawRange = rangeHeader.replace(/^bytes=/i, "").split(",")[0]!.trim();
    const match = /^(\d*)-(\d*)$/.exec(rawRange);
    if (!match || (match[1] === "" && match[2] === "")) {
      res.statusCode = 416;
      res.setHeader("Content-Range", `bytes */${totalSize}`);
      res.end();
      return;
    }

    let start: number;
    let end: number;
    if (match[1] === "") {
      // Suffix byte range: `bytes=-500`
      const suffixLen = Number(match[2]);
      start = Math.max(0, totalSize - suffixLen);
      end = totalSize - 1;
    } else {
      start = Number(match[1]);
      end = match[2] === "" ? totalSize - 1 : Math.min(totalSize - 1, Number(match[2]));
    }

    if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start >= totalSize || start > end) {
      res.statusCode = 416;
      res.setHeader("Content-Range", `bytes */${totalSize}`);
      res.end();
      return;
    }

    const chunkLength = end - start + 1;
    res.statusCode = 206;
    res.setHeader("Content-Range", `bytes ${start}-${end}/${totalSize}`);
    res.setHeader("Content-Length", String(chunkLength));
    if (req.method === "HEAD") {
      res.end();
      return;
    }
    createReadStream(filePath, { start, end }).pipe(res);
    return;
  }

  res.statusCode = 200;
  res.setHeader("Content-Length", String(totalSize));
  if (req.method === "HEAD") {
    res.end();
    return;
  }
  createReadStream(filePath).pipe(res);
}

function asString(val: unknown): string | undefined {
  return typeof val === "string" && val.trim().length > 0 ? val.trim() : undefined;
}

function asNumber(val: unknown): number | undefined {
  if (typeof val === "number" && Number.isFinite(val)) return val;
  if (typeof val === "string" && val.trim() !== "") {
    const n = Number(val);
    if (Number.isFinite(n)) return n;
  }
  return undefined;
}

function auraBackend(): Plugin {
  return {
    name: "aura-studio-backend",
    apply: "serve",
    configureServer(server: ViteDevServer) {
      server.middlewares.use("/api/document", (req, res, next) => {
        if (req.method !== "GET") return next();
        try {
          if (!existsSync(WORKING_DOC)) return json(res, 200, { exists: false });
          const doc = JSON.parse(readFileSync(WORKING_DOC, "utf8")) as unknown;
          json(res, 200, doc);
        } catch (e) {
          json(res, 500, { ok: false, error: e instanceof Error ? e.message : String(e) });
        }
      });

      server.middlewares.use("/api/history", (req, res, next) => {
        if (req.method !== "GET") return next();
        try {
          if (!existsSync(WORKING_HISTORY)) return json(res, 200, []);
          const hist = JSON.parse(readFileSync(WORKING_HISTORY, "utf8")) as unknown;
          json(res, 200, Array.isArray(hist) ? hist : []);
        } catch (e) {
          json(res, 500, { ok: false, error: e instanceof Error ? e.message : String(e) });
        }
      });

      server.middlewares.use("/api/scene", (req, res, next) => {
        if (req.method !== "POST") return next();
        void (async () => {
          const started = Date.now();
          try {
            const { command } = JSON.parse((await readBody(req)) || "{}") as { command?: string };
            if (!command || !command.trim()) return json(res, 400, { ok: false, error: "empty command" });
            const { code, out } = await runCli(tokenize(command.trim()));
            const ok = code === 0;
            json(res, 200, { ok, output: out, rejected: !ok, ms: Date.now() - started, hash: docHash() });
          } catch (e) {
            json(res, 500, { ok: false, error: e instanceof Error ? e.message : String(e) });
          }
        })();
      });

      // Register `/api/editorial/compose` BEFORE `/api/editorial` so prefix matching never shadows it.
      server.middlewares.use("/api/editorial/compose", (req, res, next) => {
        if (req.method !== "POST") return next();
        void (async () => {
          const started = Date.now();
          try {
            const body = JSON.parse((await readBody(req)) || "{}") as {
              composition?: unknown;
              ratio?: unknown;
              renderPlates?: unknown;
              dryRun?: unknown;
            };
            const composition = asString(body.composition);
            if (composition !== undefined && !VALID_COMPOSITIONS.has(composition)) {
              return json(res, 400, {
                ok: false,
                error: `Invalid composition "${composition}". Valid IDs: ${[...VALID_COMPOSITIONS].join(", ")}`
              });
            }
            const ratio = asString(body.ratio);
            if (ratio !== undefined && !VALID_RATIOS.has(ratio)) {
              return json(res, 400, {
                ok: false,
                error: `Invalid ratio "${ratio}". Expected 16:9, 9:16, or both.`
              });
            }

            const renderPlates = body.renderPlates === true;
            const dryRun = body.dryRun === true;
            if (renderPlates) {
              try {
                rmSync(resolve(RENDER_OUT_DIR, "progress.json"), { force: true });
              } catch {}
            }

            const args = ["compose"];
            if (composition) args.push("--composition", composition);
            if (ratio) args.push("--ratio", ratio);
            if (renderPlates) args.push("--render-plates");
            if (dryRun) args.push("--dry-run");

            const { code, out } = await runCli(args);
            const snapshot = buildEditorialSnapshot();
            const ok = code === 0;
            json(res, ok ? 200 : 500, {
              ok,
              output: out,
              ...(ok ? {} : { error: out || `compose exited with code ${code}` }),
              artifacts: {
                outputs: snapshot.outputs,
                editorialSummary: snapshot.editorialSummary,
                plateManifest16x9: snapshot.plateManifest16x9,
                plateManifest9x16: snapshot.plateManifest9x16
              },
              ms: Date.now() - started,
              hash: docHash()
            });
          } catch (e) {
            json(res, 500, { ok: false, error: e instanceof Error ? e.message : String(e) });
          }
        })();
      });

      server.middlewares.use("/api/editorial", (req, res, next) => {
        if (req.method !== "GET") return next();
        const urlPath = (req.url ?? "/").split("?")[0] ?? "/";
        if (urlPath !== "/" && urlPath !== "") return next();
        try {
          json(res, 200, buildEditorialSnapshot());
        } catch (e) {
          json(res, 500, { ok: false, error: e instanceof Error ? e.message : String(e) });
        }
      });

      server.middlewares.use("/api/broadcast/run", (req, res, next) => {
        if (req.method !== "POST") return next();
        void (async () => {
          const started = Date.now();
          try {
            const body = JSON.parse((await readBody(req)) || "{}") as {
              step?: unknown;
              options?: Record<string, unknown>;
            };
            const step = asString(body.step);
            if (!step || !VALID_BROADCAST_STEPS.has(step)) {
              return json(res, 400, {
                ok: false,
                error: `Invalid broadcast step "${String(body.step ?? "")}". Allowed: ${[...VALID_BROADCAST_STEPS].join(", ")}`
              });
            }
            const opts = body.options && typeof body.options === "object" ? body.options : {};
            const args: string[] = [];

            if (step === "audio-sync") {
              args.push("audio-sync");
              const provider = asString(opts.provider);
              if (provider === "elevenlabs" || provider === "cartesia") args.push("--provider", provider);
              const voice = asString(opts.voice);
              if (voice) args.push("--voice", voice);
              const musicStem = asString(opts.musicStem);
              if (musicStem) args.push("--music-stem", musicStem);
              const musicPrompt = asString(opts.musicPrompt);
              if (musicPrompt) args.push("--music-prompt", musicPrompt);
              if (opts.repace === true) args.push("--repace");
              if (opts.noRepace === true) args.push("--no-repace");
              if (opts.allowPrototypeAudio === true) args.push("--allow-prototype-audio");
              if (opts.dryRun === true) args.push("--dry-run");
            } else if (step === "repace") {
              args.push("repace");
              const format = asString(opts.format);
              if (format === "short" || format === "long-form") args.push("--format", format);
              const minShot = asNumber(opts.minShot);
              if (minShot !== undefined) args.push("--min-shot", String(minShot));
              const maxShot = asNumber(opts.maxShot);
              if (maxShot !== undefined) args.push("--max-shot", String(maxShot));
            } else if (step === "mix") {
              args.push("mix");
              const video = asString(opts.video);
              if (video) args.push("--video", video);
              const beatSheet = asString(opts.beatSheet);
              if (beatSheet) args.push("--beat-sheet", beatSheet);
              const out = asString(opts.out);
              if (out) args.push("--out", out);
            } else if (step === "qc") {
              args.push("qc");
              const dir = asString(opts.dir);
              if (dir) args.push("--dir", dir);
              const video = asString(opts.video);
              if (video) args.push("--video", video);
              if (opts.allowSwiftshader === true) args.push("--allow-swiftshader");
              if (opts.allowSilent === true) args.push("--allow-silent");
              if (opts.allowPreview === true) args.push("--allow-preview");
            } else if (step === "thumbnail") {
              args.push("thumbnail");
              const at = asNumber(opts.at);
              if (at !== undefined) args.push("--at", String(at));
              const fromFrame = asString(opts.fromFrame);
              if (fromFrame) args.push("--from-frame", fromFrame);
              const video = asString(opts.video);
              if (video) args.push("--video", video);
              const title = asString(opts.title);
              if (title) args.push("--title", title);
              const subtitle = asString(opts.subtitle);
              if (subtitle) args.push("--subtitle", subtitle);
              const accent = asString(opts.accent);
              if (accent) args.push("--accent", accent);
              const out = asString(opts.out);
              if (out) args.push("--out", out);
            } else if (step === "publish-dry-run") {
              args.push("publish", "--dry-run");
              const dir = asString(opts.dir);
              if (dir) args.push("--dir", dir);
              const privacy = asString(opts.privacy);
              if (privacy === "unlisted" || privacy === "private" || privacy === "public") {
                args.push("--privacy", privacy);
              }
              const publishAt = asString(opts.publishAt);
              if (publishAt) args.push("--publish-at", publishAt);
            }

            const { code, out } = await runCli(args);
            const ok = code === 0;
            let report: unknown = null;
            if (step === "qc") {
              report =
                safeReadJson(resolve(BROADCAST_OUT_DIR, "qc.json")) ??
                safeReadJson(resolve(RENDER_OUT_DIR, "qc.json"));
            } else if (step === "audio-sync") {
              report = safeReadJson(resolve(AUDIO_OUT_DIR, "beat-sheet.json"));
            } else if (step === "mix") {
              report = safeReadJson(resolve(BROADCAST_OUT_DIR, "mix-report.json"));
            } else if (step === "publish-dry-run") {
              report = safeReadJson(resolve(BROADCAST_OUT_DIR, "youtube-manifest.json"));
            } else if (step === "thumbnail") {
              const snapshot = buildEditorialSnapshot();
              report = { thumbnailPng: (snapshot.outputs as { thumbnailPng?: string }).thumbnailPng ?? null };
            }

            json(res, ok ? 200 : 500, {
              ok,
              step,
              output: out,
              ...(ok ? {} : { error: out || `${step} exited with code ${code}` }),
              report,
              ms: Date.now() - started,
              hash: docHash()
            });
          } catch (e) {
            json(res, 500, { ok: false, error: e instanceof Error ? e.message : String(e) });
          }
        })();
      });

      // Register `/api/render-progress` BEFORE `/api/render`.
      server.middlewares.use("/api/render-progress", (req, res, next) => {
        if (req.method !== "GET") return next();
        const progressPath = resolve(RENDER_OUT_DIR, "progress.json");
        res.setHeader("Content-Type", "text/event-stream");
        res.setHeader("Cache-Control", "no-cache");
        res.setHeader("Connection", "keep-alive");
        res.flushHeaders?.();
        const interval = setInterval(() => {
          try {
            if (!existsSync(progressPath)) {
              res.write(`data: ${JSON.stringify({ current: 0, total: 1, label: "waiting", pct: 0 })}\n\n`);
              return;
            }
            const raw = readFileSync(progressPath, "utf8");
            const data = JSON.parse(raw) as { current: number; total: number; label: string; pct: number };
            res.write(`data: ${JSON.stringify(data)}\n\n`);
            if (data.label === "finishing" || data.pct >= 100) {
              clearInterval(interval);
              res.end();
            }
          } catch {
            res.write(`data: ${JSON.stringify({ current: 0, total: 1, label: "unknown", pct: 0 })}\n\n`);
          }
        }, 200);
        req.on("close", () => clearInterval(interval));
      });

      server.middlewares.use("/api/render", (req, res, next) => {
        if (req.method === "GET") {
          const mp4 = resolve(RENDER_OUT_DIR, "episode-3d.mp4");
          const webm = resolve(RENDER_OUT_DIR, "episode-3d.webm");
          const poster = resolve(RENDER_OUT_DIR, "frames", "first.png");
          const hasWebm = existsSync(webm);
          const hasMp4 = existsSync(mp4);
          const hasVideo = hasWebm || hasMp4;
          json(res, 200, {
            ok: true,
            exists: hasVideo,
            video: hasWebm ? "/preview/episode-3d.webm" : hasMp4 ? "/preview/episode-3d.mp4" : null,
            poster: existsSync(poster) ? "/preview/frames/first.png" : null,
            hash: docHash()
          });
          return;
        }
        if (req.method !== "POST") return next();
        void (async () => {
          const started = Date.now();
          try {
            const body = JSON.parse((await readBody(req)) || "{}") as {
              lowFi?: boolean;
              range?: string;
              aspect?: "16:9" | "9:16" | "both";
              exportPlates?: boolean;
              format?: "webm" | "mp4" | "both";
            };
            try {
              rmSync(resolve(RENDER_OUT_DIR, "progress.json"), { force: true });
            } catch {}
            const args = ["render"];
            if (body.range) args.push("--range", body.range);
            if (body.aspect) args.push("--aspect", body.aspect);
            if (body.exportPlates) args.push("--export-plates");
            if (body.format) args.push("--format", body.format);
            const env: Record<string, string> = { AURA_LOW_FIDELITY: body.lowFi === false ? "0" : "1" };
            const { code, out } = await runCli(args, env);
            if (code !== 0) return json(res, 500, { ok: false, output: out });
            const mp4 = resolve(RENDER_OUT_DIR, "episode-3d.mp4");
            const webm = resolve(RENDER_OUT_DIR, "episode-3d.webm");
            const poster = resolve(RENDER_OUT_DIR, "frames", "first.png");
            json(res, 200, {
              ok: true,
              output: out,
              ms: Date.now() - started,
              video: existsSync(webm) ? "/preview/episode-3d.webm" : existsSync(mp4) ? "/preview/episode-3d.mp4" : null,
              poster: existsSync(poster) ? "/preview/frames/first.png" : null,
              hash: docHash(),
              file: existsSync(mp4) ? basename(mp4) : existsSync(webm) ? basename(webm) : null
            });
          } catch (e) {
            json(res, 500, { ok: false, error: e instanceof Error ? e.message : String(e) });
          }
        })();
      });

      // Range-capable preview media server covering `dist/episodes/{scene,editorial,broadcast,cutaways,audio}`.
      server.middlewares.use("/preview", (req, res, next) => {
        if (req.method !== "GET" && req.method !== "HEAD") return next();
        const target = resolvePreviewFile(req.url ?? "/");
        if (!target) return next();
        serveFileWithRange(req, res, target);
      });
    }
  };
}

/** Load `@vitejs/plugin-react` when installed (standalone scaffold), falling back to Vite's built-in JSX automatic transform inside the monorepo. */
async function loadReactPlugin(): Promise<PluginOption[]> {
  try {
    const pkg = "@vitejs/plugin-react";
    const mod = (await import(pkg)) as { default: () => PluginOption };
    return [mod.default()];
  } catch {
    return [];
  }
}

/** Inside the monorepo, mirror the freshly built `studio/dist` bundle into `apps/animation-studio-web/dist`. */
function syncAnimationStudioWebDist(): Plugin {
  return {
    name: "sync-animation-studio-web-dist",
    apply: "build",
    closeBundle() {
      if (!IS_MONOREPO) return;
      const webAppDir = resolve(MONOREPO_ROOT, "apps", "animation-studio-web");
      if (!existsSync(webAppDir)) return;
      const srcDist = resolve(__dirname, "dist");
      const dstDist = resolve(webAppDir, "dist");
      if (!existsSync(srcDist)) return;
      rmSync(dstDist, { recursive: true, force: true });
      mkdirSync(dstDist, { recursive: true });
      cpSync(srcDist, dstDist, { recursive: true });
    }
  };
}

export default defineConfig(async () => ({
  root: __dirname,
  plugins: [...(await loadReactPlugin()), auraBackend(), syncAnimationStudioWebDist()],
  // Vite 8 compiles JSX with Oxc; Vite 7 and earlier use esbuild.
  ...(Number.parseInt(viteVersion, 10) >= 8 ? { oxc: { jsx: { runtime: "automatic" as const } } } : { esbuild: { jsx: "automatic" as const } }),
  server: { host: "127.0.0.1", port: 5188 },
  build: { outDir: resolve(__dirname, "dist"), emptyOutDir: true }
}));
