import { defineStage, material } from "@aura3d/engine";

export const start = defineStage({
  effects: false,
  pixelRatio: 1,
  background: "#182230",
  // Use the default 45-degree perspective camera at [0, 1.4, 4], looking at [0, 0.8, 0].
  camera: {},
  ambient: 0.5,
  directional: {
    position: [3, 4, 0], intensity: 3,
    shadow: { mapSize: 1024, filter: "pcf", bias: 0.001, normalBias: 0, fit: { center: [0, 0, 0], extent: 4, depth: 8 } }
  },
  objects: {
    floor: { shape: "plane", size: [6, 1, 6], color: "#8593a3" },
    cube: {
      shape: "box", position: [0, 0.5, 0], spin: [0, 1, 0],
      material: material.pbr({ color: "#d58450", metalness: 0.6, roughness: 0.35 })
    }
  }
});
