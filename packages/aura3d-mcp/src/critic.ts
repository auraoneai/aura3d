// Static & look-lint scene critic (`scene_check`) — catches Three.js runtime leaks, invented asset URLs,
// lighting blowouts, dark scenes, missing disposal, manifest drift, and silent-noop traps before launching Chrome.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";

export type SceneCheckSeverity = "error" | "warning" | "info";

export type SceneCheckCode =
  | "NO_THREE_RUNTIME"
  | "INVENTED_ASSET_URL"
  | "LIGHTING_BLOWOUT_RISK"
  | "DARK_SCENE_RISK"
  | "NO_DISPOSE"
  | "ASSET_MANIFEST_DRIFT"
  | "SILENT_NOOP_RISK"
  | "MISSING_CAMERA_OR_SCENE";

export interface SceneCheckIssue {
  readonly severity: SceneCheckSeverity;
  readonly code: SceneCheckCode;
  readonly file: string;
  readonly line: number;
  readonly message: string;
  readonly fix: string;
}

export interface SceneCheckReport {
  readonly ok: boolean;
  readonly score: number;
  readonly filesChecked: number;
  readonly issues: readonly SceneCheckIssue[];
  readonly summary: string;
}

export interface SceneCheckOptions {
  readonly projectDir: string;
  readonly file?: string;
}

const SKIP_DIRS = new Set(["node_modules", "dist", "build", ".git", ".aura3d", ".cache", "coverage"]);
const SOURCE_EXT = /\.(?:[cm]?[jt]sx?)$/;
const TEST_OR_DTS = /(?:\.d\.ts|\.(?:test|spec)\.[cm]?[jt]sx?)$/;

function collectSourceFiles(rootDir: string, limit = 120): string[] {
  const out: string[] = [];
  const walk = (dir: string): void => {
    if (out.length >= limit || !existsSync(dir)) return;
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (out.length >= limit) break;
      if (entry.isDirectory()) {
        if (!SKIP_DIRS.has(entry.name)) walk(join(dir, entry.name));
      } else if (entry.isFile() && SOURCE_EXT.test(entry.name) && !TEST_OR_DTS.test(entry.name)) {
        out.push(join(dir, entry.name));
      }
    }
  };
  const srcDir = join(rootDir, "src");
  if (existsSync(srcDir) && statSync(srcDir).isDirectory()) {
    walk(srcDir);
  } else {
    walk(rootDir);
  }
  return out.sort();
}

/** Replace comments with same-length spaces/newlines so line offsets stay exact while preventing comment false positives. */
function stripCommentsPreservingLines(source: string): string {
  let result = "";
  let i = 0;
  const len = source.length;
  let quote: string | null = null;
  while (i < len) {
    const ch = source[i]!;
    const next = source[i + 1];
    if (quote) {
      result += ch;
      if (ch === "\\" && i + 1 < len) {
        result += next;
        i += 2;
        continue;
      }
      if (ch === quote) quote = null;
      i++;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === "`") {
      quote = ch;
      result += ch;
      i++;
      continue;
    }
    if (ch === "/" && next === "/") {
      result += "  ";
      i += 2;
      while (i < len && source[i] !== "\n") {
        result += " ";
        i++;
      }
      continue;
    }
    if (ch === "/" && next === "*") {
      result += "  ";
      i += 2;
      while (i < len && !(source[i] === "*" && source[i + 1] === "/")) {
        result += source[i] === "\n" ? "\n" : " ";
        i++;
      }
      if (i + 1 < len) {
        result += "  ";
        i += 2;
      }
      continue;
    }
    result += ch;
    i++;
  }
  return result;
}

function lineNumberAt(text: string, offset: number): number {
  let line = 1;
  for (let i = 0; i < offset && i < text.length; i++) {
    if (text[i] === "\n") line++;
  }
  return line;
}

function checkFile(absPath: string, projectDir: string): SceneCheckIssue[] {
  const raw = readFileSync(absPath, "utf8");
  const clean = stripCommentsPreservingLines(raw);
  const rel = relative(projectDir, absPath) || absPath;
  const issues: SceneCheckIssue[] = [];

  // 1. NO_THREE_RUNTIME
  for (const m of clean.matchAll(/(?:import\s+[\s\S]*?\s+from\s+|import\s*\(|require\s*\()\s*["'](three(?:\/[^"']*)?)["']/g)) {
    issues.push({
      severity: "error",
      code: "NO_THREE_RUNTIME",
      file: rel,
      line: lineNumberAt(clean, m.index ?? 0),
      message: `Disallowed runtime import from "${m[1]}". Aura3D scenes must use @aura3d/engine exclusively.`,
      fix: 'Replace "three" imports with @aura3d/engine builders (createAuraApp, scene, camera, lights, primitives, material, model, effects).'
    });
  }

  // 2. INVENTED_ASSET_URL
  for (const m of clean.matchAll(/\bmodel\s*\(\s*(["'`][^"'`]+["'`])/g)) {
    issues.push({
      severity: "error",
      code: "INVENTED_ASSET_URL",
      file: rel,
      line: lineNumberAt(clean, m.index ?? 0),
      message: `Raw URL/path literal passed to model(${m[1]}) instead of a typed asset ref.`,
      fix: 'Admit the model with `aura3d assets resolve "<need>" --name <key>` or `aura3d assets add <file> --name <key>` and use `model(assets.<key>)`.'
    });
  }

  // 3. LIGHTING_BLOWOUT_RISK
  for (const m of clean.matchAll(/\bexposure\s*:\s*(-?\d+(?:\.\d+)?)/g)) {
    const val = Number(m[1]);
    if (Number.isFinite(val) && val > 1.25) {
      issues.push({
        severity: "warning",
        code: "LIGHTING_BLOWOUT_RISK",
        file: rel,
        line: lineNumberAt(clean, m.index ?? 0),
        message: `output.exposure=${val} exceeds safe ceiling (1.25) — risks white glare and clipped highlights.`,
        fix: "Set output.exposure between 0.95 and 1.20 (with toneMapping: 'aces') and verify under aura3d materials preview."
      });
    } else if (Number.isFinite(val) && val < 0.7) {
      issues.push({
        severity: "warning",
        code: "DARK_SCENE_RISK",
        file: rel,
        line: lineNumberAt(clean, m.index ?? 0),
        message: `output.exposure=${val} is below 0.70 — risks crushed blacks and under-exposed materials.`,
        fix: "Raise output.exposure to 0.90-1.15 and tune key/hemisphere light intensities instead of crushing exposure."
      });
    }
  }

  for (const m of clean.matchAll(/\benvMapIntensity\s*:\s*(-?\d+(?:\.\d+)?)/g)) {
    const val = Number(m[1]);
    if (Number.isFinite(val) && val > 1.5) {
      issues.push({
        severity: "warning",
        code: "LIGHTING_BLOWOUT_RISK",
        file: rel,
        line: lineNumberAt(clean, m.index ?? 0),
        message: `envMapIntensity=${val} exceeds 1.5 — glossy/clearcoat surfaces risk softbox white blowout.`,
        fix: "Keep envMapIntensity <= 1.35 (0.8-1.2 for clearcoat/automotive paint) and validate with the Three Lights Check."
      });
    }
  }

  for (const m of clean.matchAll(/\bbloom\s*\(\s*\{([\s\S]{0,400}?)\}\s*\)/g)) {
    const body = m[1]!;
    const thresholdMatch = /\bthreshold\s*:\s*(-?\d+(?:\.\d+)?)/.exec(body);
    const intensityMatch = /\bintensity\s*:\s*(-?\d+(?:\.\d+)?)/.exec(body);
    if (thresholdMatch && intensityMatch) {
      const threshold = Number(thresholdMatch[1]);
      const intensity = Number(intensityMatch[1]);
      if (threshold < 1.1 && intensity > 0.35) {
        issues.push({
          severity: "warning",
          code: "LIGHTING_BLOWOUT_RISK",
          file: rel,
          line: lineNumberAt(clean, m.index ?? 0),
          message: `effects.bloom({ threshold: ${threshold}, intensity: ${intensity} }) will bloom midtones into white glare.`,
          fix: "Raise bloom threshold >= 1.15, lower intensity <= 0.32, and enable antiBlowout: true."
        });
      }
    }
  }

  // 4. DARK_SCENE_RISK — scene() with no lighting, no environment, no look preset, no sceneKit, no sky
  const sceneCall = /\bscene\s*\(\s*\)/.exec(clean);
  if (sceneCall) {
    const hasLighting = /\b(?:lights|environments|looks|sceneKits|sky)\s*\./.test(clean);
    if (!hasLighting) {
      issues.push({
        severity: "warning",
        code: "DARK_SCENE_RISK",
        file: rel,
        line: lineNumberAt(clean, sceneCall.index),
        message: "Scene builder has no lights.*, environments.*, looks.preset, sky.*, or sceneKits.* — geometry may render black.",
        fix: 'Add `looks.preset("outdoor-day")` or `"studio-softbox"`, or add an environment plus key + hemisphere lights.'
      });
    }
  }

  // 5. NO_DISPOSE — createAuraApp / createGame without dispose cleanup
  const appCall = /\b(?:createAuraApp|createGame)\s*\(/.exec(clean);
  if (appCall) {
    const hasDispose = /\.dispose\s*\(|\bdispose\b|beforeunload|pagehide|import\.meta\.hot\.dispose/.test(clean);
    if (!hasDispose) {
      issues.push({
        severity: "warning",
        code: "NO_DISPOSE",
        file: rel,
        line: lineNumberAt(clean, appCall.index),
        message: "App/game created via createAuraApp()/createGame() without a dispose() cleanup handler.",
        fix: 'Register `window.addEventListener("beforeunload", () => app.dispose())` (or framework unmount / HMR dispose) to release GPU resources.'
      });
    }
  }

  // 6. MISSING_CAMERA_OR_SCENE
  const createAppMatch = /\bcreateAuraApp\s*\(([\s\S]{0,600}?)\)/.exec(clean);
  if (createAppMatch) {
    const hasSceneArg = /\bscene\s*:/.test(createAppMatch[1]!) || /\.setScene\s*\(/.test(clean) || /\bsceneKits\./.test(clean);
    if (!hasSceneArg) {
      issues.push({
        severity: "warning",
        code: "MISSING_CAMERA_OR_SCENE",
        file: rel,
        line: lineNumberAt(clean, createAppMatch.index),
        message: "createAuraApp() has no `scene:` option and no `.setScene(...)` call in this file.",
        fix: "Pass `scene: scene().camera(...).add(...)` to createAuraApp() or call `app.setScene(...)`."
      });
    }
  }

  if (sceneCall) {
    const hasCamera = /\.camera\s*\(|\bcamera\s*\.\s*(?:perspective|orbit|orthographic|follow|frame)|\b(?:looks|sceneKits)\s*\./.test(clean);
    if (!hasCamera) {
      issues.push({
        severity: "info",
        code: "MISSING_CAMERA_OR_SCENE",
        file: rel,
        line: lineNumberAt(clean, sceneCall.index),
        message: "scene() does not configure a camera explicitly (falls back to default pose which may miss the subject).",
        fix: "Chain `.camera(camera.orbit({ position: [0, 2, 5], target: [0, 0.8, 0] }))` or `.camera(camera.perspective(...))`."
      });
    }
  }

  // 7. SILENT_NOOP_RISK — common silent-ignored primitive options / three.js habits
  for (const m of clean.matchAll(/\bprimitives\.sphere\s*\(\s*\{([\s\S]{0,260}?)\}\s*\)/g)) {
    if (/\bradius\s*:/.test(m[1]!) && !/\bsize\s*:/.test(m[1]!)) {
      issues.push({
        severity: "warning",
        code: "SILENT_NOOP_RISK",
        file: rel,
        line: lineNumberAt(clean, m.index ?? 0),
        message: "primitives.sphere({ radius }) ignores top-level `radius` — Aura3D spheres take `size: diameter`.",
        fix: "Pass `size: radius * 2` on primitives.sphere({...}) instead of `radius`."
      });
    }
  }

  for (const m of clean.matchAll(/\bprimitives\.box\s*\(\s*\{([\s\S]{0,260}?)\}\s*\)/g)) {
    if (/\b(?:width|height|depth)\s*:/.test(m[1]!) && !/\bsize\s*:/.test(m[1]!)) {
      issues.push({
        severity: "warning",
        code: "SILENT_NOOP_RISK",
        file: rel,
        line: lineNumberAt(clean, m.index ?? 0),
        message: "primitives.box({ width/height/depth }) ignores those keys — Aura3D boxes take `size: [w, h, d]`.",
        fix: "Replace width/height/depth with `size: [w, h, d]` on primitives.box({...})."
      });
    }
  }

  for (const m of clean.matchAll(/\bprimitives\.\w+\s*\(\s*\{([\s\S]{0,260}?)\}\s*\)/g)) {
    if (/\bcolor\s*:/.test(m[1]!) && !/\bmaterial\s*:/.test(m[1]!)) {
      issues.push({
        severity: "warning",
        code: "SILENT_NOOP_RISK",
        file: rel,
        line: lineNumberAt(clean, m.index ?? 0),
        message: "Top-level `color` on primitives.* is ignored; color belongs inside `material: material.pbr({ color })`.",
        fix: "Move `color` into `material: material.pbr({ color: \"#...\" })`."
      });
    }
  }

  return issues;
}

function checkAssetManifestDrift(projectDir: string): SceneCheckIssue[] {
  const manifestPath = join(projectDir, "aura.assets.json");
  if (!existsSync(manifestPath)) return [];

  const issues: SceneCheckIssue[] = [];
  let manifestKeys: string[] = [];
  try {
    const parsed = JSON.parse(readFileSync(manifestPath, "utf8")) as { assets?: Record<string, unknown> };
    if (parsed.assets && typeof parsed.assets === "object" && !Array.isArray(parsed.assets)) {
      manifestKeys = Object.keys(parsed.assets).sort();
    }
  } catch (error) {
    issues.push({
      severity: "error",
      code: "ASSET_MANIFEST_DRIFT",
      file: "aura.assets.json",
      line: 1,
      message: `aura.assets.json is not valid JSON: ${(error as Error).message}`,
      fix: "Fix aura.assets.json syntax and run `aura3d assets typegen`."
    });
    return issues;
  }

  if (manifestKeys.length === 0) return [];

  const typedPath = join(projectDir, "src", "aura-assets.ts");
  if (!existsSync(typedPath)) {
    issues.push({
      severity: "error",
      code: "ASSET_MANIFEST_DRIFT",
      file: "src/aura-assets.ts",
      line: 1,
      message: `aura.assets.json declares ${manifestKeys.length} asset(s) (${manifestKeys.slice(0, 5).join(", ")}) but src/aura-assets.ts is missing.`,
      fix: "Run `aura3d assets typegen` to generate src/aura-assets.ts."
    });
    return issues;
  }

  const typedText = readFileSync(typedPath, "utf8");
  const missing = manifestKeys.filter((key) => !new RegExp(`(?:["']${key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}["']|\\b${key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")})\\s*:`).test(typedText));
  if (missing.length > 0) {
    issues.push({
      severity: "error",
      code: "ASSET_MANIFEST_DRIFT",
      file: "src/aura-assets.ts",
      line: 1,
      message: `Asset manifest drift: aura.assets.json keys [${missing.join(", ")}] are missing from src/aura-assets.ts.`,
      fix: "Run `aura3d assets typegen` to synchronize src/aura-assets.ts with aura.assets.json."
    });
  }

  return issues;
}

/** Run static and look-lint scene checks on a single file or a project's `src/` tree. */
export function runSceneCheck(options: SceneCheckOptions): SceneCheckReport {
  const projectDir = resolve(options.projectDir);
  let files: string[];
  if (options.file) {
    const abs = resolve(projectDir, options.file);
    if (!existsSync(abs)) {
      return {
        ok: false,
        score: 0,
        filesChecked: 0,
        issues: [{
          severity: "error",
          code: "MISSING_CAMERA_OR_SCENE",
          file: options.file,
          line: 1,
          message: `Target file does not exist: ${abs}`,
          fix: "Pass an existing source file path relative to projectDir."
        }],
        summary: `Target file not found: ${options.file}`
      };
    }
    files = statSync(abs).isDirectory() ? collectSourceFiles(abs) : [abs];
  } else {
    files = collectSourceFiles(projectDir);
  }

  const issues: SceneCheckIssue[] = [];
  for (const file of files) {
    issues.push(...checkFile(file, projectDir));
  }
  issues.push(...checkAssetManifestDrift(projectDir));

  let penalty = 0;
  let errors = 0;
  let warnings = 0;
  let infos = 0;
  for (const issue of issues) {
    if (issue.severity === "error") {
      errors++;
      penalty += 20;
    } else if (issue.severity === "warning") {
      warnings++;
      penalty += 8;
    } else {
      infos++;
      penalty += 2;
    }
  }

  const score = Math.max(0, Math.min(100, 100 - penalty));
  const ok = errors === 0 && score >= 60;
  const summary = issues.length === 0
    ? `PASS (${score}/100): checked ${files.length} file(s), 0 issues found.`
    : `${ok ? "PASS WITH WARNINGS" : "FAIL"} (${score}/100): checked ${files.length} file(s) — ${errors} error(s), ${warnings} warning(s), ${infos} info(s).`;

  return { ok, score, filesChecked: files.length, issues, summary };
}
