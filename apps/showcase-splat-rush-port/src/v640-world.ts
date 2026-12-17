/**
 * Aura3D 6.4.1 route wrapper for Splat Rush (`showcase-splat-rush-port`).
 * Augments the base arena scene with v6.4.0 cheering paintball arena spectators
 * (`world.crowd`), a `"SPLAT"` neon marquee (`prefabs.neonSign`), and chromatic
 * refractive shockwaves (`effects.shockwave`) on paint splashes and impacts.
 */
import { effects, prefabs, world, type AuraApp } from "@aura3d/engine";
import { COLORS, type SplatRushSim } from "../../../examples/splat-rush-port/sim";
import {
  TITLE_RAIL_SECONDS,
  buildWorld as baseBuildWorld,
  hexLinear,
  type World,
  type WorldOptions,
  type WorldRuntime,
  type WorldView
} from "../../../examples/splat-rush-port/world";

export { TITLE_RAIL_SECONDS, hexLinear, type World, type WorldOptions, type WorldRuntime, type WorldView };

export function buildWorld(options: WorldOptions): World {
  const base = baseBuildWorld(options);
  const scene = base.scene;

  // 1. `"SPLAT"` neon arena marquee (`prefabs.neonSign`) elevated cleanly above the rainbow start arch.
  scene.add(
    prefabs.neonSign({
      id: "splat-v64-marquee",
      name: "splat-v64-marquee",
      text: "SPLAT",
      color: "#ff3399",
      flicker: "steady",
      emissive: 6.2,
      letterHeight: 1.5,
      tubeRadius: 0.055,
      backingFrame: false,
      tubeLight: false,
      seed: 6441
    }).position(0, 9.6, -24)
  );

  // 2. Soaring cloud-arena sky birds (`world.flock`, 18 graceful birds above the floating skyway — zero floating mannequins).
  scene.add(
    world.flock({
      id: "splat-v64-flock",
      name: "splat-v64-flock",
      preset: "birds",
      count: 18,
      bounds: { min: [-22, 8.5, -56], max: [22, 16.5, -10] },
      minSpeed: 4.5,
      maxSpeed: 8.5,
      seed: 6442
    })
  );

  // 3. Refractive paint-splash shockwave ring (`effects.shockwave`).
  const splashShockwave = effects.shockwave({
    name: "splat-v64-shockwave",
    origin: [0, -500, 0],
    maxRadius: 5.4,
    distortion: 0.38,
    duration: 0.46,
    ringWidth: 0.15,
    chromaticSplit: 0.24,
    tint: "#ff44aa"
  });
  splashShockwave.update(1.0);
  const shockJson = splashShockwave.toJSON();
  const shockMat = shockJson.material?.kind === "custom" && shockJson.material.custom
    ? (() => {
        const swU = splashShockwave.shockwave.getUniforms();
        return {
          ...shockJson.material,
          custom: {
            ...shockJson.material.custom,
            uniforms: {
              ...shockJson.material.custom.uniforms,
              u_shockOrigin: { type: "vec3" as const, value: [...(swU.u_shockOrigin!.value as readonly number[])] },
              u_shockParams: { type: "vec4" as const, value: [...(swU.u_shockParams!.value as readonly number[])] }
            }
          }
        };
      })()
    : shockJson.material;
  scene.add({ ...shockJson, material: shockMat, frustumCulled: false, runtime: { id: "splat-v64-shockwave" } });

  return {
    ...base,
    scene,
    bind(app: AuraApp): WorldRuntime {
      const inner = base.bind(app);
      const shockHandle = app.nodes.get("splat-v64-shockwave");
      let shockActive = false;
      let prevCombo = -1;
      let prevLives = -1;
      let prevMilestone = -1;
      let prevRainbow = false;
      let lastClock = 0;

      return {
        ...inner,
        update(sim: SplatRushSim, aspect: number, view?: WorldView): void {
          inner.update(sim, aspect, view);

          const nowClock = view?.shown?.elapsed ?? sim.elapsed;
          const dt = Math.max(0, Math.min(0.05, nowClock >= lastClock ? nowClock - lastClock : 1 / 60));
          lastClock = nowClock;

          const o = sim.o;
          const playing = o.phase === "playing";
          const splashEvent =
            playing &&
            prevCombo >= 0 &&
            (o.combo > prevCombo || o.lives < prevLives || o.milestone > prevMilestone || (!prevRainbow && o.isRainbowActive));

          if (splashEvent) {
            const p = view?.shown?.player ?? sim.player;
            const bx = p.x;
            const by = Math.max(0.22, p.y * 0.45);
            const bz = p.z;
            const tintHex = COLORS[o.playerColorIndex] ?? "#ff44aa";
            const [r, g, b] = hexLinear(tintHex);
            splashShockwave.trigger([bx, by, bz]);
            shockActive = true;
            const sw = splashShockwave.shockwave;
            shockHandle?.setPosition(bx, by, bz);
            shockHandle?.setUniform?.("u_shockTint", [r, g, b]);
            shockHandle?.setUniform?.("u_shockOrigin", [bx, by, bz]);
            shockHandle?.setUniform?.("u_shockParams", [Math.max(0.15, sw.getCurrentRadius()), sw.getProgress(), sw.getCurrentDistortion(), sw.ringWidth]);
          }

          prevCombo = o.combo;
          prevLives = o.lives;
          prevMilestone = o.milestone;
          prevRainbow = o.isRainbowActive;

          if (shockActive) {
            const progress = splashShockwave.update(dt > 0 ? dt : 1 / 60);
            const sw = splashShockwave.shockwave;
            shockHandle?.setUniform?.("u_shockOrigin", [sw.origin[0], sw.origin[1], sw.origin[2]]);
            shockHandle?.setUniform?.("u_shockParams", [sw.getCurrentRadius(), progress, sw.getCurrentDistortion(), sw.ringWidth]);
            if (progress >= 1) shockActive = false;
          }
        }
      };
    }
  };
}
