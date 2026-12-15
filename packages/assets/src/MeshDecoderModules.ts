import type { AssetDecoderId } from "./AssetDecoderRegistry.js";
import { redactAssetUrl } from "./AssetLoader.js";
import { withDecoderTimeout } from "./decoderLoad.js";
import { isDecoderWorkerScope, loadDecoderWorkerFactory, normalizeDecoderAssetUrl, type BundledWorkerDecoderAssets } from "./KTX2TranscodeWorker.js";

/**
 * meshopt resolves to the same-origin vendored ESM in browsers and to the
 * `meshoptimizer` npm package under Node/tests. The deployed URL and the Node
 * load use non-static specifiers, so a bundler never resolves them at build time.
 * The browser's second attempt names `meshoptimizer/decoder` statically: it is a
 * declared dependency of this package, and a bundler emits it as an on-demand chunk.
 */
export async function loadMeshoptModule(basePath: string, assets?: Partial<BundledWorkerDecoderAssets>, bundled?: () => Promise<Record<string, unknown>>): Promise<Record<string, unknown>> {
  if (typeof document !== "undefined" || isDecoderWorkerScope()) {
    const moduleUrl = assets?.meshoptModule ? normalizeDecoderAssetUrl(assets.meshoptModule) : `${basePath}meshopt/meshopt_decoder.mjs`;
    try {
      return (await import(/* @vite-ignore */ moduleUrl)) as Record<string, unknown>;
    } catch (deployedError) {
      // No decoder file is deployed at that URL (no Vite plugin, no copied directory). `meshoptimizer` is a
      // dependency of this package, so an application bundler emits its decoder as an on-demand chunk: a
      // meshopt-compressed glTF then loads with no decoder configuration. A deployed file still wins.
      try {
        if (!bundled) throw deployedError;
        return await bundled();
      } catch {
        throw deployedError;
      }
    }
  }
  const pkg = ["mesh", "optimizer"].join("");
  return (await import(pkg)) as Record<string, unknown>;
}

/** Node builtins are loaded through a computed specifier for the same reason. */
interface NodeBuiltins {
  readonly fs: typeof import("node:fs");
  readonly module: typeof import("node:module");
  readonly url: typeof import("node:url");
  readonly path: typeof import("node:path");
}
async function nodeBuiltins(): Promise<NodeBuiltins> {
  const spec = (name: string) => `node:${name}`;
  const [fs, mod, url, path] = await Promise.all([import(spec("fs")), import(spec("module")), import(spec("url")), import(spec("path"))]);
  return {
    fs: fs as NodeBuiltins["fs"],
    module: mod as NodeBuiltins["module"],
    url: url as NodeBuiltins["url"],
    path: path as NodeBuiltins["path"]
  };
}

/** UMD decoder bundles bind a global only under a classic `<script>` load. */
export async function loadUmdGlobal(id: AssetDecoderId, dirUrl: string, fileName: string, globalName: string, signal?: AbortSignal, assets?: Partial<BundledWorkerDecoderAssets>): Promise<unknown> {
  const url = `${dirUrl}${fileName}`;
  // The shipped glTF decoder requests its upstream wasm filename, while the
  // deployed, vendored asset is named draco_decoder.wasm.
  const locateFile = (file: string) => id === "draco" && assets?.dracoWasm && file.endsWith(".wasm")
    ? normalizeDecoderAssetUrl(assets.dracoWasm)
    : `${dirUrl}${id === "draco" && file === "draco_decoder_gltf.wasm" ? "draco_decoder.wasm" : file}`;
  if ((typeof document !== "undefined" && assets) || (typeof document === "undefined" && isDecoderWorkerScope())) {
    const bound = await loadDecoderWorkerFactory(dirUrl, fileName, globalName, id === "draco" ? assets?.dracoModule : undefined);
    if (typeof bound !== "function" && (typeof bound !== "object" || bound === null)) throw new Error(`${globalName} is not a decoder factory`);
    if (typeof bound !== "function") return bound;
    return (config?: Record<string, unknown>) => bound({ ...config, locateFile });
  }
  if (typeof document === "undefined") {
    // Node/tests: evaluate the vendored UMD copy as CJS.
    const { fs, module: nodeModule, url: nodeUrl, path: nodePath } = await nodeBuiltins();
    const { readFileSync, existsSync } = fs;
    const { createRequire } = nodeModule;
    const { fileURLToPath } = nodeUrl;
    const { dirname } = nodePath;
    const require2 = createRequire(import.meta.url);
    const candidates = [
      new URL(`../vendor/${id === "draco" ? "draco" : "basis"}/${fileName}`, import.meta.url),
      new URL(`../../vendor/${id === "draco" ? "draco" : "basis"}/${fileName}`, import.meta.url)
    ];
    const fileUrl = candidates.find((candidate) => existsSync(candidate));
    if (!fileUrl) throw new Error(`vendored ${fileName} not found next to @aura3d/assets`);
    const filePath = fileURLToPath(fileUrl);
    const code = readFileSync(fileUrl, "utf8");
    const box: { exports: Record<string, unknown> } = { exports: {} };
    new Function("module", "exports", "require", "__dirname", "__filename", code)(box, box.exports, require2, dirname(filePath), filePath);
    const bound = box.exports[globalName] ?? box.exports.default ?? box.exports;
    if (bound === undefined || (typeof bound !== "function" && typeof bound !== "object")) {
      throw new Error(`${globalName} not bound by vendored ${fileName}`);
    }
    // Emscripten MODULARIZE factories need their wasm binary fed directly.
    if (typeof bound === "function") {
      const wasmFile = fileName.replace(/\.js$/, ".wasm");
      const wasmUrl = new URL(wasmFile, fileUrl);
      return (config?: Record<string, unknown>) => {
        const cfg = { ...config, wasmBinary: existsSync(wasmUrl) ? readFileSync(wasmUrl) : undefined };
        return bound(cfg);
      };
    }
    return bound;
  }
  const script = document.createElement("script");
  let abort: (() => void) | undefined;
  try {
    return await withDecoderTimeout(
      new Promise<unknown>((resolve, reject) => {
        abort = () => reject(new Error(`script load cancelled: ${redactAssetUrl(url)}`));
        if (signal?.aborted) { abort(); return; }
        signal?.addEventListener("abort", abort, { once: true });
        script.src = url;
        script.onload = () => {
          const bound = (globalThis as Record<string, unknown>)[globalName];
          if (bound === undefined) reject(new Error(`${globalName} not bound by ${redactAssetUrl(url)}`));
          else if (typeof bound === "function") {
            resolve((config?: Record<string, unknown>) => bound({ ...config, locateFile }));
          } else resolve(bound);
        };
        script.onerror = () => reject(new Error(`script load failed: ${redactAssetUrl(url)}`));
        document.head.appendChild(script);
      }),
      `script load ${redactAssetUrl(url)}`
    );
  } finally {
    if (abort) signal?.removeEventListener("abort", abort);
    script.onload = null;
    script.onerror = null;
    script.remove?.();
  }
}
