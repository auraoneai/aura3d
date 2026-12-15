import { defineStage } from "@aura3d/engine";

export const start = defineStage({
  background: "#000000",
  camera: { fov: 50, position: [2, 2, 4], target: [0, 0.5, 0] },
  ambient: 1,
  objects: { cube: { shape: "box", color: "#d86a3a", spin: [0, 1, 0] } }
});
