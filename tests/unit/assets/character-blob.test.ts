import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { GLTFLoader, resolveGltfDependencyUri } from "../../../packages/assets/src/GLTFLoader";
import { LoadContext } from "../../../packages/assets/src/LoadContext";

it("loads the B06 calibration bust and walking actor from opaque object URLs", async () => {
  const path = "../../../tools/bench-vs-threejs/visual/fixtures/B06/bust.mjs";
  const { bustBytes } = await import(path);
  const loader = new GLTFLoader();
  for (const [bytes, clips] of [
    [bustBytes(), ["Calibrate"]],
    [readFileSync("apps/showcase-tidebound/assets/meshy/tbMeshyAngler.glb"), ["Walk", "Run", "Idle"]]
  ] as const) {
    const url = URL.createObjectURL(new Blob([bytes], { type: "model/gltf-binary" }));
    try {
      const asset = await loader.load({ url, type: "gltf" }, new LoadContext());
      try {
        expect(asset.animations.map(clip => clip.name)).toEqual(clips);
        expect(asset.skins.length).toBeGreaterThan(0);
        expect(() => resolveGltfDependencyUri("relative.bin", url, "buffer")).toThrow();
      } finally { loader.dispose(asset); }
    } finally { URL.revokeObjectURL(url); }
  }
});
