// Template rows: scaffold each create-aura3d template from the packed archives or the registry, build it, serve dist on
// loopback. The browser driver then loads the served URL like any game URL.
import { execFile } from "node:child_process";
import { createReadStream, existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { extname, join, normalize, resolve, sep } from "node:path";
import { promisify } from "node:util";

const execFileP = promisify(execFile);
const MIME = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".json": "application/json", ".wasm": "application/wasm", ".glb": "model/gltf-binary", ".gltf": "model/gltf+json", ".png": "image/png", ".jpg": "image/jpeg", ".webp": "image/webp", ".svg": "image/svg+xml", ".ktx2": "image/ktx2", ".mp3": "audio/mpeg", ".ogg": "audio/ogg", ".wav": "audio/wav", ".hdr": "application/octet-stream" };

export function listTemplates(repoRoot) {
  const dir = join(repoRoot, "packages/create-aura3d/templates");
  return readdirSync(dir).filter((n) => statSync(join(dir, n)).isDirectory()).sort();
}

/** Static file server bound to 127.0.0.1 (path traversal safe). Resolves `{ url, close }`. */
export function serveDirectory(root) {
  const base = resolve(root);
  const server = createServer((req, res) => {
    const path = decodeURIComponent(new URL(req.url, "http://x").pathname);
    let file = normalize(join(base, path));
    if (file !== base && !file.startsWith(base + sep)) { res.writeHead(403).end(); return; }
    if (existsSync(file) && statSync(file).isDirectory()) file = join(file, "index.html");
    if (!existsSync(file)) { res.writeHead(404).end("not found"); return; }
    res.writeHead(200, { "content-type": MIME[extname(file)] ?? "application/octet-stream" });
    createReadStream(file).pipe(res);
  });
  return new Promise((ok, fail) => {
    server.once("error", fail);
    server.listen(0, "127.0.0.1", () => ok({ url: `http://127.0.0.1:${server.address().port}/`, close: () => new Promise((r) => server.close(() => r())) }));
  });
}

/** Argument vectors only (no shell). `source` is `{ kind: "registry", spec: "next" | "5.0.2" }` or `{ kind: "archives", plan }`. */
export function scaffoldCommands(source, template, dir, workDir) {
  if (source.kind === "registry") {
    return [
      { cmd: "npx", args: ["-y", `create-aura3d@${source.spec ?? "latest"}`, dir, "--template", template], cwd: workDir },
      { cmd: "npm", args: ["install", "--prefer-online", "--no-audit", "--no-fund"], cwd: join(workDir, dir) },
      { cmd: "npm", args: ["run", "build"], cwd: join(workDir, dir) }
    ];
  }
  if (source.kind === "archives") {
    const plan = JSON.parse(readFileSync(source.plan, "utf8"));
    const tarballs = plan.packages.map((p) => resolve(p.tarball));
    const create = plan.packages.find((p) => p.name === "create-aura3d");
    if (!create) throw new Error("plan has no create-aura3d archive");
    // Its own dependency has the same unpublished version, so npm needs that archive too.
    const index = plan.packages.find((p) => p.name === "@aura3d/asset-index");
    const cli = [create, ...(index ? [index] : [])].map((p) => `--package=${resolve(p.tarball)}`);
    return [
      { cmd: "npm", args: ["exec", "--yes", ...cli, "--", "create-aura3d", dir, "--template", template], cwd: workDir },
      { cmd: "npm", args: ["install", "--no-audit", "--no-fund", ...tarballs], cwd: join(workDir, dir) },
      { cmd: "npm", args: ["run", "build"], cwd: join(workDir, dir) }
    ];
  }
  throw new Error(`unknown template source kind ${source.kind}`);
}

const APP_IMPORT = /import\s*\{([^}]*)\}\s*from\s*"@aura3d\/engine[^"]*"/g;

/**
 * Let `?gate-backend=webgl2|webgpu` choose the renderer of a scaffolded app, so one production build is checked on both
 * backends. Without the query the app runs exactly as shipped. Returns how many app calls now accept it.
 */
export function addBackendQuery(source) {
  let count = 0;
  const code = source.replace(APP_IMPORT, (statement, names) => {
    let wrappers = "";
    const renamed = names.replace(/(^|[\s,])(createAuraApp|createGame)(?=\s*(,|$))/g, (_all, before, name) => {
      count += 1;
      const args = name === "createAuraApp" ? "target: any, options: any" : "options: any";
      const pass = name === "createAuraApp" ? "target, gateBackend(options)" : "gateBackend(options)";
      // Same type as the original: templates type-check as part of their build.
      wrappers += `const ${name}: typeof gate_${name} = ((${args}) => (gate_${name} as any)(${pass})) as any;\n`;
      return `${before}${name} as gate_${name}`;
    });
    return wrappers ? `${statement.replace(names, () => renamed)};\n${wrappers}` : statement;
  });
  if (count === 0) return { code: source, count };
  return { count, code: `${code}\nfunction gateBackend(options: any): any {
  const backend = new URLSearchParams(location.search).get("gate-backend");
  return backend ? { ...options, renderer: { ...options.renderer, backend, allowFallback: false } } : options;
}\n` };
}

function patchBackendQuery(projectDir) {
  let count = 0;
  for (const name of readdirSync(join(projectDir, "src"), { recursive: true })) {
    if (!/\.tsx?$/.test(name)) continue;
    const file = join(projectDir, "src", name), result = addBackendQuery(readFileSync(file, "utf8"));
    if (result.count) { writeFileSync(file, result.code); count += result.count; }
  }
  if (count === 0) throw new Error("no createAuraApp or createGame call found in src");
}

/** Scaffold, install and build one template; returns the dist directory. Throws with the failing step on error. */
export async function buildTemplate(source, template, workDir, run = execFileP, { backendQuery = false, assetBase } = {}) {
  // prebuilt:<dir> - dists already built from the workspace tree (tools/agent-templates/build-templates-workspace.ts --out <dir>).
  if (source.kind === "prebuilt") { const dist = join(source.root, template, "dist"); entryPage(dist); return dist; }
  const dir = `tpl-${template}`;
  const env = { ...process.env, ...(assetBase ? { AURA3D_TEMPLATE_ASSET_BASE: assetBase } : {}) };
  for (const [step, { cmd, args, cwd }] of scaffoldCommands(source, template, dir, workDir).entries()) {
    if (step === 1 && backendQuery) patchBackendQuery(join(workDir, dir));
    try { await run(cmd, args, { cwd, env, maxBuffer: 1 << 26, timeout: 15 * 60 * 1000 }); }
    catch (e) { throw new Error(`${cmd} ${args.slice(0, 3).join(" ")} failed: ${[e.stdout, e.stderr || e.message].join("\n").split("\n").filter((l) => l.trim()).slice(-6).join(" | ")}`); }
  }
  const dist = join(workDir, dir, "dist");
  entryPage(dist);
  return dist;
}

/** Page a template is served at: `index.html`, else the single `*.html` route the build emitted (animation-studio builds only `live-route.html`). */
export function entryPage(dist) {
  if (existsSync(join(dist, "index.html"))) return "";
  const pages = existsSync(dist) ? readdirSync(dist).filter((n) => n.endsWith(".html")) : [];
  if (pages.length === 1) return pages[0];
  throw new Error(pages.length ? `build produced no dist/index.html (found ${pages.join(", ")})` : "build produced no dist/index.html");
}
