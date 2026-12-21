#!/usr/bin/env node
// Doc-surface gate: every API name, import specifier, template name and relative link that a
// current doc names must exist in the code at HEAD.
//
// Checks (all current doc surfaces; docs/archive/** is historical and skipped):
//   1. import-specifier   `from "@aura3d/x"` / `import("@aura3d/x")` names a published subpath
//                         (root package.json exports for @aura3d/engine/*, the package's own
//                         exports for other @aura3d/* packages, never a private or deleted package)
//   2. import-name        each named import exists in that specifier's export surface (TypeScript checker)
//   3. member             `ns.member` / `ns.member.sub` where `ns` was imported from an @aura3d specifier
//                         in the same code block: the member exists on the export's type
//   4. root-member        inline `code` and code blocks without imports: `looks.preset`, `game.platformer`, ...
//                         for distinctive root/@aura3d/engine/game namespace objects
//   5. removed-package    any mention of a deleted package (@aura3d/lean, @aura3d/three-compat, ...)
//   6. template           `--template <name>` names a current create-aura3d template (retired aliases fail)
//   7. link               relative markdown links (and #anchors into .md files) resolve
//   8. cli                delegated to tools/docs/gen-cli-reference.mjs --verify-docs (commands + flags)
//
// Usage: node tools/docs/check-doc-surface.mjs [--json out.json] [--no-cli] [--refresh|--cached] [--warnings] [--files a.md b.md ...]
//        Export manifest cached in tmp/doc-surface/exports.json (rebuilt when sources are newer or --refresh).
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const require = createRequire(import.meta.url);
const ts = require(path.join(ROOT, "node_modules/typescript"));
const argv = process.argv.slice(2);
const flag = (name) => argv.includes(name);
const option = (name) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : undefined; };

const REMOVED_PACKAGES = ["@aura3d/lean", "@aura3d/three-compat", "@aura3d/editor", "@aura3d/environments", "@aura3d/materials", "@aura3d/ai-scene"];

// ---------------------------------------------------------------------------------------------
// Doc file set
// ---------------------------------------------------------------------------------------------
function walk(dir, out, filter) {
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name === "dist" || entry.name.startsWith(".")) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out, filter);
    else if (filter(full)) out.push(full);
  }
  return out;
}
// Frozen records: hash-pinned or tool-read program records and shipped release notes. They describe the
// state of the code when they were written and are excluded from llms*.txt; current docs must not link
// them as guidance. Links inside them are still checked.
const FROZEN_RECORDS = [/^docs\/comparisons\/threejs-r187-parity\/plan\//, /^docs\/project\/aura3d-quality-rebuild\//, /^docs\/project\/aura3d-\d+-release-notes\.md$/];
const isFrozenRecord = (file) => FROZEN_RECORDS.some((re) => re.test(path.relative(ROOT, file).split(path.sep).join("/")));
const isDoc = (f) => /\.(md|txt)$/.test(f) && !/\.(json|log)\.txt$/.test(f);
function docFiles() {
  const files = [];
  for (const f of ["README.md", "llms.txt", "llms-full.txt", "AGENTS.md", "CONTRIBUTING.md", "BUNDLE_SIZES.md", "design.md", "CLAUDE.md"]) {
    if (existsSync(path.join(ROOT, f))) files.push(path.join(ROOT, f));
  }
  walk(path.join(ROOT, "docs"), files, (f) => isDoc(f) && !f.includes(`${path.sep}docs${path.sep}archive${path.sep}`));
  for (const pkg of readdirSync(path.join(ROOT, "packages"))) {
    const readme = path.join(ROOT, "packages", pkg, "README.md");
    if (existsSync(readme)) files.push(readme);
  }
  const templates = path.join(ROOT, "packages/create-aura3d/templates");
  for (const t of readdirSync(templates)) {
    const readme = path.join(templates, t, "README.md");
    if (existsSync(readme)) files.push(readme);
  }
  walk(path.join(ROOT, "packages/aura3d-cli/skills"), files, (f) => f.endsWith(".md") || f.endsWith(".txt"));
  return [...new Set(files)];
}

// ---------------------------------------------------------------------------------------------
// Published specifiers and their source entries
// ---------------------------------------------------------------------------------------------
const paths = JSON.parse(readFileSync(path.join(ROOT, "tsconfig.paths.generated.json"), "utf8")).compilerOptions.paths;
const basePaths = JSON.parse(readFileSync(path.join(ROOT, "tsconfig.base.json"), "utf8")).compilerOptions?.paths ?? {};
const allPaths = { ...paths, ...basePaths };
const rootPkg = JSON.parse(readFileSync(path.join(ROOT, "package.json"), "utf8"));
const packages = new Map(); // name -> { dir, private, exports }
for (const dir of readdirSync(path.join(ROOT, "packages"))) {
  const pj = path.join(ROOT, "packages", dir, "package.json");
  if (!existsSync(pj)) continue;
  const json = JSON.parse(readFileSync(pj, "utf8"));
  packages.set(json.name, { dir: path.join(ROOT, "packages", dir), private: !!json.private, exports: json.exports ?? { ".": json.main ?? "./index.js" }, bin: json.bin });
}

/** null when published; otherwise the reason it is not. */
function specifierProblem(spec) {
  for (const removed of REMOVED_PACKAGES) if (spec === removed || spec.startsWith(`${removed}/`)) return `package ${removed} no longer exists`;
  if (spec === "@aura3d/engine" || spec.startsWith("@aura3d/engine/")) {
    const sub = spec === "@aura3d/engine" ? "." : `./${spec.slice("@aura3d/engine/".length)}`;
    return Object.prototype.hasOwnProperty.call(rootPkg.exports, sub) ? null : `@aura3d/engine does not export subpath ${sub}`;
  }
  const parts = spec.split("/");
  const name = spec.startsWith("@") ? parts.slice(0, 2).join("/") : parts[0];
  const sub = spec === name ? "." : `./${spec.slice(name.length + 1)}`;
  const pkg = packages.get(name);
  if (!pkg) return `no workspace package named ${name}`;
  if (pkg.private) return `${name} is private (not published); use the @aura3d/engine subpath instead`;
  if (typeof pkg.exports === "string") return sub === "." ? null : `${name} exports only "."`;
  const keys = Object.keys(pkg.exports);
  if (keys.includes(sub)) return null;
  if (keys.some((k) => k.includes("*") && new RegExp(`^${k.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace("\\*", ".*").replace("*", ".*")}$`).test(sub))) return null;
  return `${name} does not export subpath ${sub}`;
}
function sourceFor(spec) {
  const hit = allPaths[spec];
  if (hit && hit[0] && !hit[0].includes("*")) return path.join(ROOT, hit[0]);
  return null;
}

// ---------------------------------------------------------------------------------------------
// Export manifest (TypeScript checker), cached
// ---------------------------------------------------------------------------------------------
const CACHE = path.join(ROOT, "tmp/doc-surface/exports.json");
const SPECS = [...new Set(Object.keys(allPaths).filter((s) => (s.startsWith("@aura3d/") || s === "create-aura3d") && !s.includes("*") && !s.endsWith(".css")))];
const NAMESPACE_ROOTS = new Set(["@aura3d/engine", "@aura3d/engine/game", "@aura3d/engine/animation", "@aura3d/engine/workflows", "@aura3d/engine/audio", "@aura3d/engine/physics", "@aura3d/engine/procedural", "@aura3d/engine/sculpt", "@aura3d/engine/geometry-tools", "@aura3d/engine/lighting", "@aura3d/engine/scatter", "@aura3d/react", "@aura3d/product-studio", "@aura3d/physics-rapier", "@aura3d/navigation-recast"]);

function newestSourceMtime() {
  let newest = 0;
  const visit = (dir) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      if (e.name === "node_modules" || e.name === "dist" || e.name === "templates" || e.name.startsWith(".")) continue;
      const f = path.join(dir, e.name);
      if (e.isDirectory()) visit(f);
      else if (/\.tsx?$/.test(e.name)) newest = Math.max(newest, statSync(f).mtimeMs);
    }
  };
  for (const p of packages.values()) if (existsSync(path.join(p.dir, "src"))) visit(path.join(p.dir, "src"));
  return newest;
}

function buildManifest() {
  const entries = SPECS.map((s) => [s, sourceFor(s)]).filter(([, f]) => f && existsSync(f));
  const program = ts.createProgram(entries.map(([, f]) => f), {
    target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler,
    baseUrl: ROOT, paths: allPaths, allowJs: false, skipLibCheck: true, noEmit: true, jsx: ts.JsxEmit.ReactJSX,
    types: [], lib: ["lib.es2022.d.ts", "lib.dom.d.ts"], allowImportingTsExtensions: true, resolveJsonModule: true
  });
  const checker = program.getTypeChecker();
  const manifest = { generatedAt: new Date().toISOString(), specs: {} };
  const propsOf = (symbol, depth) => {
    const out = {};
    let type;
    try {
      const target = symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol;
      if (!(target.flags & (ts.SymbolFlags.Value))) return null;
      const decl = target.valueDeclaration ?? target.declarations?.[0];
      if (!decl) return null;
      type = checker.getTypeOfSymbolAtLocation(target, decl);
    } catch { return null; }
    let props = [...checker.getPropertiesOfType(type)];
    const target = symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol;
    if (target.flags & ts.SymbolFlags.Class) {
      try { props = props.concat(checker.getPropertiesOfType(checker.getDeclaredTypeOfSymbol(target))); } catch { /* statics only */ }
    }
    if (props.length === 0) return null;
    for (const p of props) {
      if (p.name.startsWith("__")) continue;
      let child = null;
      if (depth > 0) {
        try {
          const d = p.valueDeclaration ?? p.declarations?.[0];
          if (d) {
            const t = checker.getTypeOfSymbolAtLocation(p, d);
            const cps = checker.getPropertiesOfType(t);
            const isFn = t.getCallSignatures().length > 0;
            if (cps.length > 0 && !isFn) child = Object.fromEntries(cps.filter((c) => !c.name.startsWith("__")).map((c) => [c.name, null]));
          }
        } catch { /* leave unchecked */ }
      }
      out[p.name] = child;
    }
    return out;
  };
  for (const [spec, file] of entries) {
    const sf = program.getSourceFile(file);
    if (!sf) continue;
    const mod = checker.getSymbolAtLocation(sf);
    if (!mod) { manifest.specs[spec] = { names: [], members: {} }; continue; }
    const exps = checker.getExportsOfModule(mod);
    const members = {};
    if (NAMESPACE_ROOTS.has(spec)) {
      for (const e of exps) {
        const p = propsOf(e, 1);
        if (p) members[e.name] = p;
      }
    }
    manifest.specs[spec] = { names: exps.map((e) => e.name).sort(), members };
  }
  mkdirSync(path.dirname(CACHE), { recursive: true });
  writeFileSync(CACHE, JSON.stringify(manifest));
  return manifest;
}
function loadManifest() {
  if (flag("--cached") && existsSync(CACHE)) return JSON.parse(readFileSync(CACHE, "utf8"));
  if (!flag("--refresh") && existsSync(CACHE) && statSync(CACHE).mtimeMs > newestSourceMtime()) return JSON.parse(readFileSync(CACHE, "utf8"));
  process.stderr.write("check-doc-surface: building export manifest with the TypeScript checker...\n");
  return buildManifest();
}

// ---------------------------------------------------------------------------------------------
// Markdown parsing helpers
// ---------------------------------------------------------------------------------------------
function codeBlocks(text) {
  const blocks = [];
  const re = /^([ \t]*)(```+|~~~+)([^\n]*)\n([\s\S]*?)^\1?\2[ \t]*$/gm;
  let m;
  while ((m = re.exec(text))) {
    const line = text.slice(0, m.index).split("\n").length;
    blocks.push({ lang: m[3].trim().split(/\s+/)[0] ?? "", code: m[4], line: line + 1, start: m.index, end: m.index + m[0].length });
  }
  return blocks;
}
function stripBlocks(text, blocks) {
  let out = "";
  let at = 0;
  for (const b of blocks) { out += text.slice(at, b.start) + "\n".repeat(text.slice(b.start, b.end).split("\n").length - 1); at = b.end; }
  return out + text.slice(at);
}
const lineAt = (text, index) => text.slice(0, index).split("\n").length;

function parseImports(code) {
  const imports = [];
  const re = /import\s+(type\s+)?([\s\S]*?)\s+from\s+["']([^"']+)["']/g;
  let m;
  while ((m = re.exec(code))) {
    const clause = m[2];
    const spec = m[3];
    const names = [];
    const braces = clause.match(/\{([\s\S]*)\}/);
    if (braces) {
      for (let part of braces[1].split(",")) {
        part = part.replace(/\/\/.*$/gm, "").replace(/\/\*[\s\S]*?\*\//g, "").trim().replace(/^type\s+/, "");
        if (!part) continue;
        const [imported, local] = part.split(/\s+as\s+/).map((s) => s.trim());
        names.push({ imported, local: local ?? imported });
      }
    }
    const ns = clause.match(/\*\s+as\s+(\w+)/);
    const def = clause.replace(/\{[\s\S]*\}/, "").replace(/\*\s+as\s+\w+/, "").replace(/,/g, " ").trim();
    imports.push({ spec, names, ns: ns?.[1] ?? null, def: def && /^\w+$/.test(def) ? def : null, index: m.index });
  }
  for (const d of code.matchAll(/import\(\s*["']([^"']+)["']\s*\)/g)) imports.push({ spec: d[1], names: [], ns: null, def: null, index: d.index });
  for (const d of code.matchAll(/export\s+(?:\*|\{[^}]*\})\s+from\s+["']([^"']+)["']/g)) imports.push({ spec: d[1], names: [], ns: null, def: null, index: d.index });
  return imports;
}
const isAuraSpec = (s) => s.startsWith("@aura3d/") || s === "create-aura3d";

function slugify(heading) {
  return heading.trim().toLowerCase().replace(/<[^>]+>/g, "").replace(/[`*_~]/g, "").replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/[^\p{L}\p{N}\s-]/gu, "").replace(/\s/g, "-");
}
const anchorCache = new Map();
function anchorsOf(file) {
  if (anchorCache.has(file)) return anchorCache.get(file);
  const text = readFileSync(file, "utf8");
  const set = new Set();
  const counts = new Map();
  for (const m of stripBlocks(text, codeBlocks(text)).matchAll(/^#{1,6}\s+(.+?)\s*#*\s*$/gm)) {
    const base = slugify(m[1]);
    const n = counts.get(base) ?? 0;
    counts.set(base, n + 1);
    set.add(n === 0 ? base : `${base}-${n}`);
  }
  for (const m of text.matchAll(/<a\s+(?:name|id)="([^"]+)"/g)) set.add(m[1]);
  for (const m of text.matchAll(/\{#([\w-]+)\}/g)) set.add(m[1]);
  anchorCache.set(file, set);
  return set;
}

// ---------------------------------------------------------------------------------------------
// Checks
// ---------------------------------------------------------------------------------------------
const manifest = loadManifest();
const templatesSrc = readFileSync(path.join(ROOT, "packages/create-aura3d/src/index.ts"), "utf8");
const TEMPLATES = new Set([...templatesSrc.match(/CREATE_AURA3D_TEMPLATES = \[([\s\S]*?)\]/)[1].matchAll(/"([a-z0-9-]+)"/g)].map((m) => m[1]));
const ALIASES = new Set([...(templatesSrc.match(/TEMPLATE_ALIASES = Object\.freeze\(\{([\s\S]*?)\}/)?.[1] ?? "").matchAll(/"([a-z0-9-]+)":/g)].map((m) => m[1]));

// Distinctive namespace objects checked even without an import in scope (prose / inline code).
const GENERIC = new Set(["scene", "app", "camera", "input", "audio", "physics", "assets", "animation", "math", "ui", "debug", "world", "time", "events", "nodes", "controls", "renderer", "state", "runtime", "config", "options", "data", "player", "store", "game", "model", "text", "color", "vec3", "audioBus"]);
const rootNamespaces = new Map();
for (const spec of ["@aura3d/engine", "@aura3d/engine/game"]) {
  for (const [name, members] of Object.entries(manifest.specs[spec]?.members ?? {})) {
    if (GENERIC.has(name) || Object.keys(members).length < 3 || !/^[a-z]/.test(name)) continue;
    if (!rootNamespaces.has(name)) rootNamespaces.set(name, { spec, members });
  }
}
// `game.<kit>` is the documented genre-kit namespace from @aura3d/engine/game; check it when written `game.` too.
const gameNs = manifest.specs["@aura3d/engine/game"]?.members?.game;

const errors = [];
const warn = [];
const add = (file, line, kind, message) => errors.push({ file: path.relative(ROOT, file), line, kind, message });

function checkMember(file, line, nsName, members, chain) {
  const [first, second] = chain;
  if (!Object.prototype.hasOwnProperty.call(members, first)) {
    add(file, line, "member", `\`${nsName}.${first}\` does not exist (known: ${Object.keys(members).slice(0, 12).join(", ")}${Object.keys(members).length > 12 ? ", ..." : ""})`);
    return;
  }
  const sub = members[first];
  if (second && sub && Object.keys(sub).length > 0 && !Object.prototype.hasOwnProperty.call(sub, second)) {
    add(file, line, "member", `\`${nsName}.${first}.${second}\` does not exist`);
  }
}
const MEMBER_RE = (name) => new RegExp(`(?<![\\w.$])${name}\\.([A-Za-z_$][\\w$]*)(?:\\.([A-Za-z_$][\\w$]*))?`, "g");
const IGNORED_MEMBERS = new Set(["prototype", "name", "length", "call", "apply", "bind", "toString"]);
const FILE_EXT = /^(md|mdx|ts|tsx|js|mjs|cjs|json|jsonc|txt|html|css|glb|gltf|png|jpg|webp|hdr|ktx2|wasm|yml|yaml|sh|d)$/;
// Generated declaration dumps (tools/api-docs) hold local parameter names such as \`material.fog\`; links are still checked.
const OPTION_LIKE = new Set(["lighting", "shadows", "material", "texture", "geometry", "net", "sfx", "product", "camera", "postprocess", "fog", "sky", "water", "weather", "terrain", "physics", "audio"]);
const GENERATED_DECLARATION_DUMPS = new Set(["docs/api/public-api.md", "docs/api/public-api.appendix.md"]);

function checkUnscopedMembers(file, text, baseLine, exclude = new Set()) {
  const relevant = [...rootNamespaces.entries()].filter(([n]) => !exclude.has(n) && text.includes(`${n}.`));
  for (const [name, { members }] of relevant) {
    for (const m of text.matchAll(MEMBER_RE(name))) {
      if (IGNORED_MEMBERS.has(m[1])) continue;
      // skip file names / URLs like `looks.md`, `games.catalog.json`
      if (FILE_EXT.test(m[1]) || (m[2] && FILE_EXT.test(m[2])) || /^\.[a-z]/.test(text.slice(m.index + m[0].length))) continue;
      // Bare `lighting.maxShadowedLights` / `material.color` in prose is usually an option or property path,
      // not the factory namespace: only call forms are checked for those names.
      const isCall = /^\s*\(/.test(text.slice(m.index + m[0].length));
      if (!isCall && OPTION_LIKE.has(name)) continue;
      checkMember(file, baseLine + lineAt(text, m.index) - 1, name, members, [m[1], m[2]]);
    }
  }
  if (gameNs && !exclude.has("game") && text.includes("game.")) {
    for (const m of text.matchAll(/(?<![\w.$])game\.([a-z][\w$]*)\(/g)) {
      if (!Object.prototype.hasOwnProperty.call(gameNs, m[1]) && !["start", "update", "reset", "on", "off", "state", "pause", "resume", "dispose", "tick"].includes(m[1])) {
        warn.push({ file: path.relative(ROOT, file), line: baseLine + lineAt(text, m.index) - 1, kind: "game-member", message: `\`game.${m[1]}(\` is not on the @aura3d/engine/game \`game\` namespace (fine if \`game\` is a local instance)` });
      }
    }
  }
}

function checkFile(file) {
  const text = readFileSync(file, "utf8");
  const generatedDump = GENERATED_DECLARATION_DUMPS.has(path.relative(ROOT, file).split(path.sep).join("/")) || isFrozenRecord(file);
  const blocks = codeBlocks(text);
  for (const b of blocks) {
    if (generatedDump) continue;
    const isCode = /^(ts|tsx|typescript|js|jsx|javascript|mjs|vue|svelte|html)?$/.test(b.lang) || /^(ts|tsx|js)/.test(b.lang);
    if (!isCode) continue;
    const imports = parseImports(b.code);
    const scoped = new Set();
    for (const imp of imports) {
      if (!isAuraSpec(imp.spec)) continue;
      const line = b.line + lineAt(b.code, imp.index) - 1;
      const importLine = b.code.slice(b.code.lastIndexOf("\n", imp.index) + 1, b.code.indexOf("\n", imp.index) >>> 0);
      if (/\/\/\s*(NO|WRONG|BAD|DON'T|removed|before)\b/i.test(importLine)) continue; // deliberate counterexample
      const problem = specifierProblem(imp.spec);
      if (problem) { add(file, line, "import-specifier", `"${imp.spec}": ${problem}`); continue; }
      const surface = manifest.specs[imp.spec];
      if (!surface) { warn.push({ file: path.relative(ROOT, file), line, kind: "unresolved-surface", message: `no source entry to verify names from "${imp.spec}"` }); continue; }
      const names = new Set(surface.names);
      for (const { imported, local } of imp.names) {
        if (imported === "default" || imported === "*") continue;
        if (!names.has(imported)) { add(file, line, "import-name", `"${imported}" is not exported by "${imp.spec}"`); continue; }
        scoped.add(local);
        const members = surface.members?.[imported];
        if (members) {
          for (const m of b.code.matchAll(MEMBER_RE(local.replace(/\$/g, "\\$")))) {
            if (IGNORED_MEMBERS.has(m[1]) || FILE_EXT.test(m[1])) continue;
            checkMember(file, b.line + lineAt(b.code, m.index) - 1, local, members, [m[1], m[2]]);
          }
        }
      }
    }
    // Code without an import of a namespace still gets the distinctive-namespace check.
    const declared = new Set([...b.code.matchAll(/(?:const|let|var|function|class)\s+([A-Za-z_$][\w$]*)/g)].map((m) => m[1]));
    for (const m of b.code.matchAll(/\(\s*([A-Za-z_$][\w$]*)\s*\)\s*=>|\(\s*\{?\s*([A-Za-z_$][\w$, ]*)\}?\s*\)\s*=>/g)) for (const n of (m[1] ?? m[2] ?? "").split(/[, ]+/)) if (n) declared.add(n);
    checkUnscopedMembers(file, b.code, b.line, new Set([...scoped, ...declared]));
  }
  const prose = stripBlocks(text, blocks);
  // inline code spans
  for (const m of generatedDump ? [] : prose.matchAll(/`([^`\n]+)`/g)) {
    checkUnscopedMembers(file, m[1], lineAt(prose, m.index));
  }
  // removed packages anywhere (prose or code)
  for (const removed of generatedDump ? [] : REMOVED_PACKAGES) {
    const re = new RegExp(`${removed.replace("/", "\\/")}(?![\\w-])`, "g");
    for (const m of text.matchAll(re)) {
      // A line that says the package is removed, forbidden or being migrated away from is accurate.
      const lineText = text.slice(text.lastIndexOf("\n", m.index) + 1, text.indexOf("\n", m.index) >>> 0);
      if (/\b(removed|deleted|retired|forbidden|former|no longer|rewrites?|migrat\w*|codemod|replac\w*|was folded)\b/i.test(lineText)) continue;
      add(file, lineAt(text, m.index), "removed-package", `mentions deleted package ${removed}`);
    }
  }
  // any other @aura3d specifier in prose / inline code
  for (const m of generatedDump ? [] : prose.matchAll(/`(@aura3d\/[a-z0-9-]+(?:\/[a-z0-9./-]+)?)`/g)) {
    const spec = m[1].replace(/[./]+$/, "").replace(/@[\d.^~*x-]+$/, "");
    if (REMOVED_PACKAGES.some((r) => spec === r || spec.startsWith(`${r}/`))) continue; // reported above
    if (spec.includes("*")) continue;
    const problem = specifierProblem(spec);
    const proseLine = prose.slice(prose.lastIndexOf("\n", m.index) + 1, prose.indexOf("\n", m.index) >>> 0);
    // Saying a package is private, or naming the input a codemod rewrites, is accurate.
    if (problem && /\b(private|unpublished|internal|codemod|rewrites?|removed|retired|deleted|not published|manifest name|must not|never|do not|don't)\b/i.test(proseLine)) continue;
    if (problem && /^\|\s*`@aura3d\/[^`]+`\s*\|/.test(proseLine) && /^(<!--[^>]*generated|#[^\n]*\n+Generated from)/i.test(text.trimStart())) continue; // generated package tables
    if (problem && !/^@aura3d\/(cli|mcp)(@|$)/.test(m[1])) add(file, lineAt(prose, m.index), "import-specifier", `\`${spec}\`: ${problem}`);
  }
  // templates
  for (const m of text.matchAll(/--template[ =]+([a-z0-9-]+)/g)) {
    const name = m[1];
    if (TEMPLATES.has(name)) continue;
    if (["name", "template", "id", "x", "slug"].includes(name)) continue;
    add(file, lineAt(text, m.index), "template", ALIASES.has(name) ? `--template ${name} is a retired alias; use its current name` : `--template ${name} is not a create-aura3d template`);
  }
  // links
  if (file.endsWith(".md")) {
    for (const m of prose.matchAll(/(?<!!)\[[^\]\n]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)|^\[[^\]\n]+\]:\s*(\S+)/gm)) {
      const target = m[1] ?? m[2];
      checkLink(file, lineAt(prose, m.index), target);
    }
    for (const m of prose.matchAll(/!\[[^\]\n]*\]\(([^)\s]+)\)/g)) checkLink(file, lineAt(prose, m.index), m[1]);
  }
}

const GITHUB_BLOB = /^https:\/\/github\.com\/auraoneai\/aura3d\/(?:blob|tree)\/main\/([^#?]+)/;
function checkLink(file, line, rawTarget) {
  let target = rawTarget.replace(/^<|>$/g, "");
  const gh = target.match(GITHUB_BLOB);
  if (gh) target = path.relative(path.dirname(file), path.join(ROOT, decodeURIComponent(gh[1]))) || ".";
  else if (/^[a-z][a-z0-9+.-]*:/i.test(target) || target.startsWith("//")) return;
  const [p, anchor] = target.split("#");
  const resolved = p ? path.resolve(path.dirname(file), decodeURIComponent(p.split("?")[0])) : file;
  if (p && p.startsWith("/")) return; // site-absolute routes are checked by the site build
  if (!existsSync(resolved)) { add(file, line, "link", `broken link ${rawTarget}`); return; }
  if (anchor && resolved.endsWith(".md") && statSync(resolved).isFile()) {
    if (!anchorsOf(resolved).has(anchor.toLowerCase()) && !anchorsOf(resolved).has(anchor)) add(file, line, "link-anchor", `missing anchor #${anchor} in ${path.relative(ROOT, resolved)}`);
  }
}

const files = option("--files") ? argv.slice(argv.indexOf("--files") + 1).filter((a) => !a.startsWith("--")).map((f) => path.resolve(f)) : docFiles();
for (const f of files) checkFile(f);

// CLI commands and flags: delegate to the generated-catalog verifier.
let cliOutput = "";
let cliPass = true;
if (!flag("--no-cli")) {
  try {
    cliOutput = execFileSync(process.execPath, [path.join(ROOT, "tools/docs/gen-cli-reference.mjs"), "--verify-docs", ...files], { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 64 * 1024 * 1024 });
  } catch (error) {
    cliPass = false;
    cliOutput = `${error.stdout ?? ""}${error.stderr ?? ""}`;
  }
}

const byKind = {};
for (const e of errors) byKind[e.kind] = (byKind[e.kind] ?? 0) + 1;
for (const e of errors) console.log(`${e.file}:${e.line}: [${e.kind}] ${e.message}`);
if (flag("--warnings")) for (const w of warn) console.log(`${w.file}:${w.line}: (warning ${w.kind}) ${w.message}`);
if (!cliPass) console.log(cliOutput.trim());
console.log(`\ncheck-doc-surface: ${files.length} files, ${errors.length} errors ${JSON.stringify(byKind)}, ${warn.length} warnings, cli ${flag("--no-cli") ? "skipped" : cliPass ? "pass" : "FAIL"}`);
if (option("--json")) writeFileSync(option("--json"), JSON.stringify({ errors, warnings: warn, cliPass, cliOutput }, null, 2));
process.exit(errors.length === 0 && cliPass ? 0 : 1);
