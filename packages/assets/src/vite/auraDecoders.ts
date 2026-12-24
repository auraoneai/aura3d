/** Vite deployment of Aura3D's optional same-origin decoder assets. */
import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { cp, copyFile, mkdir, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import path from "node:path";
import type { AuraDecoderManifest } from "../DecoderManifest.js";
import { leafImportHooks, type LeafImportConfig } from "./auraLeafImports.js";
import { auraPhysicsPlugin, type AuraPhysicsBuildMode } from "./auraPhysics.js";

const VENDOR_ROOT = fileURLToPath(new URL("../../vendor", import.meta.url));
const WORKER_DIR = fileURLToPath(new URL("../workers/", import.meta.url));
const WORKER_JS = path.join(WORKER_DIR, "ktx2.worker.js");
// Filesystem path for the workspace-only dev fallback (compileWorkspaceWorker),
// never a Worker URL: published packages serve WORKER_JS. Joined as a path
// because finalize-dist rejects import.meta.url URLs that name a TypeScript file.
const WORKER_TS = path.join(WORKER_DIR, "ktx2.worker.ts");
const CODECS = ["basis", "draco", "meshopt"] as const;
const DEPLOYMENT_MODULE = "virtual:aura3d-decoder-deployment";
const RESOLVED_DEPLOYMENT_MODULE = `\0${DEPLOYMENT_MODULE}`;
const MANIFEST_DEFINE = "import.meta.env.AURA3D_DECODER_MANIFEST";
const MANIFEST_FILE = "decoder-manifest.json";
const DEPLOYMENT_DEFINE = "import.meta.env.AURA3D_DECODER_BASE_PATH";
export type AuraDecoderCodec = (typeof CODECS)[number];

// The vendored codecs are classic scripts. A module worker cannot call
// importScripts, so expose the same source with a static ESM export as well.
const MODULE_CODECS: Readonly<Record<string, { source: string; name: string }>> = {
  [path.join("basis", "basis_transcoder.mjs")]: { source: path.join("basis", "basis_transcoder.js"), name: "BASIS" },
  [path.join("draco", "draco_decoder.mjs")]: { source: path.join("draco", "draco_decoder.js"), name: "DracoDecoderModule" }
};

// The glTF-only WASM omits point clouds. Publish the full Apache-2.0
// decoder from the installed draco3d dependency beside its glTF sibling.
const FULL_DRACO_MODULE = path.join("draco", "standalone.mjs");
const FULL_DRACO_WASM = path.join("draco", "standalone.wasm");
function standaloneDecoderFile(relative: string): string | Uint8Array | undefined {
  if (relative !== FULL_DRACO_MODULE && relative !== FULL_DRACO_WASM) return undefined;
  const resolve = createRequire(import.meta.url).resolve;
  if (relative === FULL_DRACO_WASM) return readFileSync(resolve("draco3d/draco_decoder.wasm"));
  const source = readFileSync(resolve("draco3d/draco_decoder_nodejs.js"), "utf8");
  return `// Google Draco 1.5.7, Apache-2.0 (LICENSE.txt). Aura3D added ESM bindings.
const module = undefined, exports = undefined, define = undefined, process = undefined;
const importScripts = globalThis.importScripts ?? (() => { throw new TypeError("importScripts unavailable"); });
${source}
export default DracoDecoderModule;
`;
}

const MIME: Readonly<Record<string, string>> = {
  ".js": "text/javascript",
  ".mjs": "text/javascript",
  ".cjs": "text/javascript",
  ".wasm": "application/wasm",
  ".json": "application/json",
  ".txt": "text/plain; charset=utf-8"
};

export interface AuraDecodersPluginOptions {
  /** Absolute same-origin URL beneath Vite's base. Defaults to `<vite-base>aura-decoders/`. */
  readonly basePath?: string;
  /**
   * On `vite build`, point imports from the Aura3D packages at the modules that declare them, so the bundler does not
   * load the rest of each package. It lowers the build's memory; the bundle holds the same code. Default `true`.
   */
  readonly narrowImports?: boolean;
  /**
   * On `vite build` with Vite 8, put the code the app needs to start in one file. Vite 8 on its own spreads it over
   * dozens, because the engine's physics uses top-level await; one file is a smaller download and a single request.
   * Ignored when the app has several pages or configures `codeSplitting` or `manualChunks` itself, and in library and
   * server-side builds. Default `true`.
   */
  readonly groupStartup?: boolean;
  /** Families to deploy; omitted means all. KTX2 requires `basis`. */
  readonly codecs?: readonly AuraDecoderCodec[];
  /**
   * Directory inside Vite's output directory that receives the decoder files. Used only with a relative Vite `base`
   * (`"./"` or `""`). By default decoders move with the page at `./aura-decoders/`.
   * To serve them at a fixed URL, supply both `outputPath` and the absolute `basePath`.
   *
   * @example
   * import { defineConfig } from "vite";
   * import { auraDecodersPlugin } from "@aura3d/assets/vite";
   *
   * export default defineConfig({
   *   base: "./",
   *   plugins: [auraDecodersPlugin({ basePath: "/my-app/aura-decoders/", outputPath: "aura-decoders" })]
   * });
   */
  readonly outputPath?: string;
}

export interface AuraDecoderDeployment {
  /** URL used as the runtime `assets.decoders.basePath`. */
  readonly basePath: string;
  /** Relative directory inside Vite's output directory. */
  readonly outputPath: string;
}

/** Parse a same-origin absolute URL pathname without allowing ambiguous segments. */
function pathSegments(value: string, label: string): string[] {
  if (!value.startsWith("/") || value.startsWith("//") || /[\\?#\u0000-\u001f\u007f]/.test(value)) {
    throw new Error(`${label} must be an absolute same-origin path without a query or fragment`);
  }
  const parts = value.slice(1).split("/");
  if (parts.at(-1) === "") parts.pop();
  if (parts.some((part) => part === "")) throw new Error(`${label} contains an empty path segment`);
  return parts.map((part) => {
    let decoded: string;
    try { decoded = decodeURIComponent(part); } catch { throw new Error(`${label} contains invalid path encoding`); }
    // Reject percent after decoding too: this prevents a proxy from turning a
    // twice-encoded slash or dot segment into a different path on a second pass.
    if (decoded === "." || decoded === ".." || /[%/:\\\u0000-\u001f\u007f]/.test(decoded)) {
      throw new Error(`${label} contains an unsafe path segment`);
    }
    return decoded;
  });
}

function urlPath(parts: readonly string[]): string {
  return `/${parts.map((part) => encodeURIComponent(part)).join("/")}${parts.length ? "/" : ""}`;
}

/** Vite treats exactly these two values as a relative base: built files then load from wherever the page is served. */
function isRelativeViteBase(value: string): boolean {
  return value === "" || value === "./";
}

/** What to set when the decoder URL cannot be derived from a relative Vite base. */
function relativeBaseMessage(viteBase: string): string {
  return `Vite base ${JSON.stringify(viteBase)} is relative, so the URL of the decoder files is not known at build time. `
    + `Either set an absolute base (for example base: "/my-app/"), or keep the relative base and pass both options: `
    + `auraDecodersPlugin({ basePath: "/my-app/aura-decoders/", outputPath: "aura-decoders" }), `
    + `where basePath is the absolute URL that <outDir>/aura-decoders is served from.`;
}

/**
 * Deployment for one Vite command. `rawBaseRelative` is true when the user's own configuration had a relative base:
 * Vite resolves that to "/" for the dev server, static preview and server-side builds, and keeps it for a client build.
 */
function resolvePluginDeployment(
  viteBase: string | undefined,
  options: AuraDecodersPluginOptions,
  command: "build" | "serve" | undefined,
  rawBaseRelative = false
): AuraDecoderDeployment {
  const base = viteBase ?? "/";
  const relative = isRelativeViteBase(base);
  if (!relative && !rawBaseRelative) {
    if (options.outputPath !== undefined) {
      throw new Error('auraDecodersPlugin outputPath applies only to a relative Vite base ("./" or ""); with an absolute base the output directory follows basePath');
    }
    return resolveAuraDecodersDeployment(base, options.basePath);
  }
  let outputPath: string | undefined;
  if (options.outputPath !== undefined) {
    if (options.outputPath.startsWith("/")) throw new Error("Decoder outputPath must be a directory relative to the Vite output directory");
    const parts = pathSegments(`/${options.outputPath}`, "Decoder outputPath");
    if (parts.length === 0) throw new Error("Decoder outputPath must name a directory inside the Vite output directory");
    outputPath = parts.join(path.sep);
  }
  if (!relative || command === "serve") {
    const served = resolveAuraDecodersDeployment(relative ? "/" : base, options.basePath);
    return outputPath === undefined ? served : { basePath: served.basePath, outputPath };
  }
  if (options.basePath === undefined && outputPath === undefined) {
    return { basePath: "./aura-decoders/", outputPath: "aura-decoders" };
  }
  if (options.basePath === undefined || outputPath === undefined) throw new Error(relativeBaseMessage(base));
  const decoder = pathSegments(options.basePath, "Decoder basePath");
  if (decoder.length === 0) throw new Error("Decoder basePath must name a directory");
  return { basePath: urlPath(decoder), outputPath };
}

/** Resolve one URL/output mapping for dev, build and static preview. */
export function resolveAuraDecodersDeployment(viteBase = "/", decoderBasePath?: string): AuraDecoderDeployment {
  if (isRelativeViteBase(viteBase)) throw new Error(relativeBaseMessage(viteBase));
  const base = pathSegments(viteBase, "Vite base");
  const decoder = decoderBasePath === undefined
    ? [...base, "aura-decoders"]
    : pathSegments(decoderBasePath, "Decoder basePath");
  if (decoder.length <= base.length || base.some((part, index) => decoder[index] !== part)) {
    throw new Error("Decoder basePath must name a directory beneath the Vite base");
  }
  return { basePath: urlPath(decoder), outputPath: decoder.slice(base.length).join(path.sep) };
}

type Request = { url?: string; method?: string };
type Response = { statusCode: number; setHeader: (key: string, value: string) => void; end: (body?: unknown) => void };
type Middleware = (req: Request, res: Response, next: () => void) => void;
type MiddlewareStack = { use: (fn: Middleware) => void };

async function compileWorkspaceWorker(): Promise<string> {
  if (!existsSync(WORKER_TS)) throw new Error(`Missing KTX2 worker source ${WORKER_TS}`);
  // This source-only path runs inside a Vite application. Published packages
  // already contain the compiled worker and do not need this transform.
  const { transformWithEsbuild } = await import("vite");
  const result = await transformWithEsbuild(readFileSync(WORKER_TS, "utf8"), WORKER_TS, {
    loader: "ts", format: "iife", target: "es2020", sourcemap: false
  });
  return result.code;
}

/** Only normalized paths under the requested codec family are served. */
function requestedFile(basePath: string, rawUrl: string | undefined, codecs: ReadonlySet<string>):
  | { kind: "other" | "invalid" | "missing" }
  | { kind: "file"; relative: string; mime: string } {
  const requestPath = (rawUrl ?? "").split("?", 1)[0]!;
  if (!requestPath.startsWith(basePath)) return { kind: "other" };
  let parts: string[];
  try { parts = pathSegments(`/${requestPath.slice(basePath.length)}`, "Decoder request"); }
  catch { return { kind: "invalid" }; }
  if (parts.length < 2 || !codecs.has(parts[0]!)) return { kind: "missing" };
  const mime = MIME[path.extname(parts.at(-1)!).toLowerCase()];
  if (!mime) return { kind: "missing" };
  return { kind: "file", relative: parts.join(path.sep), mime };
}

function fileUnder(root: string, relative: string): string | undefined {
  const candidate = path.resolve(root, relative);
  if (!candidate.startsWith(`${path.resolve(root)}${path.sep}`) || !existsSync(candidate)) return undefined;
  try {
    const realRoot = realpathSync(root);
    const real = realpathSync(candidate);
    if (!real.startsWith(`${realRoot}${path.sep}`) || !statSync(real).isFile()) return undefined;
    return real;
  } catch { return undefined; }
}

function moduleCodecSource(relative: string): string | undefined {
  const codec = MODULE_CODECS[relative];
  if (!codec) return undefined;
  const file = fileUnder(VENDOR_ROOT, codec.source);
  if (!file) return undefined;
  // Keep UMD export shims local, and retain Emscripten's worker detection in
  // hosts that omit importScripts from module workers. The codec never calls
  // this binding; it only tests whether it is a function.
  return `// Modified by Aura3D: added module bindings and a default export for ESM loading.\nconst module = undefined, exports = undefined, define = undefined;\nconst importScripts = globalThis.importScripts ?? (() => { throw new TypeError("importScripts unavailable"); });\n${readFileSync(file, "utf8")}\nexport default ${codec.name};\n`;
}

function deploymentManifest(basePath: string, selected: ReadonlySet<string>): AuraDecoderManifest {
  const provenance = JSON.parse(readFileSync(path.join(VENDOR_ROOT, "codec-provenance.json"), "utf8")) as {
    artifacts: { id: string; version: string }[];
  };
  const versions: Record<string, string> = {};
  const files: Record<string, string> = {};
  function add(family: AuraDecoderCodec, id: string, paths: Record<string, string>) {
    if (!selected.has(family)) return;
    const version = provenance.artifacts.find((entry) => entry.id === id)?.version;
    if (!version) throw new Error(`Missing decoder provenance for ${id}`);
    versions[family] = version;
    for (const [key, name] of Object.entries(paths)) files[key] = `${family}/${name}?v=${version}`;
  }
  add("basis", "basis-transcoder-js", { basisScript: "basis_transcoder.js", basisModule: "basis_transcoder.mjs", basisWasm: "basis_transcoder.wasm", basisWorker: "ktx2.worker.js" });
  add("draco", "draco-gltf-js", { dracoModule: "draco_decoder.mjs", dracoWasm: "draco_decoder.wasm" });
  add("meshopt", "meshopt-decoder-esm", { meshoptModule: "meshopt_decoder.mjs" });
  return { schemaVersion: 1, basePath, versions, files };
}

/** The dependency optimizer's defines: Vite 8 runs it with Rolldown, earlier versions with esbuild. */
interface OptimizerDefines {
  readonly esbuildOptions?: { readonly define?: Record<string, string> };
  readonly rolldownOptions?: { readonly transform?: { readonly define?: Record<string, string> } };
}
const optimizerDefine = (optimizeDeps: OptimizerDefines | undefined, name: string): string | undefined =>
  optimizeDeps?.rolldownOptions?.transform?.define?.[name] ?? optimizeDeps?.esbuildOptions?.define?.[name];

/** Rolldown's version when the hook runs under Vite 8. */
const rolldownVersion = (context: unknown): string | undefined =>
  (context as { meta?: { rolldownVersion?: string } } | undefined)?.meta?.rolldownVersion;

interface ChunkingConfig {
  readonly lib?: unknown;
  readonly ssr?: unknown;
  readonly rolldownOptions?: { readonly input?: unknown; readonly output?: unknown };
  readonly rollupOptions?: { readonly input?: unknown; readonly output?: unknown };
}
const CHUNKING_OPTIONS = ["codeSplitting", "advancedChunks", "manualChunks", "inlineDynamicImports", "preserveModules"];
/** Whether to leave the chunks alone: the app decides itself how its code is split, or has pages with different startup code. */
function configuresChunks(build: ChunkingConfig | undefined): boolean {
  const input = build?.rolldownOptions?.input ?? build?.rollupOptions?.input;
  if (typeof input === "object" && input !== null && Object.keys(input).length > 1) return true;
  const output = build?.rolldownOptions?.output ?? build?.rollupOptions?.output;
  return Boolean(build?.lib || build?.ssr) || Array.isArray(output)
    || (typeof output === "object" && output !== null && CHUNKING_OPTIONS.some((option) => (output as Record<string, unknown>)[option] !== undefined));
}
/**
 * One file with everything the entry loads before its own code runs. Following dependencies would add modules it imports
 * but does not use.
 */
const STARTUP_GROUP = { name: "start", tags: ["$initial"], includeDependenciesRecursively: false };

export function auraDecodersPlugin(options: AuraDecodersPluginOptions = {}) {
  const selected = new Set<string>(options.codecs ?? CODECS);
  for (const codec of selected) {
    if (!(CODECS as readonly string[]).includes(codec)) throw new Error(`Unknown decoder codec: ${codec}`);
  }
  let deployment = resolveAuraDecodersDeployment("/", options.basePath);
  let outDir = path.resolve("dist");
  let isBuild = false;
  let configIsResolved = false;
  let injectedBase: string | undefined;
  let injectedManifest: string | undefined;
  let rawBaseRelative = false;
  const leafs = leafImportHooks(options.narrowImports);

  function middleware(root: () => string, workspaceWorker = false): Middleware {
    return (req, res, next) => {
      const base = deployment.basePath === "./aura-decoders/" ? "/aura-decoders/" : deployment.basePath;
      const manifest = req.url?.split("?", 1)[0] === base + MANIFEST_FILE;
      const request = manifest
        ? { kind: "file" as const, relative: MANIFEST_FILE, mime: "application/json" }
        : requestedFile(base, req.url, selected);
      if (request.kind === "other") return next();
      if (req.method !== undefined && req.method !== "GET" && req.method !== "HEAD") {
        res.statusCode = 405; res.setHeader("Allow", "GET, HEAD"); res.end(); return;
      }
      if (request.kind !== "file") {
        res.statusCode = request.kind === "invalid" ? 400 : 404; res.end(); return;
      }
      if (manifest && workspaceWorker) {
        res.statusCode = 200;
        res.setHeader("Content-Type", request.mime);
        res.end(req.method === "HEAD" ? undefined : JSON.stringify(deploymentManifest(deployment.basePath, selected)));
        return;
      }
      const worker = request.relative === path.join("basis", "ktx2.worker.js");
      const moduleCodec = root() === VENDOR_ROOT ? (standaloneDecoderFile(request.relative) ?? moduleCodecSource(request.relative)) : undefined;
      if (moduleCodec !== undefined) {
        res.statusCode = 200;
        res.setHeader("Content-Type", request.mime);
        res.setHeader("X-Content-Type-Options", "nosniff");
        res.end(req.method === "HEAD" ? undefined : moduleCodec);
        return;
      }
      const file = worker && root() === VENDOR_ROOT ? (existsSync(WORKER_JS) ? WORKER_JS : undefined) : fileUnder(root(), request.relative);
      if (file) {
        res.statusCode = 200;
        res.setHeader("Content-Type", request.mime);
        res.setHeader("X-Content-Type-Options", "nosniff");
        res.end(req.method === "HEAD" ? undefined : readFileSync(file));
        return;
      }
      // Workspace development may run directly from TypeScript before the
      // assets package is built. Vite's own transform strips its types.
      if (worker && root() === VENDOR_ROOT && workspaceWorker && existsSync(WORKER_TS)) {
        void compileWorkspaceWorker().then((code) => {
          res.statusCode = 200;
          res.setHeader("Content-Type", request.mime);
          res.setHeader("X-Content-Type-Options", "nosniff");
          res.end(req.method === "HEAD" ? undefined : code);
        }).catch(() => { res.statusCode = 500; res.end(); });
        return;
      }
      res.statusCode = 404; res.end();
    };
  }

  return {
    name: "aura3d-aura-decoders",
    // The normal Vite define handles application and worker builds. The
    // optimizer runs separately and needs the same substitution for installed
    // packages prebundled in development. Both values are build-scoped data,
    // never mutable state on globalThis.
    config: {
      order: "post" as const,
      handler(this: unknown, config: { base?: string; build?: object; define?: Record<string, unknown>; optimizeDeps?: OptimizerDefines }, env?: { command?: "build" | "serve"; isSsrBuild?: boolean }) {
        rawBaseRelative = isRelativeViteBase(config.base ?? "/");
        // Vite resolves a relative base to "/" for the dev server, static preview and server-side builds.
        const resolved = resolvePluginDeployment(config.base, options, env?.isSsrBuild ? "serve" : env?.command);
        const literal = JSON.stringify(resolved.basePath);
        const existing = config.define?.[DEPLOYMENT_DEFINE];
        const optimized = optimizerDefine(config.optimizeDeps, DEPLOYMENT_DEFINE);
        if ((existing !== undefined && existing !== literal) || (optimized !== undefined && optimized !== literal)) {
          throw new Error("Conflicting Aura3D decoder deployment define");
        }
        injectedBase = resolved.basePath;
        const manifest = JSON.stringify(JSON.stringify(deploymentManifest(resolved.basePath, selected)));
        const configuredManifest = config.define?.[MANIFEST_DEFINE];
        const optimizedManifest = optimizerDefine(config.optimizeDeps, MANIFEST_DEFINE);
        if ((configuredManifest !== undefined && configuredManifest !== manifest)
          || (optimizedManifest !== undefined && optimizedManifest !== manifest)) {
          throw new Error("Conflicting Aura3D decoder manifest define");
        }
        injectedManifest = manifest;
        const define = { [DEPLOYMENT_DEFINE]: literal, [MANIFEST_DEFINE]: manifest };
        const forEsbuild = { define, optimizeDeps: { esbuildOptions: { define: { ...define } } } };
        if (!rolldownVersion(this)) return forEsbuild;
        const group = options.groupStartup !== false && env?.command === "build" && !env.isSsrBuild && !configuresChunks(config.build as ChunkingConfig);
        // Typed as the shape every supported Vite accepts; these options exist only in Vite 8's own types.
        return {
          define,
          optimizeDeps: { rolldownOptions: { transform: { define: { ...define } } } },
          ...(group ? { build: { rolldownOptions: { output: { codeSplitting: { groups: [STARTUP_GROUP] } } } } } : {})
        } as unknown as typeof forEsbuild;
      }
    },
    configResolved(config: { command?: "build" | "serve"; root?: string; base?: string; build?: { outDir?: string }; define?: Record<string, unknown>; optimizeDeps?: OptimizerDefines }) {
      configIsResolved = false;
      leafs.configResolved(config as LeafImportConfig);
      deployment = resolvePluginDeployment(config.base, options, config.command, rawBaseRelative);
      if (injectedBase !== undefined && (injectedBase !== deployment.basePath
        || config.define?.[MANIFEST_DEFINE] !== injectedManifest
        || optimizerDefine(config.optimizeDeps, MANIFEST_DEFINE) !== injectedManifest
        || config.define?.[DEPLOYMENT_DEFINE] !== JSON.stringify(injectedBase)
        || optimizerDefine(config.optimizeDeps, DEPLOYMENT_DEFINE) !== JSON.stringify(injectedBase))) {
        throw new Error("Aura3D decoder deployment changed after configuration; align Vite base and decoder defines");
      }
      isBuild = config.command === "build";
      outDir = path.resolve(config.root ?? process.cwd(), config.build?.outDir ?? "dist");
      configIsResolved = true;
    },
    buildStart: leafs.buildStart,
    transform: leafs.transform,
    resolveId(id: string) {
      return id === DEPLOYMENT_MODULE ? RESOLVED_DEPLOYMENT_MODULE : null;
    },
    load(id: string) {
      if (id !== RESOLVED_DEPLOYMENT_MODULE) return null;
      if (!configIsResolved) throw new Error("Aura3D decoder deployment requires resolved Vite configuration");
      // The resolved deployment is shared with the middleware and build copy.
      // Emit a value, not a browser/worker URL inference or global mutation.
      return `export const decoderBasePath = ${JSON.stringify(deployment.basePath)};\n`;
    },
    configureServer(server: { middlewares: MiddlewareStack }) {
      server.middlewares.use(middleware(() => VENDOR_ROOT, true));
    },
    configurePreviewServer(server: { middlewares: MiddlewareStack }) {
      server.middlewares.use(middleware(() => path.join(outDir, deployment.outputPath)));
    },
    async closeBundle() {
      if (!isBuild) return;
      const target = path.join(outDir, deployment.outputPath);
      await mkdir(target, { recursive: true });
      await writeFile(path.join(target, MANIFEST_FILE), JSON.stringify(deploymentManifest(deployment.basePath, selected)));
      for (const codec of selected) {
        await cp(path.join(VENDOR_ROOT, codec), path.join(target, codec), { recursive: true });
      }
      for (const [relative, codec] of Object.entries(MODULE_CODECS)) {
        if (!selected.has(relative.split(path.sep)[0]!)) continue;
        const source = moduleCodecSource(relative);
        if (source === undefined) throw new Error(`Missing module decoder source ${codec.source}`);
        await writeFile(path.join(target, relative), source);
      }
      if (selected.has("draco")) {
        for (const relative of [FULL_DRACO_MODULE, FULL_DRACO_WASM]) {
          await writeFile(path.join(target, relative), standaloneDecoderFile(relative)!);
        }
      }
      if (selected.has("basis")) {
        const destination = path.join(target, "basis", "ktx2.worker.js");
        if (existsSync(WORKER_JS)) await copyFile(WORKER_JS, destination);
        else await writeFile(destination, await compileWorkspaceWorker());
      }
    }
  };
}

/** Vendored decoder root, also used by non-Vite copy scripts. */
export function auraDecodersVendorRoot(): string { return VENDOR_ROOT; }

export { auraPhysicsPlugin, classifyModule, findPhysicsUsage, isRapierInitRequest, PHYSICS_ON_DEMAND_CONDITION, PHYSICS_STRIPPED_MESSAGE, PHYSICS_USAGE_PATTERN, scanModuleGraphForPhysics } from "./auraPhysics.js";
export type { AuraPhysicsBuildMode, AuraPhysicsPluginContext, AuraPhysicsPluginOptions, AuraPhysicsResolveOptions, PhysicsScanContext, PhysicsScanResult } from "./auraPhysics.js";

export interface Aura3DVitePluginOptions {
  /**
   * `auto` (default): on `vite build`, leave Rapier out of an app whose own code never mentions physics (see
   * `auraPhysicsPlugin`); `true`: always keep it; `false`: always leave it out; `lazy`: keep it but download it only
   * when the app first uses physics.
   */
  readonly physics?: AuraPhysicsBuildMode;
  /** Options for the decoder deployment (`auraDecodersPlugin`), or `false` to leave it out. */
  readonly decoders?: AuraDecodersPluginOptions | false;
}

/** The Aura3D Vite plugin set: same-origin decoder deployment (with narrowed imports) plus build-time physics selection. */
export function aura3d(options: Aura3DVitePluginOptions = {}) {
  return [
    ...(options.decoders === false ? [] : [auraDecodersPlugin(options.decoders ?? {})]),
    auraPhysicsPlugin(options.physics === undefined ? {} : { physics: options.physics })
  ];
}
