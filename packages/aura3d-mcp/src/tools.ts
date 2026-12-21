// The Aura3D MCP tools. Every answer carries the docs bundle version and the installed engine version, and is
// clipped to MAX_ANSWER_CHARS (2,500 tokens at 3.6 chars per token).
import { existsSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { createRequire } from "node:module";
import { getSymbol, findInstalledPackage, publicSubpaths, type SymbolAnswer } from "./dts.js";
import { type DocsKnowledge, type ErrorRow } from "./docs.js";
import { run, runCli, findBin, type RunResult } from "./runner.js";
import { runSceneCheck } from "./critic.js";
import { runMaterialPreview, runScreenshotCompare, SUPPORTED_MATERIAL_PRESETS } from "./threeLights.js";
import { runPlaytest, type PlaytestInputStep } from "./playtest.js";
import { runProfileScene } from "./profiler.js";
import { handleReferenceGridTool } from "./referenceGrid.js";
import { handleCompareTakesTool, type CompareTakeInputSpec } from "./compareTakes.js";
import { STYLE_PACKS, EXPLAINER_CATALOG, LOOK_RECIPES } from "./style-packs.data.js";
import { buildIndex as buildBm25Index, search as bm25Search, tokenize as bm25Tokenize, type Bm25Index } from "./bm25.js";
import { EPISODE_TOOLS } from "./episodeTools.js";

export const MAX_ANSWER_CHARS = 8900;

export interface ToolContext {
  readonly knowledge: DocsKnowledge;
  readonly defaultProjectDir: string;
}

export interface ToolResult {
  readonly text: string;
  readonly isError?: boolean;
}

export interface ToolDef {
  readonly name: string;
  readonly description: string;
  readonly inputSchema: Record<string, unknown>;
  call(args: Record<string, unknown>, ctx: ToolContext): Promise<ToolResult> | ToolResult;
}

const projectDirProp = { type: "string", description: "Project directory containing node_modules/@aura3d/*. Defaults to the server working directory or AURA3D_PROJECT_DIR." };

function str(args: Record<string, unknown>, key: string): string | undefined {
  const value = args[key];
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function projectDirOf(args: Record<string, unknown>, ctx: ToolContext): string {
  return resolve(str(args, "projectDir") ?? process.env.AURA3D_PROJECT_DIR ?? ctx.defaultProjectDir);
}

export function clip(text: string, max = MAX_ANSWER_CHARS): string {
  if (text.length <= max) return text;
  const cut = text.slice(0, max - 80);
  return `${cut.slice(0, cut.lastIndexOf("\n") > max / 2 ? cut.lastIndexOf("\n") : cut.length)}\n... [clipped to stay under 2,500 tokens]`;
}

function stamp(ctx: ToolContext, projectDir: string): string {
  const engine = findInstalledPackage(projectDir, "@aura3d/engine");
  const installed = engine ? `installed @aura3d/engine@${engine.version}` : "no @aura3d/engine installed in the project";
  const mismatch = engine && engine.version !== ctx.knowledge.bundle.docsVersion ? ` (docs describe ${ctx.knowledge.bundle.docsVersion}; where they differ the installed declarations win)` : "";
  return `[aura3d-mcp docs@${ctx.knowledge.bundle.docsVersion} | ${installed}${mismatch}]`;
}

function oneLine(declaration: string, max = 220): string {
  const flat = declaration.replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}

/** First fenced code block (or recipe-source window) that calls `name`, for symbols with no @example. */
function exampleFinder(ctx: ToolContext): (name: string) => string | undefined {
  const esc = (s: string): string => s.replace(/[^A-Za-z0-9_.]/g, "").replace(/\./g, "\\.");
  return (name) => {
    // Prefer the exact dotted call (lights.directional(), app.onFrame(...)), then the head symbol.
    const needles = [...new Set([name, name.split(".")[0]!])].map((n) => new RegExp(`\\b${esc(n)}\\s*[(.<]`));
    const docs = ["api-signatures", "recipes", "agent-quickstart"].flatMap((stem) => ctx.knowledge.bundle.files.filter((f) => f.kind === "doc" && f.path.includes(stem)));
    for (const needle of needles) {
      for (const file of docs) {
        for (const block of file.text.matchAll(/```ts\n([\s\S]*?)```/g)) {
          const body = block[1]!.trim();
          if (needle.test(body) && body.length < 900) return body;
        }
      }
      for (const file of ctx.knowledge.bundle.files) {
        if (file.kind !== "recipe-source") continue;
        const lines = file.text.split("\n");
        const at = lines.findIndex((l) => needle.test(l) && !/^import /.test(l));
        if (at >= 0) return lines.slice(at, at + 5).join("\n").trim();
      }
    }
    return undefined;
  };
}

/** Row of the "Defaults the types do not carry" table in api-signatures.md, e.g. | `lights.point` | intensity 8 |. */
function defaultsFinder(ctx: ToolContext): (name: string) => string | undefined {
  return (name) => {
    const text = ctx.knowledge.file("docs/agents/api-signatures.md");
    if (!text) return undefined;
    const row = text.split("\n").find((l) => l.startsWith(`| \`${name}\` |`) && l.split("|").length === 4);
    return row ? row.split("|")[2]!.trim() : undefined;
  };
}

function formatSymbol(answer: SymbolAnswer, ctx: ToolContext, projectDir: string): string {
  const header = stamp(ctx, projectDir);
  if (!answer.ok) {
    const lines = [header, `get_symbol failed: ${answer.error}`];
    if (answer.suggestions?.length) lines.push(`Did you mean: ${answer.suggestions.join(", ")}`);
    return lines.join("\n");
  }
  const parts = [header, `${answer.kind} ${answer.name} (${answer.package}@${answer.version}, ${answer.entry})`, "", "Signature:", "```ts", answer.declaration ?? "", "```"];
  if (answer.doc) parts.push("", "Doc:", answer.doc);
  if (answer.defaults?.length) parts.push("", `Defaults: ${answer.defaults.join("; ")}`);
  if (answer.example) parts.push("", "Example:", "```ts", answer.example, "```");
  else parts.push("", "Example: none in the declarations or bundled docs; search_docs or get_recipe has working scenes.");
  return parts.join("\n");
}

const getSymbolTool: ToolDef = {
  name: "get_symbol",
  description: "Exact public signature, doc comment, default values and an example for an Aura3D export, read from the INSTALLED @aura3d/* package declarations (version reported in every answer). name may be dotted for a member, e.g. \"AuraApp.onFrame\".",
  inputSchema: {
    type: "object",
    properties: {
      name: { type: "string", description: "Exported symbol, e.g. createAuraApp, lights, camera.orbit, AuraApp.onFrame" },
      subpath: { type: "string", description: "Package subpath such as \"math\" or \"./game\" (must be in the package exports map). Default is the root." },
      package: { type: "string", description: "Package name, default @aura3d/engine. Any installed @aura3d/* package." },
      projectDir: projectDirProp
    },
    required: ["name"]
  },
  call(args, ctx) {
    const name = str(args, "name");
    if (!name) return { text: "get_symbol needs a name, e.g. createAuraApp.", isError: true };
    const projectDir = projectDirOf(args, ctx);
    const answer = getSymbol({ projectDir, name, subpath: str(args, "subpath"), pkg: str(args, "package"), exampleFor: exampleFinder(ctx), defaultsFor: defaultsFinder(ctx) });
    return { text: clip(formatSymbol(answer, ctx, projectDir)), isError: !answer.ok };
  }
};

const searchDocsTool: ToolDef = {
  name: "search_docs",
  description: "BM25 search over the version-stamped Aura3D agent docs bundle (llms.txt, quickstart, recipes, api-signatures, three.js to Aura3D table, error codes). Returns the best passages (each a complete chunk of at most 1,200 characters) with file paths.",
  inputSchema: {
    type: "object",
    properties: { query: { type: "string" }, limit: { type: "number", description: "1 to 8, default 4" }, projectDir: projectDirProp },
    required: ["query"]
  },
  call(args, ctx) {
    const query = str(args, "query");
    if (!query) return { text: "search_docs needs a query.", isError: true };
    const limit = Math.min(8, Math.max(1, Math.floor(Number(args.limit ?? 4)) || 4));
    const hits = ctx.knowledge.query(query, ["doc", "recipe-doc", "sig", "gotcha"], limit);
    const header = stamp(ctx, projectDirOf(args, ctx));
    if (!hits.length) return { text: `${header}\nNo match for "${query}". Try API names such as instances, material.custom, sky, camera.orbit, group, setUniform.` };
    // Whole chunks only: add hits while they fit the answer budget, so no fact is clipped away.
    const body: string[] = [];
    let used = header.length + 40;
    for (const { chunk, score } of hits) {
      const entry = `#${body.length + 1} [${chunk.path} :: ${chunk.title}] score ${score.toFixed(1)}\n${chunk.text}`;
      if (body.length && used + entry.length > MAX_ANSWER_CHARS) break;
      body.push(entry);
      used += entry.length + 2;
    }
    return { text: clip(`${header}\n\n${body.join("\n\n")}`) };
  }
};

function importedNames(source: string): string[] {
  const names = new Set<string>();
  for (const m of source.matchAll(/import\s+(?:type\s+)?\{([^}]*)\}\s+from\s+["']@aura3d\/engine["']/g)) {
    for (const part of m[1]!.split(",")) {
      const n = part.replace(/^\s*type\s+/, "").split(/\s+as\s+/)[0]!.trim();
      if (n && /^[A-Za-z_]\w*$/.test(n)) names.add(n);
    }
  }
  return [...names];
}

const getRecipeTool: ToolDef = {
  name: "get_recipe",
  description: "Best working Aura3D scene source for a task description (for example \"forest of 10000 instanced trees\" or \"water with a custom shader\"), plus one-line signatures of the engine exports it uses, read from the installed package.",
  inputSchema: {
    type: "object",
    properties: { task: { type: "string", description: "What you want to build, in plain words" }, projectDir: projectDirProp },
    required: ["task"]
  },
  call(args, ctx) {
    const task = str(args, "task");
    if (!task) return { text: "get_recipe needs a task description.", isError: true };
    const projectDir = projectDirOf(args, ctx);
    const header = stamp(ctx, projectDir);
    const recipe = ctx.knowledge.query(task, ["recipe"], 1)[0];
    const doc = ctx.knowledge.query(task, ["recipe-doc"], 1)[0];
    if (!recipe && !doc) return { text: `${header}\nNo recipe matches "${task}". Use search_docs with API names.` };
    const parts = [header];
    let source = "";
    if (recipe) {
      source = recipe.chunk.text;
      parts.push(`Working source [${recipe.chunk.path}] (copy and adapt):`, "```ts", clip(source, 4400), "```");
    }
    const names = importedNames(source).slice(0, 10);
    if (names.length) {
      const sigs: string[] = [];
      for (const name of names) {
        const answer = getSymbol({ projectDir, name });
        if (answer.ok && answer.declaration) sigs.push(`- ${oneLine(answer.declaration)}`);
      }
      if (sigs.length) parts.push("", `Signatures (installed ${findInstalledPackage(projectDir, "@aura3d/engine")?.version ?? "n/a"}):`, ...sigs);
      else parts.push("", `Imports used: ${names.join(", ")} (install @aura3d/engine in the project to see signatures here).`);
    }
    if (doc && (!recipe || doc.chunk.text.slice(0, 80) !== source.slice(0, 80))) parts.push("", `Related recipe notes [${doc.chunk.path} :: ${doc.chunk.title}]:`, clip(doc.chunk.text, 1500));
    return { text: clip(parts.join("\n")) };
  }
};

async function loadCreateAura3d(projectDir: string): Promise<Record<string, unknown> | undefined> {
  const pkg = findInstalledPackage(projectDir, "create-aura3d");
  if (!pkg) return undefined;
  try {
    const req = createRequire(join(pkg.dir, "package.json"));
    const entry = (() => {
      try {
        return req.resolve(pkg.dir);
      } catch {
        return join(pkg.dir, "dist", "index.js");
      }
    })();
    if (!existsSync(entry)) return undefined;
    return (await import(pathToFileURL(entry).href)) as Record<string, unknown>;
  } catch {
    return undefined;
  }
}

const scaffoldTool: ToolDef = {
  name: "scaffold",
  description: "Create a new Aura3D project from a template using create-aura3d (also writes llms.txt and the Aura3D agent skills). Uses the installed create-aura3d when present, otherwise `npx create-aura3d`. Does not install dependencies.",
  inputSchema: {
    type: "object",
    properties: {
      template: { type: "string", description: "Template name, e.g. mini-game, product-viewer, racing-starter" },
      dir: { type: "string", description: "Target directory (relative to projectDir), default aura3d-app" },
      agent: { type: "string", enum: ["claude", "cursor", "copilot", "generic", "all"] },
      projectDir: projectDirProp
    },
    required: ["template"]
  },
  async call(args, ctx) {
    const template = str(args, "template");
    if (!template) return { text: "scaffold needs a template.", isError: true };
    const projectDir = projectDirOf(args, ctx);
    const targetDir = resolve(projectDir, str(args, "dir") ?? "aura3d-app");
    const agent = str(args, "agent") ?? "all";
    if (existsSync(targetDir) && readdirSync(targetDir).length > 0) return { text: JSON.stringify({ ok: false, version: stamp(ctx, projectDir), error: `${targetDir} exists and is not empty.` }, null, 2), isError: true };
    const mod = await loadCreateAura3d(projectDir);
    if (mod && typeof mod.createA3DProject === "function") {
      const templates = (mod.CREATE_AURA3D_TEMPLATES as readonly string[] | undefined) ?? [];
      const resolver = mod.resolveTemplateAlias as ((name: string) => { template: string } | null) | undefined;
      const resolved = resolver ? resolver(template)?.template : templates.includes(template) ? template : undefined;
      if (!resolved) return { text: JSON.stringify({ ok: false, version: stamp(ctx, projectDir), error: `Unknown template "${template}".`, templates }, null, 2), isError: true };
      const result = (mod.createA3DProject as (o: Record<string, unknown>) => { files?: string[]; missingAssets?: unknown[] })({ targetDir, template: resolved, agent, skills: "core" });
      const files = result.files ?? [];
      return { text: clip(JSON.stringify({ ok: true, version: stamp(ctx, projectDir), via: "installed create-aura3d", template: resolved, targetDir, fileCount: files.length, files: files.slice(0, 40), missingAssets: result.missingAssets?.length ?? 0, next: [`cd ${targetDir}`, "npm install", "npm run dev"] }, null, 2)) };
    }
    if (process.env.AURA3D_MCP_NO_NPX === "1") return { text: JSON.stringify({ ok: false, version: stamp(ctx, projectDir), error: "create-aura3d is not installed and npx fallback is disabled." }), isError: true };
    const result = await run("npx", ["--yes", "create-aura3d@latest", targetDir, "--template", template, "--agent", agent], { cwd: projectDir, timeoutMs: 300_000 });
    return { text: clip(JSON.stringify({ ok: result.ok, version: stamp(ctx, projectDir), via: "npx create-aura3d@latest", template, targetDir, stdout: result.stdout.slice(-1500), stderr: result.stderr.slice(-1500) }, null, 2)), isError: !result.ok };
  }
};

function cliText(result: RunResult, extra: Record<string, unknown> = {}): ToolResult {
  const body: Record<string, unknown> = { ok: result.ok, exitCode: result.exitCode, command: result.command, ...extra };
  if (result.json !== undefined) body.result = result.json;
  else {
    body.stdout = result.stdout.slice(0, 3500);
    if (result.stderr) body.stderr = result.stderr.slice(0, 1200);
  }
  if (result.error) body.error = result.error;
  if (result.timedOut) body.timedOut = true;
  return { text: clip(JSON.stringify(body, null, 1)), isError: !result.ok && !result.json };
}

/** Compact report for big JSON results: keep the verdict fields first, then as much of the rest as fits. */
function compactJson(result: RunResult): RunResult {
  const json = result.json as Record<string, unknown> | undefined;
  if (!json || typeof json !== "object" || JSON.stringify(json).length < 6000) return result;
  const keep: Record<string, unknown> = {};
  for (const key of ["ok", "failures", "warnings", "messages", "errors", "summary", "candidates", "asset", "assets", "chosen"]) if (key in json) keep[key] = json[key];
  keep.truncated = `full result had ${Object.keys(json).length} keys; showing verdict fields`;
  return { ...result, json: keep };
}

const assetsResolveTool: ToolDef = {
  name: "assets_resolve",
  description: "Resolve a plain-language asset need (\"robot\", \"oak tree\") to a licence-clear admitted model with `aura3d assets resolve --json`. Returns structured candidates and the typed asset name to use as model(assets.<name>). Default is a dry run; never invent asset paths.",
  inputSchema: {
    type: "object",
    properties: { need: { type: "string" }, name: { type: "string", description: "Typed asset key to create, e.g. robot" }, role: { type: "string", enum: ["hero", "prop", "background", "character", "texture", "hdri"] }, dryRun: { type: "boolean", description: "Default true: show what would be admitted without writing" }, projectDir: projectDirProp },
    required: ["need"]
  },
  async call(args, ctx) {
    const need = str(args, "need");
    if (!need) return { text: "assets_resolve needs a need.", isError: true };
    const projectDir = projectDirOf(args, ctx);
    const cli = ["assets", "resolve", need, "--json"];
    const name = str(args, "name");
    const role = str(args, "role");
    if (name) cli.push("--name", name);
    if (role) cli.push("--role", role);
    if (args.dryRun !== false) cli.push("--dry-run");
    return cliText(compactJson(await runCli(projectDir, cli, 180_000)), { version: stamp(ctx, projectDir) });
  }
};

const assetsInspectTool: ToolDef = {
  name: "assets_inspect",
  description: "Inspect a local GLB/glTF with `aura3d assets inspect`: bounds, triangle and material counts, textures, optional animation/skeleton/morph/licence detail, as structured JSON.",
  inputSchema: {
    type: "object",
    properties: { file: { type: "string", description: "Path to the model, relative to projectDir" }, animation: { type: "boolean" }, skeleton: { type: "boolean" }, morphs: { type: "boolean" }, license: { type: "boolean" }, projectDir: projectDirProp },
    required: ["file"]
  },
  async call(args, ctx) {
    const file = str(args, "file");
    if (!file) return { text: "assets_inspect needs a file.", isError: true };
    const projectDir = projectDirOf(args, ctx);
    const abs = resolve(projectDir, file);
    if (!existsSync(abs)) return { text: JSON.stringify({ ok: false, version: stamp(ctx, projectDir), error: `${abs} does not exist.` }), isError: true };
    const cli = ["assets", "inspect", abs];
    for (const flag of ["animation", "skeleton", "morphs", "license"]) if (args[flag] === true) cli.push(`--${flag}`);
    return cliText(compactJson(await runCli(projectDir, cli, 120_000)), { version: stamp(ctx, projectDir) });
  }
};

const checkDeployTool: ToolDef = {
  name: "check_deploy",
  description: "Run `aura3d check-deploy --dist <dir>` against a built site and return ok, failures and warnings as structured JSON. Build first (npm run build).",
  inputSchema: {
    type: "object",
    properties: { dist: { type: "string", description: "Built output directory, default dist" }, release: { type: "boolean" }, projectDir: projectDirProp },
    required: []
  },
  async call(args, ctx) {
    const projectDir = projectDirOf(args, ctx);
    const dist = str(args, "dist") ?? "dist";
    if (!existsSync(resolve(projectDir, dist))) return { text: JSON.stringify({ ok: false, version: stamp(ctx, projectDir), error: `${resolve(projectDir, dist)} does not exist. Run the build first (npm run build).` }), isError: true };
    const cli = ["check-deploy", "--dist", dist];
    if (args.release === true) cli.push("--release");
    return cliText(compactJson(await runCli(projectDir, cli, 180_000)), { version: stamp(ctx, projectDir) });
  }
};

export function lookupError(rows: readonly ErrorRow[], input: string): { row?: ErrorRow; others: ErrorRow[] } {
  const wanted = input.trim();
  const lower = wanted.toLowerCase();
  const exact = rows.find((r) => r.code.toLowerCase() === lower);
  if (exact) return { row: exact, others: [] };
  const inside = rows.filter((r) => lower.includes(r.code.toLowerCase()));
  if (inside.length) return { row: inside.sort((a, b) => b.code.length - a.code.length)[0], others: inside.slice(1) };
  const partial = rows.filter((r) => r.code.toLowerCase().includes(lower) || (lower.length > 5 && r.cause.toLowerCase().includes(lower)));
  return { row: partial[0], others: partial.slice(1, 6) };
}

const explainErrorTool: ToolDef = {
  name: "explain_error",
  description: "Explain an Aura3D error or warning code (RENDERER_MOUNT_FAILED, any *_DEGRADED code, CONTACT_SHADOW_PARTIAL, KTX2_CSP_BLOCKED, CAMERA_INFINITE_FAR_UNSUPPORTED, DEPTH_POSTPROCESS_UNSUPPORTED, AssetIntegrityError, runtime error codes) with cause and fix. You may paste the whole console line.",
  inputSchema: { type: "object", properties: { code: { type: "string" }, projectDir: projectDirProp }, required: ["code"] },
  call(args, ctx) {
    const code = str(args, "code");
    if (!code) return { text: "explain_error needs a code or the error text.", isError: true };
    const header = stamp(ctx, projectDirOf(args, ctx));
    const { row, others } = lookupError(ctx.knowledge.errors, code);
    if (!row) return { text: `${header}\nNo entry for "${code.slice(0, 80)}". Known codes: ${ctx.knowledge.errors.map((r) => r.code).join(", ")}`, isError: true };
    const lines = [header, `${row.code} (${row.kind})`, `Cause: ${row.cause}`, `Fix: ${row.fix}`];
    if (others.length) lines.push(`Also mentioned: ${others.map((r) => r.code).join(", ")}`);
    return { text: clip(lines.join("\n")) };
  }
};

const sceneCheckTool: ToolDef = {
  name: "scene_check",
  description: "Static and look-lint scene critic before opening Chrome. Scans a file or project src/ for Three.js runtime imports, invented asset URLs, lighting blowout risk (exposure/envMapIntensity/bloom), dark scene risk, missing dispose(), asset manifest drift, and silent-noop primitive options. Returns { ok, score, filesChecked, issues, summary }.",
  inputSchema: {
    type: "object",
    properties: {
      file: { type: "string", description: "Optional source file or subdirectory relative to projectDir. Defaults to scanning src/." },
      projectDir: projectDirProp
    },
    required: []
  },
  call(args, ctx) {
    const projectDir = projectDirOf(args, ctx);
    const report = runSceneCheck({ projectDir, file: str(args, "file") });
    return {
      text: clip(JSON.stringify({ version: stamp(ctx, projectDir), ...report }, null, 2)),
      isError: !report.ok && report.filesChecked === 0
    };
  }
};

const materialPreviewTool: ToolDef = {
  name: "material_preview",
  description: "Three Lights Check: renders an Aura3D material preset, custom PBR JSON, or live URL/dist under 3 standard lighting rigs (afternoon-sun, backlight, dusk) in headless Chrome WebGPU, decodes the PNGs, and returns luminance/clipping/dynamic-range metrics plus actionable blowout/crushed-black fixes.",
  inputSchema: {
    type: "object",
    properties: {
      material: {
        description: `Aura3D material preset name (${SUPPORTED_MATERIAL_PRESETS.slice(0, 19).join(", ")}, ...) OR custom material JSON object/string ({ color, roughness, metalness, clearcoat, clearcoatRoughness, emissive, envMapIntensity, transmission, ior }).`
      },
      url: { type: "string", description: "Optional live scene URL to capture under 3 viewpoints instead of the standalone material studio." },
      dist: { type: "string", description: "Optional built dist/ directory relative to projectDir to serve and capture." },
      route: { type: "string", description: "Optional route path when serving dist/ or url (default /)." },
      outDir: { type: "string", description: "Output directory for afternoon-sun.png, backlight.png, dusk.png." },
      width: { type: "number", description: "Viewport width in pixels (default 960)." },
      height: { type: "number", description: "Viewport height in pixels (default 600)." },
      projectDir: projectDirProp
    },
    required: []
  },
  async call(args, ctx) {
    const projectDir = projectDirOf(args, ctx);
    const rawMat = args.material;
    const mat =
      typeof rawMat === "string" || (rawMat && typeof rawMat === "object" && !Array.isArray(rawMat))
        ? (rawMat as string | Record<string, unknown>)
        : undefined;
    const report = await runMaterialPreview({
      material: mat,
      url: str(args, "url"),
      dist: str(args, "dist"),
      route: str(args, "route"),
      outDir: str(args, "outDir"),
      width: typeof args.width === "number" ? args.width : undefined,
      height: typeof args.height === "number" ? args.height : undefined,
      projectDir
    });
    return {
      text: clip(JSON.stringify({ version: stamp(ctx, projectDir), ...report }, null, 2)),
      isError: Boolean(report.error)
    };
  }
};

const screenshotCompareTool: ToolDef = {
  name: "screenshot_compare",
  description: "Captures 3 viewpoints (or 1 frame with single: true) from a live URL or built dist/ in headless Chrome WebGPU, and compares against baselineDir or baselinePng with pixel-level RMSE, MAE, % changed pixels, luminance delta, and clipping regression checks.",
  inputSchema: {
    type: "object",
    properties: {
      url: { type: "string", description: "Live URL to capture." },
      dist: { type: "string", description: "Built dist directory relative to projectDir (default dist if url omitted)." },
      route: { type: "string", description: "Route path (default /)." },
      baselineDir: { type: "string", description: "Directory of baseline PNGs matching shot names." },
      baselinePng: { type: "string", description: "Single baseline PNG path to diff against the first shot." },
      outDir: { type: "string", description: "Output directory for captured PNGs." },
      single: { type: "boolean", description: "Capture only a single frame instead of 3 viewpoints." },
      width: { type: "number", description: "Viewport width (default 1280)." },
      height: { type: "number", description: "Viewport height (default 720)." },
      projectDir: projectDirProp
    },
    required: []
  },
  async call(args, ctx) {
    const projectDir = projectDirOf(args, ctx);
    const report = await runScreenshotCompare({
      url: str(args, "url"),
      dist: str(args, "dist"),
      route: str(args, "route"),
      baselineDir: str(args, "baselineDir"),
      baselinePng: str(args, "baselinePng"),
      outDir: str(args, "outDir"),
      single: args.single === true,
      width: typeof args.width === "number" ? args.width : undefined,
      height: typeof args.height === "number" ? args.height : undefined,
      projectDir
    });
    return {
      text: clip(JSON.stringify({ version: stamp(ctx, projectDir), ...report }, null, 2)),
      isError: Boolean(report.error)
    };
  }
};

const playtestTool: ToolDef = {
  name: "playtest",
  description: "Boots a live URL or built dist/ route in headless Chrome WebGPU, checks console/page/HTTP errors and canvas rendering, captures before/after screenshots, replays scripted or default keyboard/pointer inputs, computes pixel diff to detect deadControls or softLock, and inspects __AURA3D_GAME__, __auraShowcase, and Web Audio state.",
  inputSchema: {
    type: "object",
    properties: {
      url: { type: "string", description: "Live URL to playtest." },
      dist: { type: "string", description: "Built dist directory relative to projectDir (served automatically on ephemeral localhost port)." },
      route: { type: "string", description: "Route path (default /)." },
      inputs: {
        type: "array",
        description: "Optional scripted input steps [{ key?, action?, x?, y?, startMs?, durationMs? }]. Defaults to focus click + ArrowRight/KeyD/Space/ArrowLeft/drag probe.",
        items: { type: "object" }
      },
      durationMs: { type: "number", description: "Maximum playtest input replay duration in ms (default 5000)." },
      checkAudio: { type: "boolean", description: "If true, fail verdict when Web Audio stays silent/suspended after user gesture." },
      screenshotOut: { type: "string", description: "Directory to save before.png and after.png." },
      projectDir: projectDirProp
    },
    required: []
  },
  async call(args, ctx) {
    const projectDir = projectDirOf(args, ctx);
    const inputs = Array.isArray(args.inputs) ? (args.inputs as PlaytestInputStep[]) : undefined;
    const report = await runPlaytest({
      url: str(args, "url"),
      dist: str(args, "dist"),
      route: str(args, "route"),
      inputs,
      durationMs: typeof args.durationMs === "number" ? args.durationMs : undefined,
      checkAudio: args.checkAudio === true,
      screenshotOut: str(args, "screenshotOut"),
      projectDir
    });
    return {
      text: clip(JSON.stringify({ version: stamp(ctx, projectDir), ...report }, null, 2)),
      isError: Boolean(report.error)
    };
  }
};

const profileSceneTool: ToolDef = {
  name: "profile_scene",
  description: "Profiles a live URL or built dist/ route in headless Chrome WebGPU: samples 60+ rAF frame deltas (p50Ms, p95Ms, p99Ms, fps), reads Aura3D diagnostics (drawCalls, triangles, backend, dpr, canvasPixels, programs, textures, postPasses, memoryMb), and returns a ranked hotspot list sorted by estimatedSavingsMs.",
  inputSchema: {
    type: "object",
    properties: {
      url: { type: "string", description: "Live URL to profile." },
      dist: { type: "string", description: "Built dist directory relative to projectDir." },
      route: { type: "string", description: "Route path (default /)." },
      durationMs: { type: "number", description: "Sampling duration in ms (default 2000)." },
      targetFps: { type: "number", description: "Target frame rate budget (default 60)." },
      projectDir: projectDirProp
    },
    required: []
  },
  async call(args, ctx) {
    const projectDir = projectDirOf(args, ctx);
    const report = await runProfileScene({
      url: str(args, "url"),
      dist: str(args, "dist"),
      route: str(args, "route"),
      durationMs: typeof args.durationMs === "number" ? args.durationMs : undefined,
      targetFps: typeof args.targetFps === "number" ? args.targetFps : undefined,
      projectDir
    });
    return {
      text: clip(JSON.stringify({ version: stamp(ctx, projectDir), ...report }, null, 2)),
      isError: Boolean(report.error)
    };
  }
};

const assetsGenerateTool: ToolDef = {
  name: "assets_generate",
  description: "Wrap `aura3d assets generate <prompt> --name <name> --json` to preview cost or generate and admit a 3D GLB asset. Defaults to dryRun: true so agents preview cost before spending; pass dryRun: false explicitly to submit.",
  inputSchema: {
    type: "object",
    properties: {
      prompt: { type: "string", description: "Prompt describing the 3D asset to generate." },
      name: { type: "string", description: "Typed asset key to create (used as model(assets.<name>))." },
      kind: { type: "string", enum: ["object", "character", "creature", "vehicle"], description: "Asset kind for sizing/rigging defaults." },
      role: { type: "string", description: "Asset role (hero, vehicle, character, prop, background)." },
      rig: { type: "boolean", description: "Generate a rigged humanoid/creature GLB." },
      size: { type: "string", description: "Target physical dimension, e.g. height=1.8 or length=4." },
      style: { type: "string", description: "Optional art style hint." },
      outDir: { type: "string", description: "Output directory (default assets/idol)." },
      dryRun: { type: "boolean", description: "Default true: print cost estimate and plan without submitting or spending." },
      projectDir: projectDirProp
    },
    required: ["prompt", "name"]
  },
  async call(args, ctx) {
    const prompt = str(args, "prompt");
    const name = str(args, "name");
    if (!prompt || !name) return { text: "assets_generate needs both `prompt` and `name`.", isError: true };
    const projectDir = projectDirOf(args, ctx);
    const cli = ["assets", "generate", prompt, "--name", name, "--json"];
    const kind = str(args, "kind");
    const role = str(args, "role");
    const size = str(args, "size");
    const style = str(args, "style");
    const outDir = str(args, "outDir");
    if (kind) cli.push("--kind", kind);
    if (role) cli.push("--role", role);
    if (args.rig === true) cli.push("--rig");
    if (size) cli.push("--size", size);
    if (style) cli.push("--style", style);
    if (outDir) cli.push("--out-dir", outDir);
    if (args.dryRun !== false) cli.push("--dry-run");
    return cliText(compactJson(await runCli(projectDir, cli, 240_000)), { version: stamp(ctx, projectDir) });
  }
};

const referenceGridTool: ToolDef = {
  name: "reference_grid",
  description: "Overlay calibrated X/Y/Z metric grid lines, tick labels, optional perspective vanishing guides, and silhouette proportion bounds onto a reference PNG or blueprint canvas for proportion-locked 3D code authoring.",
  inputSchema: {
    type: "object",
    properties: {
      imagePath: { type: "string", description: "Optional PNG image path relative to projectDir. When omitted, synthesizes a calibrated blueprint canvas." },
      width: { type: "number", description: "Canvas width in pixels when imagePath is omitted (default 960)." },
      height: { type: "number", description: "Canvas height in pixels when imagePath is omitted (default 600)." },
      axisExtentsMeters: {
        type: "array",
        description: "Physical metric extents [widthMeters, heightMeters] or [xMeters, yMeters, zMeters].",
        items: { type: "number" }
      },
      divisions: { type: "number", description: "Grid divisions per axis in [2, 64] (default 10)." },
      perspectiveVanishing: {
        type: "array",
        description: "Optional vanishing point [x, y] in normalized [0, 1] or pixel coordinates.",
        items: { type: "number" }
      },
      outPngPath: { type: "string", description: "Optional output path to write the overlaid PNG." },
      outSvgPath: { type: "string", description: "Optional output path to write the calibrated SVG overlay." },
      projectDir: projectDirProp
    },
    required: ["axisExtentsMeters"]
  },
  call(args, ctx) {
    const projectDir = projectDirOf(args, ctx);
    try {
      const report = handleReferenceGridTool(args, projectDir);
      return { text: clip(JSON.stringify({ version: stamp(ctx, projectDir), ...report }, null, 2)) };
    } catch (error) {
      return {
        text: clip(JSON.stringify({ ok: false, version: stamp(ctx, projectDir), error: (error as Error).message }, null, 2)),
        isError: true
      };
    }
  }
};

const compareTakesTool: ToolDef = {
  name: "compare_takes",
  description: "Multi-take director comparison tool returning a side-by-side contact sheet manifest, frame-time telemetry deltas, and perceptual luminance/pixel diff metrics across named camera takes.",
  inputSchema: {
    type: "object",
    properties: {
      url: { type: "string", description: "Optional scene URL where takes are hosted." },
      takes: {
        type: "array",
        description: "At least 2 take names or take telemetry/image objects [{ name, pngPath?, frameTimeMs?, drawCalls?, triangles?, lightingOverride?, weatherOverride? }].",
        items: {}
      },
      frameTimes: {
        type: "array",
        description: "Optional sample timestamps in seconds (default [0]).",
        items: { type: "number" }
      },
      captureClips: { type: "boolean", description: "Record clip capture metadata alongside stills (default false)." },
      outContactSheetPath: { type: "string", description: "Optional output PNG path for the side-by-side stitched contact sheet." },
      projectDir: projectDirProp
    },
    required: ["takes"]
  },
  call(args, ctx) {
    const projectDir = projectDirOf(args, ctx);
    try {
      const takes = Array.isArray(args.takes) ? (args.takes as CompareTakeInputSpec[]) : [];
      const frameTimes = Array.isArray(args.frameTimes) ? (args.frameTimes as number[]) : undefined;
      const report = handleCompareTakesTool({
        url: str(args, "url"),
        takes,
        frameTimes,
        captureClips: args.captureClips === true,
        outContactSheetPath: str(args, "outContactSheetPath"),
        projectDir
      });
      return { text: clip(JSON.stringify({ version: stamp(ctx, projectDir), ...report }, null, 2)) };
    } catch (error) {
      return {
        text: clip(JSON.stringify({ ok: false, version: stamp(ctx, projectDir), error: (error as Error).message }, null, 2)),
        isError: true
      };
    }
  }
};

type StylePackRow = Record<string, unknown> & { id?: string; title?: string; tagline?: string; category?: string; supports?: unknown };

const animationStylePacksListTool: ToolDef = {
  name: "animation_style_packs_list",
  description: "List the Animation Studio ExplainerMotion style packs (original explainer looks: set, post pass, palette, captions, transitions, score bed, Foley map). Apply one with `aura3d animation scene style apply <id>`.",
  inputSchema: {
    type: "object",
    properties: {
      category: { type: "string", description: "Filter: product, shorts, science, documentary, history, data, engineering, storybook" },
      query: { type: "string", description: "Case-insensitive text filter over id, title and tagline" }
    }
  },
  call(args) {
    const category = str(args, "category")?.toLowerCase();
    const query = str(args, "query")?.toLowerCase();
    const categories = [...new Set((STYLE_PACKS as readonly StylePackRow[]).map((p) => String(p.category).toLowerCase()))].sort();
    if (args.category !== undefined && (!category || !categories.includes(category))) {
      return { text: `Unknown category ${JSON.stringify(args.category)}. Available: ${categories.join(", ")}`, isError: true };
    }
    if (args.query !== undefined && typeof args.query !== "string") return { text: "query must be a string.", isError: true };
    const rows = (STYLE_PACKS as readonly StylePackRow[])
      .filter((p) => !category || String(p.category).toLowerCase() === category)
      .filter((p) => !query || `${p.id} ${p.title} ${p.tagline}`.toLowerCase().includes(query))
      .map((p) => ({ id: p.id, title: p.title, tagline: p.tagline, category: p.category, supports: p.supports }));
    return { text: clip(JSON.stringify({ count: rows.length, packs: rows }, null, 2)) };
  }
};

const animationStylePackGetTool: ToolDef = {
  name: "animation_style_pack_get",
  description: "Full ExplainerMotion style pack JSON (palette, typography, set/look, camera grammar, editorial presets, 3D explainer kinds, audio bed + Foley map, 6-beat shot grammar, rules, thumbnail layouts).",
  inputSchema: { type: "object", properties: { id: { type: "string", description: "Style pack id, e.g. editorial-relief-map" } }, required: ["id"] },
  call(args) {
    const id = str(args, "id")?.toLowerCase();
    const pack = (STYLE_PACKS as readonly StylePackRow[]).find((p) => p.id === id);
    if (!pack) {
      const ids = (STYLE_PACKS as readonly StylePackRow[]).map((p) => p.id).join(", ");
      return { text: `Unknown style pack "${id ?? ""}". Available: ${ids}`, isError: true };
    }
    return { text: clip(JSON.stringify(pack, null, 2)) };
  }
};

const animationExplainerCatalogTool: ToolDef = {
  name: "animation_explainer_catalog",
  description: "Catalog of Animation Studio ExplainerMotion building blocks: explainer overlay kinds and the data payload types each accepts, 3D explainer beat kinds, procedural Foley SFX ids, score beds, caption presets, transitions, Foley triggers, thumbnail layouts and the scene CLI verbs.",
  inputSchema: { type: "object", properties: {} },
  call() {
    return { text: clip(JSON.stringify(EXPLAINER_CATALOG, null, 2)) };
  }
};

type LookRecipeRow = Record<string, unknown> & {
  id: string; title: string; family: string; camera: string; movement: string; light: string;
  tags: readonly string[]; signature: string; mechanism: string; apply: Record<string, unknown>;
};

const LOOK_FACETS = {
  family: ["optics", "cinematography", "graphic", "painterly", "material", "nature", "architecture", "science", "sculpture", "print", "textile", "surreal"],
  light: ["day", "golden", "overcast", "night", "studio", "practical", "underwater", "space"],
  camera: ["locked", "push-in", "pull-back", "track", "follow", "orbit", "overhead", "tilt", "crane"]
} as const;

let lookIndex: Bm25Index | undefined;
/** BM25 over title (head ×2), signature, tags ×2, mechanism and facets — the same fields `aura3d looks find` ranks. */
function lookRecipeIndex(): Bm25Index {
  lookIndex ??= buildBm25Index(LOOK_RECIPES.map(({ recipe }) => {
    const r = recipe as LookRecipeRow;
    const tags = r.tags.join(" ");
    return { path: r.id, title: r.title, kind: "recipe" as const, text: `${r.signature} ${tags} ${tags} ${r.mechanism} ${r.family} ${r.camera} ${r.movement} ${r.light}` };
  }));
  return lookIndex;
}

const animationLookRecipesFindTool: ToolDef = {
  name: "animation_look_recipes_find",
  description: "Find look recipes (aura3d.look-recipe/1.0) for a visual brief: BM25 over title, signature, tags, mechanism and facets across the standalone engine-look recipes and every ExplainerMotion style pack's recipe. Returns up to 3 (or `limit`) with matched terms. Same search as `aura3d looks find`; apply with `aura3d looks apply <id>`.",
  inputSchema: {
    type: "object",
    properties: {
      brief: { type: "string", description: "What the shot should look like, e.g. \"rain soaked neon reflections\"" },
      family: { type: "string", enum: [...LOOK_FACETS.family] },
      light: { type: "string", enum: [...LOOK_FACETS.light] },
      camera: { type: "string", enum: [...LOOK_FACETS.camera] },
      simple: { type: "boolean", description: "Prefer recipes that apply the fewest mechanisms" },
      limit: { type: "number", description: "1..10, default 3" }
    },
    required: ["brief"]
  },
  call(args) {
    const brief = str(args, "brief");
    if (!brief) return { text: "brief is required (a short description of the look).", isError: true };
    const filters: Partial<Record<keyof typeof LOOK_FACETS, string>> = {};
    for (const key of Object.keys(LOOK_FACETS) as (keyof typeof LOOK_FACETS)[]) {
      if (args[key] === undefined) continue;
      const value = str(args, key);
      if (!value || !(LOOK_FACETS[key] as readonly string[]).includes(value)) {
        return { text: `Unknown ${key} ${JSON.stringify(args[key])}. Available: ${LOOK_FACETS[key].join(", ")}`, isError: true };
      }
      filters[key] = value;
    }
    const limit = args.limit === undefined ? 3 : Number(args.limit);
    if (!Number.isInteger(limit) || limit < 1 || limit > 10) return { text: "limit must be an integer 1..10.", isError: true };
    const query = new Set(bm25Tokenize(brief));
    const hits = bm25Search(lookRecipeIndex(), brief, ["recipe"], LOOK_RECIPES.length)
      .map((hit) => ({ hit, row: LOOK_RECIPES.find(({ recipe }) => recipe.id === hit.chunk.path)! }))
      .filter(({ row }) => (Object.keys(filters) as (keyof typeof LOOK_FACETS)[]).every((key) => (row.recipe as LookRecipeRow)[key] === filters[key]));
    const pool = args.simple === true
      ? hits.slice(0, 10)
        .map((h, rank) => ({ h, rank, terms: [...h.hit.chunk.tf.keys()].filter((t) => query.has(t)).length, n: Object.keys((h.row.recipe as LookRecipeRow).apply).length }))
        .sort((a, b) => b.terms - a.terms || a.n - b.n || a.rank - b.rank)
        .map((x) => x.h)
      : hits;
    const results = pool.slice(0, limit).map(({ hit, row }) => {
      const r = row.recipe as LookRecipeRow;
      const matched = [...hit.chunk.tf.keys()].filter((t) => query.has(t));
      return {
        id: r.id, title: r.title, source: row.source, ...(row.packId ? { packId: row.packId } : {}),
        family: r.family, camera: r.camera, movement: r.movement, light: r.light,
        score: Math.round(hit.score * 1000) / 1000, mechanisms: Object.keys(r.apply).length,
        matched, reason: `matched ${matched.join(", ")}`, signature: r.signature, apply: r.apply
      };
    });
    return { text: clip(JSON.stringify({ brief, total: LOOK_RECIPES.length, count: results.length, results }, null, 2)) };
  }
};

const animationLookRecipeGetTool: ToolDef = {
  name: "animation_look_recipe_get",
  description: "Full look recipe JSON: signature, mechanism, motion risk, check, build (form/surface/optics/timing), matched control overrides, transfer notes, engine entry points and the apply block. Same as `aura3d looks show <id>`.",
  inputSchema: { type: "object", properties: { id: { type: "string", description: "Look recipe id, e.g. rain-slick-pavement or noir-dossier-look" } }, required: ["id"] },
  call(args) {
    const id = str(args, "id")?.toLowerCase();
    const row = LOOK_RECIPES.find(({ recipe }) => recipe.id === id);
    if (!row) {
      return { text: `Unknown look recipe "${id ?? ""}". Find one with animation_look_recipes_find. Available: ${LOOK_RECIPES.map(({ recipe }) => recipe.id).join(", ")}`, isError: true };
    }
    return { text: clip(JSON.stringify({ source: row.source, ...(row.packId ? { packId: row.packId } : {}), recipe: row.recipe }, null, 2)) };
  }
};

export const TOOL_ALIASES: Readonly<Record<string, string>> = {
  "aura.scene.check": "scene_check",
  "aura.playtest": "playtest",
  "aura.screenshot.compare": "screenshot_compare",
  "aura.material.preview": "material_preview",
  "aura.profile": "profile_scene",
  "aura.assets.resolve": "assets_resolve",
  "aura.assets.generate": "assets_generate",
  "aura.deploy.check": "check_deploy"
};

export function resolveToolName(name: string): string {
  return TOOL_ALIASES[name] ?? name;
}

export const TOOLS: readonly ToolDef[] = [
  getSymbolTool,
  searchDocsTool,
  getRecipeTool,
  scaffoldTool,
  assetsResolveTool,
  assetsInspectTool,
  checkDeployTool,
  explainErrorTool,
  sceneCheckTool,
  materialPreviewTool,
  screenshotCompareTool,
  playtestTool,
  profileSceneTool,
  assetsGenerateTool,
  referenceGridTool,
  compareTakesTool,
  animationStylePacksListTool,
  animationStylePackGetTool,
  animationExplainerCatalogTool,
  animationLookRecipesFindTool,
  animationLookRecipeGetTool,
  ...EPISODE_TOOLS
];

export interface ResourceDef {
  readonly uri: string;
  readonly name: string;
  readonly description: string;
  readonly path: string;
}

export const RESOURCES: readonly ResourceDef[] = [
  { uri: "aura3d://llms.txt", name: "llms.txt", description: "Aura3D in one page for agents: the API shape, pitfalls and where to go next.", path: "llms.txt" },
  { uri: "aura3d://docs/threejs-to-aura3d", name: "three.js to Aura3D translation table", description: "Each three.js idiom and the Aura3D call to write instead, with the difference that bites.", path: "docs/agents/threejs-to-aura3d.md" },
  { uri: "aura3d://docs/api-signatures", name: "API signature tables", description: "Answer-first signatures of the public engine API.", path: "docs/agents/api-signatures.md" },
  { uri: "aura3d://docs/error-codes", name: "Error and warning codes", description: "Cause and fix for every Aura3D error and warning code.", path: "docs/agents/error-codes.md" }
];

export { findBin, publicSubpaths };
