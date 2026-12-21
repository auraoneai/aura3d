#!/usr/bin/env node
// Generates the published-surface map of `@aura3d/engine` from the code at HEAD:
//   - docs/agents/api-surface.md: the block between the GENERATED markers (subpath table, other published
//     packages, root namespaces with their members). The prose around the block is hand-written.
//   - docs/api/subpath-exports.md: every value export of every published `@aura3d/engine` subpath, with
//     namespace members in full.
// Subpaths come from the root package.json `exports`; sources from tsconfig.paths.generated.json; names
// from the TypeScript checker. Every published subpath needs an entry in SUBPATHS below (the run fails
// otherwise), so a new subpath cannot ship undocumented.
// Usage: node tools/docs/gen-api-surface.mjs [--write]   (no flag: fail when either file is stale)
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const SURFACE_MD = path.join(ROOT, "docs/agents/api-surface.md");
const EXPORTS_MD = path.join(ROOT, "docs/api/subpath-exports.md");
const BEGIN = "<!-- BEGIN GENERATED: tools/docs/gen-api-surface.mjs -->";
const END = "<!-- END GENERATED: tools/docs/gen-api-surface.mjs -->";

// status: stable = the supported import for this job; staged = published but its own header says packed
// compatibility is unverified; internal = wiring for another entry, not for app code; node = Node-only.
const SUBPATHS = {
  "@aura3d/engine": ["stable", "The authoring API: `createAuraApp`, `scene`, `model(assets.x)`, primitives, materials, lights, cameras, looks, effects, world, physics, game pieces, QA hooks. Start here."],
  "@aura3d/engine/math": ["stable", "Vectors, matrices, quaternions, Euler, colours, rays, boxes, spheres, planes, frustums, curves, easing and seeded random (`@aura3d/math`)."],
  "@aura3d/engine/scene": ["stable", "Low-level scene graph: `SceneNode`, `Object3D`, hierarchy, cameras, lights, meshes, bounds, traversal, queries, serialization (`@aura3d/scene`)."],
  "@aura3d/engine/scene/math": ["stable", "Tuple math (`Vec3`, `Quat`, `Mat4` arrays) and the direct matrix helpers the scene graph uses."],
  "@aura3d/engine/ecs": ["stable", "Entity-component-system: `World`, components, queries, command buffers, systems, scheduling, serialization (`@aura3d/ecs`)."],
  "@aura3d/engine/controls": ["stable", "Camera and object controls: orbit, trackball, fly, first-person, map, pointer-lock, drag, transform, picking, selection (`@aura3d/controls`)."],
  "@aura3d/engine/input": ["stable", "Keyboard, pointer, gamepad and gesture state, action maps, picking rays (`@aura3d/input`)."],
  "@aura3d/engine/physics": ["stable", "Full physics package: `PhysicsWorld`, shapes, bodies, constraints, character controller, vehicles, queries, debug draw (`@aura3d/physics`). Rapier is an optional peer."],
  "@aura3d/engine/physics/solverless": ["stable", "Physics values that never load the solver (shapes, stepper, scene bridge, debug draw), for code that must not pull Rapier."],
  "@aura3d/engine/physics/world": ["stable", "`PhysicsWorld` and backend selection (`ensurePhysics`, `physicsLoadMode`) as a narrow entry."],
  "@aura3d/engine/animation": ["stable", "Clips, mixers, blend trees, state machines, skeletons, IK, retargeting, morph targets, root motion (`@aura3d/animation`)."],
  "@aura3d/engine/assets": ["stable", "Asset identity, loaders (GLB/glTF and other formats), caches, manifests, importers. The `browser` condition resolves a browser-safe build (`@aura3d/assets`)."],
  "@aura3d/engine/audio": ["stable", "Web Audio engine: clips, sources, buses, mixing, spatial audio, effects, synth (`@aura3d/audio`)."],
  "@aura3d/engine/scripting": ["stable", "Behaviours, script phases, behaviour registries, visual graphs and their deterministic execution (`@aura3d/scripting`)."],
  "@aura3d/engine/workflows": ["stable", "Workflow builders: asset viewer, product configurator, material studio, scene showcase, interactive scene, animation lab, comparison (`@aura3d/workflows`)."],
  "@aura3d/engine/editor-runtime": ["stable", "In-app editor runtime: command history, selection, picking, inspector models, play-mode snapshots, gizmos, camera-path and animation-scene editors (`@aura3d/editor-runtime`)."],
  "@aura3d/engine/renderer": ["stable", "The `Renderer` class and its frame, render-target and IO types, for code that drives rendering directly instead of `createAuraApp`."],
  "@aura3d/engine/devtools": ["stable", "Dev-only evidence and diagnostics: overlays, asset and performance panels, scene evidence, screenshots, the feel-tuning overlay. Never imported by the root."],
  "@aura3d/engine/game": ["stable", "The game runtime: `createGame`, HUD, touch controls, sessions, genre kits, effects, audio. Pair with `@aura3d/engine/game/styles.css`."],
  "@aura3d/engine/game/capture": ["stable", "`captureFromUrl` and look manifests for game capture tooling."],
  "@aura3d/engine/game/art": ["stable", "Art-direction contracts: `defineArtDirection`, `auditArtDirection`, `canvasBlankCheck`, game genres."],
  "@aura3d/engine/game/util": ["stable", "Small game helpers: `nowSeconds`, `clampTimeScale`."],
  "@aura3d/engine/game/styles.css": ["stable", "Stylesheet for the game HUD, touch controls and overlays."],
  "@aura3d/engine/scatter": ["stable", "Deterministic placement planner: seeded scatter along a path or over an area, exclusions, spacing, distance split. Pure TypeScript."],
  "@aura3d/engine/worker": ["stable", "Render in a worker with `OffscreenCanvas`: `createWorkerRenderer`, `createWorkerRendererOrFallback`, `installWorkerRenderer`. Importing it does not start a worker."],
  "@aura3d/engine/lighting": ["stable", "Native lighting utilities: light-probe grids, light baking, probe scene bakes, voxel indirect lighting (from `@aura3d/rendering/lighting`)."],
  "@aura3d/engine/v5": ["staged", "Staged versioned root built on the isolated agent-api surface (it still carries some 4.x-era names such as `createA3DApp` and `GLTFLoader`, and lacks newer root namespaces), with its own `physics`, `game`, `games`, `sceneKits` bound to an entry-owned provider; call `await preloadPhysics()` first. Its header says installed declarations are unverified. App code uses `@aura3d/engine`."],
  "@aura3d/engine/v5/context": ["internal", "Physics-provider wiring shared by `/v5` and `/v5/game` (`v5PhysicsWorldAccess`, `createGameAppWithPhysicsWorldAccess`). Not for app code."],
  "@aura3d/engine/v5/game": ["staged", "The game runtime bound to the `/v5` physics provider. Use with `/v5` only; app code uses `@aura3d/engine/game`."],
  "@aura3d/engine/v5/math/hull": ["staged", "Independently authored convex hull (`ConvexHull`, `HullVector3`, `HullRay`) with bounded inputs; not the `/math` types."],
  "@aura3d/engine/v5/internal": ["internal", "Provider-free leaves shared by the game entries (`createGame` stub, `resolveQrFlags`, `material`, `scene`, ...). Marked `@internal`; not for app code."],
  "@aura3d/engine/shader-graph-runtime": ["stable", "Shader graphs without the root: `shaderGraph`, `shaderGraphMaterial`, (de)serialization, `createCustomShaderMaterial`."],
  "@aura3d/engine/geometry-tools": ["stable", "Opt-in mesh tools: modifiers, attribute interleaving, vertex remap and weld, topology conversion, morph evaluation, crease normals, surface sampling."],
  "@aura3d/engine/procedural": ["stable", "Seeded noise, 2D paths, curves, lathe, sweep, parametric surfaces, heightfields; each returns a spec for `geometry.custom`."],
  "@aura3d/engine/sculpt": ["stable", "Procedural sculpting kernel: lathe, loft, tube sweeps, extrusions, bevels, SDF sculpting, limb chains, vertex painting, assemblers."],
  "@aura3d/engine/media-node": ["node", "Node-only media surface (ffmpeg frame encoding and its helpers), split out so browser bundles never reach `node:` builtins."]
};

const rel = (f) => path.relative(ROOT, f).split(path.sep).join("/");
const readJson = (f) => JSON.parse(readFileSync(path.join(ROOT, f), "utf8"));

function publishedSubpaths() {
  const pkg = readJson("package.json");
  return Object.keys(pkg.exports).map((k) => (k === "." ? "@aura3d/engine" : `@aura3d/engine/${k.slice(2)}`));
}

function loadProgram(files) {
  const cfg = ts.readConfigFile(path.join(ROOT, "tsconfig.base.json"), ts.sys.readFile);
  const parsed = ts.parseJsonConfigFileContent(cfg.config, ts.sys, ROOT);
  return ts.createProgram(files, { ...parsed.options, noEmit: true, skipLibCheck: true, types: [] });
}

function classify(checker, sym, resolved, sf) {
  const decl = resolved.valueDeclaration ?? resolved.declarations?.[0];
  if (resolved.flags & ts.SymbolFlags.Class) return { kind: "class", members: [] };
  if (resolved.flags & ts.SymbolFlags.Enum) return { kind: "enum", members: [] };
  const type = checker.getTypeOfSymbolAtLocation(resolved, decl ?? sf);
  const props = type.getProperties().map((p) => p.name).filter((n) => !n.startsWith("__"));
  if (type.getConstructSignatures().length > 0) return { kind: "class", members: [] };
  const lowerName = !/^[A-Z0-9_]+$/.test(sym.name) && !/^[A-Z]/.test(sym.name);
  if (type.getCallSignatures().length > 0) {
    return props.length > 2 && lowerName ? { kind: "namespace", members: props } : { kind: "function", members: [] };
  }
  if (checker.isArrayType(type) || checker.isTupleType(type)) return { kind: "constant", members: [] };
  if (lowerName && props.length > 0 && (type.flags & ts.TypeFlags.Object || type.isIntersection())) return { kind: "namespace", members: props };
  return { kind: "constant", members: [] };
}

export function collect() {
  const specs = publishedSubpaths();
  const paths = readJson("tsconfig.paths.generated.json").compilerOptions.paths;
  const missing = specs.filter((s) => !SUBPATHS[s]);
  const stale = Object.keys(SUBPATHS).filter((s) => !specs.includes(s));
  if (missing.length || stale.length) {
    throw new Error(`gen-api-surface: SUBPATHS out of date. Add: ${missing.join(", ") || "-"}. Remove: ${stale.join(", ") || "-"}`);
  }
  const entries = specs.map((s) => ({ spec: s, file: paths[s]?.[0] ? path.join(ROOT, paths[s][0]) : null }));
  const program = loadProgram(entries.filter((e) => e.file && !e.file.endsWith(".css")).map((e) => e.file));
  const checker = program.getTypeChecker();
  const out = [];
  for (const e of entries) {
    const [status, purpose] = SUBPATHS[e.spec];
    const row = { spec: e.spec, status, purpose, source: e.file ? rel(e.file) : null, values: [], typeCount: 0 };
    if (e.file && !e.file.endsWith(".css")) {
      const sf = program.getSourceFile(e.file);
      if (!sf) throw new Error(`gen-api-surface: cannot load ${rel(e.file)} for ${e.spec}`);
      const mod = checker.getSymbolAtLocation(sf);
      for (const sym of mod ? checker.getExportsOfModule(mod) : []) {
        const resolved = sym.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(sym) : sym;
        if (!(resolved.flags & ts.SymbolFlags.Value)) { row.typeCount += 1; continue; }
        row.values.push({ name: sym.name, ...classify(checker, sym, resolved, sf) });
      }
      row.values.sort((a, b) => a.name.localeCompare(b.name, "en"));
    }
    out.push(row);
  }
  return out;
}

function publishedPackages() {
  const rows = [];
  for (const dir of readdirSync(path.join(ROOT, "packages")).sort()) {
    const file = path.join(ROOT, "packages", dir, "package.json");
    if (!existsSync(file) || !existsSync(path.join(ROOT, "packages", dir, "src"))) continue;
    const pkg = JSON.parse(readFileSync(file, "utf8"));
    if (pkg.private || pkg.name === "@aura3d/engine") continue;
    const subpaths = Object.keys(pkg.exports ?? { ".": null }).filter((k) => k !== "./package.json");
    rows.push({ name: pkg.name, dir, description: pkg.description ?? "", subpaths });
  }
  return rows;
}

const code = (s) => `\`${s}\``;
const cell = (s) => String(s).replace(/\|/g, "\\|");

function renderBlock(rows) {
  const root = rows.find((r) => r.spec === "@aura3d/engine");
  const out = [BEGIN, ""];
  out.push("### Published `@aura3d/engine` subpaths");
  out.push("");
  out.push("From the root `package.json` `exports`. Status: `stable` is the supported import for that job; `staged` is published but its own source header says packed compatibility is unverified; `internal` is wiring for another entry; `node` runs only in Node. Value and type counts come from the TypeScript checker; every value name is in [subpath-exports.md](../api/subpath-exports.md).");
  out.push("");
  out.push("| Import | Status | Values / types | What it is for |");
  out.push("|---|---|---|---|");
  for (const r of rows) {
    const counts = r.source && !r.source.endsWith(".css") ? `${r.values.length} / ${r.typeCount}` : "css";
    out.push(`| ${code(r.spec)} | ${r.status} | ${counts} | ${cell(r.purpose)} |`);
  }
  out.push("");
  out.push("### Other published packages");
  out.push("");
  out.push("Each is also installable on its own. Most app code reaches them through the `@aura3d/engine` subpaths above.");
  out.push("");
  out.push("| Package | Subpaths | What it is |");
  out.push("|---|---|---|");
  for (const p of publishedPackages()) {
    const subs = p.subpaths.filter((s) => s !== ".").map((s) => code(s)).join(" ");
    out.push(`| [${code(p.name)}](../../packages/${p.dir}/README.md) | ${subs || "."} | ${cell(p.description)} |`);
  }
  out.push("");
  out.push("### Root namespaces and their members");
  out.push("");
  out.push("Namespace objects exported by `@aura3d/engine` (call as `ns.member(...)`). Plain functions and classes are listed in [root-exports.md](../api/root-exports.md).");
  out.push("");
  out.push("| Namespace | Members |");
  out.push("|---|---|");
  for (const v of root.values.filter((x) => x.kind === "namespace")) {
    const shown = v.members.length > 60 ? `${v.members.slice(0, 60).map(code).join(" ")} (+${v.members.length - 60}, full list in [subpath-exports.md](../api/subpath-exports.md#aura3dengine))` : v.members.map(code).join(" ");
    out.push(`| ${code(v.name)} | ${shown} |`);
  }
  out.push("");
  out.push(END);
  return out.join("\n");
}

function renderExports(rows) {
  const root = rows.find((r) => r.spec === "@aura3d/engine");
  const rootNames = new Set(root.values.map((v) => v.name));
  const out = [];
  out.push("# `@aura3d/engine` value exports by subpath (generated)");
  out.push("");
  out.push("Generated by `node tools/docs/gen-api-surface.mjs --write` from the root `package.json` `exports` and the TypeScript checker. Do not edit by hand: the same command without `--write` fails when this file is stale. What each subpath is for: [api-surface.md](../agents/api-surface.md). Purposes of the root exports: [root-exports.md](root-exports.md). Types are not listed; import them with `import type` from the same subpath.");
  out.push("");
  for (const r of rows) {
    out.push(`## ${r.spec}`);
    out.push("");
    out.push(`Status: ${r.status}. Source: ${r.source ? code(r.source) : "none"}. ${r.purpose}`);
    out.push("");
    if (!r.source || r.source.endsWith(".css")) { out.push("Stylesheet; no script exports."); out.push(""); continue; }
    if (r.spec === "@aura3d/engine/v5") {
      const only = r.values.filter((v) => !rootNames.has(v.name)).map((v) => code(v.name));
      const absent = root.values.filter((v) => !r.values.some((x) => x.name === v.name)).map((v) => code(v.name));
      out.push(`${r.values.length} values. Compared with \`@aura3d/engine\`: only here: ${only.join(" ") || "none"}; root names absent here: ${absent.join(" ") || "none"}. \`physics\`, \`game\`, \`games\`, \`sceneKits\`, \`createAuraApp\` and \`createGameApp\` are bound to this entry's own physics provider.`);
      out.push("");
      continue;
    }
    if (r.spec === "@aura3d/engine/v5/game") {
      const game = rows.find((x) => x.spec === "@aura3d/engine/game");
      const gameNames = new Set(game.values.map((v) => v.name));
      const only = r.values.filter((v) => !gameNames.has(v.name)).map((v) => code(v.name));
      const absent = game.values.filter((v) => !r.values.some((x) => x.name === v.name)).map((v) => code(v.name));
      out.push(`${r.values.length} values. Same names as \`@aura3d/engine/game\` except: only here: ${only.join(" ") || "none"}; absent here: ${absent.join(" ") || "none"}.`);
      out.push("");
      continue;
    }
    const plain = r.values.filter((v) => v.kind !== "namespace");
    const ns = r.values.filter((v) => v.kind === "namespace");
    for (const kind of ["function", "class", "enum", "constant"]) {
      const names = plain.filter((v) => v.kind === kind).map((v) => code(v.name));
      if (names.length) out.push(`- ${kind === "class" ? "Classes" : kind === "function" ? "Functions" : kind === "enum" ? "Enums" : "Constants"} (${names.length}): ${names.join(" ")}`);
    }
    if (ns.length) {
      out.push(`- Namespaces (${ns.length}):`);
      for (const v of ns) out.push(`  - ${code(v.name)} (${v.members.length}): ${v.members.map(code).join(" ")}`);
    }
    out.push("");
  }
  return `${out.join("\n").trimEnd()}\n`;
}

function spliceBlock(current, block) {
  const a = current.indexOf(BEGIN);
  const b = current.indexOf(END);
  if (a < 0 || b < a) throw new Error(`gen-api-surface: ${rel(SURFACE_MD)} has no ${BEGIN} ... ${END} block`);
  return current.slice(0, a) + block + current.slice(b + END.length);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const rows = collect();
  const surface = spliceBlock(readFileSync(SURFACE_MD, "utf8"), renderBlock(rows));
  const exportsMd = renderExports(rows);
  if (process.argv.includes("--write")) {
    writeFileSync(SURFACE_MD, surface);
    writeFileSync(EXPORTS_MD, exportsMd);
    console.log(`wrote ${rel(SURFACE_MD)} (generated block) and ${rel(EXPORTS_MD)} (${rows.length} subpaths)`);
  } else {
    const stale = [];
    if (readFileSync(SURFACE_MD, "utf8") !== surface) stale.push(rel(SURFACE_MD));
    if (!existsSync(EXPORTS_MD) || readFileSync(EXPORTS_MD, "utf8") !== exportsMd) stale.push(rel(EXPORTS_MD));
    if (stale.length) {
      console.error(`FAIL stale: ${stale.join(", ")}\nFix: node tools/docs/gen-api-surface.mjs --write`);
      process.exit(1);
    }
    console.log(`ok: api-surface map is current (${rows.length} subpaths)`);
  }
}
