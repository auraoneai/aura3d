/** Fixture constants shared by the R187-170..373 harness (browser) and spec (Node); the spec recomputes pixels from them. */
type Vec3 = readonly [number, number, number];

export const FIXTURE = {
  size: 256,
  fov: 40,
  colorSpheres: { roughness: [0.05, 0.5, 1], x: [-1.6, 0, 1.6], camera: [0, 0, 7] as Vec3 },
  grounded: { height: 3, radius: 60, landmark: [1, 0, 2] as Vec3, landmarkDeg: 1.5, cameras: [[0, 1.6, 7], [2, 1.6, 7]] as Vec3[], targets: [[0, 0.5, 0], [2, 0.5, 0]] as Vec3[] },
  planar: { tilt: 0.3, light: [0, 6, 0.5] as Vec3, poses: [[0, 0, 0], [0.4, 0, -0.3]] as Vec3[], camera: [0, 9, 4] as Vec3 },
  sun: { hours: [8, 12, 16], camera: [0, 14, 0.01] as Vec3, oblique: [0, 12, 7] as Vec3 }
} as const;
