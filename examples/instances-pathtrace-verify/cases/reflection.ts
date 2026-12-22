/**
 * AUDIT row 37 verification cases: live `createReflectionSurface` kinds mounted as `surfaces.reflection` nodes.
 *   ?case=reflection-planar | reflection-planar-rough | reflection-glass | reflection-glass-thick
 *        | reflection-water-shallow-deep | reflection-water-moving | reflection-planar-shadow
 *        | reflection-planar-low-tier | reflection-mirror-low-tier
 * Each scene is the same on WebGL2 and WebGPU. `reflectionFrameHooks[case]` (when present) is called every frame
 * with the app and the frame time, to move runtime nodes the captures must follow. `reflectionAppOptions[case]`
 * (when present) is merged into the `createAuraApp` options; its `renderer` entry merges into the route's renderer
 * options (backend and allowFallback stay the route's).
 */
import { camera, lights, material, primitives, scene, surfaces } from "@aura3d/engine";

type Vec3 = [number, number, number];
type SceneBuilder = ReturnType<typeof scene>;
type FrameHook = (app: unknown, t: number) => void;

const view = (position: Vec3, target: Vec3, fov = 50) => camera.perspective({ position, target, fov, far: 400 } as never);
const sun = () => lights.sun({ elevationDeg: 42, azimuthDeg: 35, intensity: 3 });
const box = (name: string, size: Vec3, position: Vec3, color: string) =>
  primitives.box({ name, size, position, material: material.pbr({ color, roughness: 0.6 }) });

/** Red, green and blue posts standing on a mirror: each must appear upside down below its base. */
function mirrorScene(roughness: number): SceneBuilder {
  return scene().background("#9fc4e6")
    .add(surfaces.reflection({ kind: "planar-reflector", name: "mirror", size: [10, 10], position: [0, 0, 0], roughness, resolution: 512 }))
    .add(box("post-red", [0.8, 2.4, 0.8], [-2.2, 1.2, 0], "#e02020"))
    .add(box("post-green", [0.8, 1.6, 0.8], [0, 0.8, -1.2], "#20c040"))
    .add(box("post-blue", [0.8, 3.2, 0.8], [2.2, 1.6, 0.4], "#2050e0"))
    .add(sun())
    .camera(view([0, 3.2, 9], [0, 0.6, 0]));
}

/** A checkerboard wall behind a vertical glass pane; the pane covers the centre of the frame. */
function glassScene(thickness: number, absorption: number): SceneBuilder {
  let s = scene().background("#9fc4e6")
    .add(surfaces.reflection({ kind: "refractor-glass", name: "pane", size: [4, 3], position: [0, 1.6, 0], thickness, absorption, roughness: 0.1, distortion: 0.5, tint: "#e8f4ff", resolution: 256 }))
    .add(sun())
    .add(box("floor", [16, 0.1, 16], [0, -0.05, 0], "#6a6a66"));
  for (let ix = 0; ix < 8; ix++) for (let iy = 0; iy < 6; iy++) {
    s = s.add(box(`tile-${ix}-${iy}`, [0.8, 0.8, 0.1], [-2.8 + ix * 0.8, 0.4 + iy * 0.8, -3], (ix + iy) % 2 ? "#f0f0f0" : "#202020"));
  }
  return s.camera(view([0, 1.6, 6], [0, 1.6, 0], 45));
}

/** A sloping sea bed under a water plane: left (x < 0) shallow and clear, right deep and blue-green. */
function waterScene(): SceneBuilder {
  let s = scene().background("#9fc4e6")
    .add(surfaces.reflection({ kind: "water-refraction", name: "water", size: [24, 16], position: [0, 0, 0], resolution: 512, waterAbsorption: [0.45, 0.09, 0.06], deepColor: "#03202a" }));
  // Bed steps from 0.2 m to 6 m deep, left to right; bright sand so the absorption gradient is unmistakable.
  for (let i = 0; i < 12; i++) {
    const depth = 0.2 + (i / 11) * 5.8;
    s = s.add(box(`bed-${i}`, [2, 0.2, 16], [-11 + i * 2, -depth - 0.1, 0], "#e8d8a8"));
  }
  return s
    .add(box("tower", [1, 4, 1], [0, 2, -5], "#d03030"))
    .add(sun())
    .camera(view([0, 6, 14], [0, -0.5, 0], 55));
}

/**
 * A white wall standing on the mirror with a dark post between it and the low sun: the post's shadow falls on the
 * wall and on the floor, and the mirror must show the wall with the same shadow (captures are shadowed).
 */
function mirrorShadowScene(): SceneBuilder {
  return scene().background("#9fc4e6")
    .add(surfaces.reflection({ kind: "planar-reflector", name: "mirror", size: [12, 12], position: [0, 0, 0], resolution: 512 }))
    .add(box("wall", [6, 3, 0.3], [0, 1.5, -3], "#f2f2f2"))
    .add(box("post", [0.5, 2.6, 0.5], [0, 1.3, -1.6], "#303030"))
    .add(box("slab", [3, 0.2, 3], [3.5, 2.4, -1], "#d8d8d8"))
    .add(lights.sun({ elevationDeg: 28, azimuthDeg: 10, intensity: 3, shadow: true } as never))
    .camera(view([0, 2.4, 8], [0, 0.8, -1]));
}

export const reflectionCases: Record<string, () => SceneBuilder> = {
  "reflection-planar": () => mirrorScene(0),
  "reflection-planar-rough": () => mirrorScene(0.6),
  "reflection-glass": () => glassScene(0.05, 0.35),
  "reflection-glass-thick": () => glassScene(1.5, 1.2),
  "reflection-water-shallow-deep": () => waterScene(),
  "reflection-planar-shadow": () => mirrorShadowScene(),
  "reflection-planar-low-tier": () => mirrorScene(0),
  "reflection-mirror-low-tier": () => scene().background("#9fc4e6")
    .add(surfaces.mirror({ name: "legacy-mirror", size: [10, 10], position: [0, 0, 0], resolution: 512 }))
    .add(box("post-red", [0.8, 2.4, 0.8], [-2.2, 1.2, 0], "#e02020"))
    .add(box("post-blue", [0.8, 3.2, 0.8], [2.2, 1.6, 0.4], "#2050e0"))
    .add(sun())
    .camera(view([0, 3.2, 9], [0, 0.6, 0])),
  "reflection-water-moving": () => waterScene()
    .add(primitives.sphere({ name: "buoy", size: [1.2, 1.2, 1.2], position: [-4, 1, 2], material: material.pbr({ color: "#ffcc00" }) }).runtime({ id: "buoy" }))
};

/** Extra `createAuraApp` options per case (the low-tier cases pin the C-27 quality tier, which needs the A3D_QR_TIERS lane). */
export const reflectionAppOptions: Record<string, Record<string, unknown>> = {
  "reflection-planar-low-tier": { renderer: { quality: "low" }, qualityRebuild: { flags: { A3D_QR_TIERS: true } } },
  "reflection-mirror-low-tier": { renderer: { quality: "low" }, qualityRebuild: { flags: { A3D_QR_TIERS: true } } }
};

export const reflectionFrameHooks: Record<string, FrameHook> = {
  "reflection-water-moving": (app, t) => {
    const handle = (app as { nodes: { get(id: string): { setPosition(x: number, y: number, z: number): unknown } | undefined } }).nodes.get("buoy");
    handle?.setPosition(Math.sin(t * 0.8) * 6, 1, 2);
  }
};
