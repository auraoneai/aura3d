import type { GLTFDracoDecoderModule } from "./GLTFCompressionDecoders.js";

let installed: Promise<GLTFDracoDecoderModule> | undefined;

export async function loadStandaloneDraco(basePath: string, signal?: AbortSignal): Promise<GLTFDracoDecoderModule> {
  if (typeof document === "undefined" && typeof self === "undefined") {
    const specifier = "draco3d";
    return installed ??= import(/* @vite-ignore */ specifier).then((mod) =>
      (mod.default ?? mod).createDecoderModule() as Promise<GLTFDracoDecoderModule>
    ).catch((error) => { installed = undefined; throw error; });
  }
  const root = `${basePath}draco/`;
  const { default: factory } = await import(/* @vite-ignore */ `${root}standalone.mjs`);
  signal?.throwIfAborted();
  return factory({ locateFile: () => `${root}standalone.wasm` });
}
