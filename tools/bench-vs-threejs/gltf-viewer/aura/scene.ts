import { defineModelAssets, defineModelViewer } from "@aura3d/engine";

const sha256 = "09371b34608116de5842d23abe260bf11acf3e1554daf334a647eb566eee5c49";
const { refs } = defineModelAssets({ truck: { url: "/model.glb", sha256 } }, { license: "CC-BY 4.0, Cesium" });

export const start = defineModelViewer({
  asset: refs.truck,
  model: { targetHeight: 2 },
  orbit: { target: [0, 1, 0], distance: 7, pitch: 0, fov: 40, halflife: 0, far: 100 },
  background: "#1a1d24",
  ambient: 0.6,
  directional: { position: [5, 8, 4], color: "#fff4e0", intensity: 1.1 },
  resize: false,
  pixelRatio: 1,
  renderer: { backend: "webgl2", allowFallback: false },
  output: { toneMapping: "aces" }
});
