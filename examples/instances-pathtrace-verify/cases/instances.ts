/**
 * `instances.model` draw-option cases for the instances / path-trace / reflection verification route.
 * Every case uses the same 20 x 20 forest (or rock field) so the options can be compared shot for shot.
 */
import { camera, defineAuraAssets, instances, lights, material, primitives, scene } from "@aura3d/engine";

type Vec3 = [number, number, number];

// The GLBs reference `Textures/colormap.png` next to themselves; `public/assets/Textures` ships it beside the built files.
const assets = defineAuraAssets({
  tree: { type: "model", format: "glb", url: new URL("../../../assets/library/environments/nature/kenney-mini-forest-tree.glb", import.meta.url).pathname, hash: "sha256-0075d5059c1ea855fecc1dba3c6262c3a01924c50b971ddde2eb8b0b5a62851a", integrity: { version: 1, digest: "sha256-0075d5059c1ea855fecc1dba3c6262c3a01924c50b971ddde2eb8b0b5a62851a", dependencies: { "Textures/colormap.png": "sha256-319f1087d8ed50a8794f9a8179f64671d5595f2365fdf3e47ec2d4eb74dba20f" }, requireDependencies: true } },
  rocks: { type: "model", format: "glb", url: new URL("../../../assets/library/environments/nature/kenney-mini-forest-rocks-high.glb", import.meta.url).pathname, hash: "sha256-226728a03989a1ce52ea64b55e3d9e2ff89004f7eaca9f74c2fafda7c84bbe49", integrity: { version: 1, digest: "sha256-226728a03989a1ce52ea64b55e3d9e2ff89004f7eaca9f74c2fafda7c84bbe49", dependencies: { "Textures/colormap.png": "sha256-319f1087d8ed50a8794f9a8179f64671d5595f2365fdf3e47ec2d4eb74dba20f" }, requireDependencies: true } }
} as never) as unknown as { tree: never; rocks: never };

/** Deterministic jittered grid: `side` x `side` instances `spacing` metres apart, centred on the origin. */
function grid(side: number, spacing: number, scale: [number, number] = [2.5, 3.5]) {
  let seed = 7;
  const rand = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  const out: { position: Vec3; rotation: Vec3; scale: number }[] = [];
  for (let z = 0; z < side; z += 1) {
    for (let x = 0; x < side; x += 1) {
      out.push({
        position: [(x - side / 2) * spacing + (rand() - 0.5) * spacing * 0.6, 0, -z * spacing + (rand() - 0.5) * spacing * 0.6],
        rotation: [0, rand() * Math.PI * 2, 0],
        scale: scale[0] + rand() * (scale[1] - scale[0])
      });
    }
  }
  return out;
}

const ground = () => primitives.plane({ name: "ground", size: [600, 1, 600], position: [0, 0, -150], material: material.pbr({ color: "#4f5d36", roughness: 0.95 }) });
const sun = () => lights.sun({ elevationDeg: 35, azimuthDeg: 30, intensity: 3, castShadow: true } as never);
const view = (position: Vec3, target: Vec3, fov = 55) => camera.perspective({ position, target, fov, far: 3000 } as never);
const forest = (options: Record<string, unknown>, side = 20, spacing = 6) =>
  instances.model(assets.tree, { name: "forest", transforms: grid(side, spacing), ...options } as never).runtime({ id: "forest" });

const LOD = { levels: [{ maxDistance: 25 }, { maxDistance: 60 }, { maxDistance: 120 }], hysteresis: 2 };

export const instanceCases: Record<string, () => ReturnType<typeof scene>> = {
  /** Reference: every option off (full-detail instanced draw). */
  "inst-reference": () => scene().add(forest({})).add(sun()).add(ground()).camera(view([0, 6, 12], [0, 2, -60])),
  /** Three mesh levels, impostor cards beyond 120 m. */
  "inst-lod-impostor": () => scene().add(forest({ lod: LOD, impostor: "auto" })).add(sun()).add(ground()).camera(view([0, 6, 12], [0, 2, -60])),
  /** Mesh levels only: instances beyond the last level are culled. */
  "inst-lod-cull": () => scene().add(forest({ lod: { levels: [{ maxDistance: 30 }, { maxDistance: 70 }] } })).add(sun()).add(ground()).camera(view([0, 6, 12], [0, 2, -60])),
  /** Camera dollies through the forest: levels switch per instance, no holes, no flicker (hysteresis). */
  "inst-lod-dolly": () => scene().add(forest({ lod: LOD, impostor: "auto" })).add(sun()).add(ground()).camera(view([0, 6, 12], [0, 2, -60])),
  /** Impostor band from 40 m without lod (object form: band distance + 144-view bake). */
  "inst-impostor-band": () => scene().add(forest({ impostor: { atlas: "auto", distance: 40, views: 144, tileResolution: 48 } })).add(sun()).add(ground()).camera(view([0, 8, 30], [0, 3, -40])),
  /** Static merge per 24 m chunk: same image as the reference with far fewer draws. */
  "inst-static": () => scene().add(forest({ static: true, chunkSize: 24 })).add(sun()).add(ground()).camera(view([0, 6, 12], [0, 2, -60])),
  /** Static merge with LOD: each chunk switches level as a whole. */
  "inst-static-lod": () => scene().add(forest({ static: true, chunkSize: 24, lod: LOD })).add(sun()).add(ground()).camera(view([0, 6, 12], [0, 2, -60])),
  /** Chunk frustum culling: camera looks left, only the left chunks are visible. */
  "inst-chunks": () => scene().add(forest({ chunkSize: 12 })).add(sun()).add(ground()).camera(view([-30, 6, 12], [-90, 2, -10])),
  /** Shadow LOD 1: shadows from the reduced mesh; image matches the reference within shadow-edge detail. */
  "inst-shadow-lod1": () => scene().add(forest({ shadowLod: "lod1", lod: LOD })).add(sun()).add(ground()).camera(view([10, 14, 20], [0, 0, -20])),
  /** Impostor shadows: every tree's shadow is its card silhouette facing the sun. */
  "inst-shadow-impostor": () => scene().add(forest({ shadowLod: "impostor" })).add(sun()).add(ground()).camera(view([10, 14, 20], [0, 0, -20])),
  /** maxInstancesPerDraw 7: same image as the reference, ceil(400 / 7) draws per mesh. */
  "inst-max-per-draw": () => scene().add(forest({ maxInstancesPerDraw: 7 })).add(sun()).add(ground()).camera(view([0, 6, 12], [0, 2, -60])),
  /** Everything at once on a 40 x 40 rock field (1600 instances, default 32 m chunks). */
  "inst-rocks-all": () => scene()
    .add(instances.model(assets.rocks, { name: "rocks", transforms: grid(40, 4, [1, 2]), lod: { levels: [{ maxDistance: 20 }, { maxDistance: 50 }] }, impostor: "auto", shadowLod: "lod1", maxInstancesPerDraw: 256 } as never).runtime({ id: "rocks" }))
    .add(sun()).add(ground()).camera(view([0, 5, 10], [0, 1, -60]))
};

/**
 * Per-frame hooks. The dolly case slides the whole forest toward the fixed camera by up to 122 m and back over 20 s
 * (equivalent to flying the camera through it), so every instance crosses every level boundary.
 */
export const instanceFrameHooks: Record<string, (app: unknown, t: number) => void> = {
  "inst-lod-dolly": (app, t) => {
    const z = 61 * (1 - Math.cos((t / 20) * Math.PI * 2));
    const handle = (app as { nodes: { get(id: string): { setPosition(x: number, y: number, z: number): unknown } | undefined } }).nodes.get("forest");
    handle?.setPosition(0, 0, z);
  }
};
