import { camera, createAuraApp, createCountedRng, effects, instances, lights, material, primitives, scene } from "@aura3d/engine";
import type { SceneHandle } from "../../shared/glue";

type V3 = [number, number, number];

// Equal albedo with the three.js arm: `Color.setHSL(h, s, l)` reads its numbers in three.js's working colour space (linear sRGB), while a
// CSS `hsl()` string is sRGB, so the same numbers were two different colours. This returns the linear colour the three.js arm uses.
function hslLinear(h: number, s: number, l: number): string {
  const q = l <= 0.5 ? l * (1 + s) : l + s - l * s, p = 2 * l - q;
  const channel = (t: number): number => { t = ((t % 1) + 1) % 1; return t < 1 / 6 ? p + (q - p) * 6 * t : t < 1 / 2 ? q : t < 2 / 3 ? p + (q - p) * 6 * (2 / 3 - t) : p; };
  return `color(srgb-linear ${channel(h + 1 / 3).toFixed(6)} ${channel(h).toFixed(6)} ${channel(h - 1 / 3).toFixed(6)})`;
}

export async function start(canvas: HTMLCanvasElement): Promise<SceneHandle> {
  const rng = createCountedRng(7);
  const TREES = 8000, ROCKS = 2000;
  const trunks: { position: V3; rotation: V3; scale: number }[] = [];
  const canopies: typeof trunks = [];
  const canopyColors: string[] = [];
  const rocks: typeof trunks = [];
  const rockColors: string[] = [];
  for (let i = 0; i < TREES; i++) {
    const x = (rng.next() - 0.5) * 160, z = (rng.next() - 0.5) * 160, s = 0.7 + rng.next() * 0.9, yaw = rng.next() * Math.PI * 2;
    trunks.push({ position: [x, 0.6 * s, z], rotation: [0, yaw, 0], scale: s });
    canopies.push({ position: [x, 2.1 * s, z], rotation: [0, yaw, 0], scale: s });
    canopyColors.push(hslLinear(0.27 + rng.next() * 0.08, 0.45, 0.2 + rng.next() * 0.12));
  }
  for (let i = 0; i < ROCKS; i++) {
    const s = 0.3 + rng.next() * 0.8;
    rocks.push({ position: [(rng.next() - 0.5) * 160, 0.25 * s, (rng.next() - 0.5) * 160], rotation: [0, rng.next() * Math.PI * 2, 0], scale: s });
    rockColors.push(hslLinear(0.08, 0.05, 0.3 + rng.next() * 0.2));
  }

  const app = createAuraApp(canvas, {
    autoStart: false,
    resize: false,
    pixelRatio: 1,
    output: { toneMapping: "aces" },
    scene: scene()
      .background("#aab8c4")
      .camera(camera.perspective({ fov: 50, near: 0.1, far: 400, position: [0, 9, 34], target: [0, 3, 0] }))
      .add(lights.hemisphere({ skyColor: "#dce8f2", groundColor: "#4d6358", intensity: 1.1 }))
      // Equal shadow work with the three.js arm: one 2048 map over a fixed box (three.js `shadow.camera` left/right/top/bottom of 45, near 1,
      // far 140) with a PCF filter, in place of `shadow: true`, which fits two cascades to the camera and so draws every caster one more
      // time. `depth: 140` was chosen by measurement over leaving it unset (see METHODOLOGY.md, "Forest shadow depth").
      .add(lights.directional({ color: "#fff4e0", intensity: 2.4, position: [30, 50, 20], shadow: { mapSize: 2048, filter: "pcf", fit: { center: [0, 0, 0], extent: 45, depth: 140 } } }))
      .add(effects.fog({ color: "#aab8c4", density: 0.012 }))
      .add(primitives.plane({ name: "ground", size: [400, 1, 400], material: material.pbr({ color: "#566b4a", roughness: 1 }) }))
      // Equal geometry with the three.js arm: the same segment counts as its CylinderGeometry(.., 6), ConeGeometry(.., 7) and
      // SphereGeometry(.., 10, 8). Without `params` Aura3D picks its own tessellation for dense instanced nodes.
      .add(instances.cylinder({ name: "trunks", size: [0.36, 1.2, 0.36], params: { radialSegments: 6 }, transforms: trunks, castShadow: true, material: material.pbr({ color: "#6b4a32", roughness: 0.95 }) }))
      // Cone compensation: the unit cone has radius 1 where the unit cylinder and sphere have radius 0.5, so `size: [1.8, ..]` alone
      // gives canopies of radius 1.8 where 0.9 is meant. `radius: 0.5` restores the 0.9. Remove it when the library's cone default is
      // corrected to 0.5 (planned parity step 7); the picture must not change when it goes.
      .add(instances.cone({ name: "canopies", size: [1.8, 2.2, 1.8], params: { radius: 0.5, radialSegments: 7 }, transforms: canopies, colors: canopyColors, castShadow: true, material: material.pbr({ color: "#ffffff", roughness: 0.85 }) }))
      .add(instances.sphere({ name: "rocks", size: [1, 1, 1], params: { widthSegments: 10, heightSegments: 8 }, transforms: rocks, colors: rockColors, castShadow: true, material: material.pbr({ color: "#ffffff", roughness: 0.9 }) }))
  });
  await app.ready();

  let t = 0;
  return {
    frame(dt) {
      t += dt;
      app.camera?.setPose({ position: [Math.sin(t * 0.15) * 12, 9, 34], target: [0, 3, 0], fov: 50 });
      app.step(dt);
    }
  };
}
