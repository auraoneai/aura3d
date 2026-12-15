import { normalizeDecoderAssetUrl, normalizeDecoderBasePath, type BundledWorkerDecoderAssets } from "./KTX2TranscodeWorker.js";

/** The Vite plugin publishes this document as decoder-manifest.json and inlines
 * the same value for cold starts. Paths are relative to the decoder directory. */
export interface AuraDecoderManifest {
  readonly schemaVersion: 1;
  readonly basePath: string;
  readonly versions: Readonly<Partial<Record<"basis" | "draco" | "meshopt", string>>>;
  readonly files: Readonly<Partial<BundledWorkerDecoderAssets>>;
}

export function deploymentManifest(): AuraDecoderManifest | undefined {
  const json = (import.meta as ImportMeta & { env?: { AURA3D_DECODER_MANIFEST?: string } }).env?.AURA3D_DECODER_MANIFEST;
  return json ? JSON.parse(json) as AuraDecoderManifest : undefined;
}

/** Resolve on the page before crossing worker boundaries. No file is fetched. */
export function resolveDecoderManifest(manifest: AuraDecoderManifest, basePath = manifest.basePath): Readonly<Partial<BundledWorkerDecoderAssets>> {
  if (manifest.schemaVersion !== 1 || !manifest.files || !manifest.versions) throw new Error("Invalid decoder manifest");
  const root = normalizeDecoderBasePath(basePath);
  const result: Record<string, string> = {};
  const families = {
    basis: ["basisScript", "basisModule", "basisWasm", "basisWorker"],
    draco: ["dracoModule", "dracoWasm"],
    meshopt: ["meshoptModule"]
  } as const;
  for (const family of Object.keys(families) as (keyof typeof families)[]) {
    const version = manifest.versions[family];
    if (version === undefined) continue;
    if (typeof version !== "string" || !/^[\w.-]+$/.test(version)) throw new Error("Invalid decoder version");
    for (const key of families[family]) {
      const file = manifest.files[key];
      if (!file || typeof file !== "string" || !/^[\w-]+\/[\w.-]+\.(?:js|mjs|wasm)(?:\?v=[\w.-]+)?$/.test(file)
        || !file.startsWith(family + "/")) throw new Error(`Invalid decoder file: ${key}`);
      result[key] = normalizeDecoderAssetUrl(root + file);
    }
  }
  return Object.freeze(result);
}
