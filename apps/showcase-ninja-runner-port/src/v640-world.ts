/**
 * Aura3D 6.4.1 route wrapper for Shadowstep Gauntlet (`showcase-ninja-runner-port`).
 * Augments the base course scene with v6.4.0 living-world sakura/bamboo leaves,
 * Kuramoto twilight lantern fireflies, rooftop dojo neon marquees, and dash-slash
 * refractive shockwave rings while keeping 100% of the base sim & controls intact.
 */
import { effects, prefabs, world, type AuraApp } from "@aura3d/engine";
import { groundFrame, laneOffset } from "../../../examples/ninja-runner-port/course";
import type { SimEvent, SimState } from "../../../examples/ninja-runner-port/sim";
import {
  ACTOR_COUNT,
  buildWorld as baseBuildWorld,
  loadActors,
  type ActorAssets,
  type World,
  type WorldOptions,
  type WorldRuntime
} from "../../../examples/ninja-runner-port/world";

export { ACTOR_COUNT, loadActors, type ActorAssets, type World, type WorldOptions, type WorldRuntime };

const SHOCKWAVE_EVENTS = new Set([
  "dash",
  "kill",
  "break",
  "ram",
  "windImpact",
  "cloneStrike",
  "deflect",
  "armorBreak",
  "form",
  "unlock"
]);

export function buildWorld(options: WorldOptions): World {
  const base = baseBuildWorld(options);
  const scene = base.scene;

  // 1. Swirling cherry-blossom & bamboo leaves (`world.leaves`, lightweight 56 count).
  const leavesNode = {
    ...world.leaves({
      id: "ninja-v64-leaves",
      name: "ninja-v64-leaves",
      preset: "sakura",
      count: 56,
      windTurbulence: 1.4,
      swirlRadius: 15,
      height: 9.5,
      windDirection: [0.85, -0.08, 0.45],
      seed: 6431
    }).toJSON(),
    runtime: { id: "ninja-v64-leaves" }
  };
  scene.add(leavesNode);

  // 2. Kuramoto phase-synchronized twilight lantern fireflies (`world.fireflies`, 52 count).
  const firefliesNode = {
    ...world.fireflies({
      id: "ninja-v64-fireflies",
      name: "ninja-v64-fireflies",
      count: 52,
      color: "#ffd166",
      syncPulse: 1.9,
      area: [20, 6.2, 22],
      baseFrequency: 2.1,
      seed: 6432
    }).toJSON(),
    runtime: { id: "ninja-v64-fireflies" }
  };
  scene.add(firefliesNode);

  // 3. Rooftop dojo neon marquees (`prefabs.neonSign`) facing the runner cleanly above the torii gate.
  const dojoGate = groundFrame(24, 0, 7.1);
  const dojoYaw = dojoGate.heading;
  scene.add(
    prefabs.neonSign({
      id: "ninja-v64-dojo-marquee",
      name: "ninja-v64-dojo-marquee",
      text: "DOJO",
      color: "#ff3d6e",
      flicker: "buzz",
      emissive: 5.8,
      letterHeight: 1.25,
      tubeRadius: 0.046,
      backingFrame: false,
      tubeLight: false,
      seed: 6433
    }).position(dojoGate.x, dojoGate.y, dojoGate.z).rotate(0, dojoYaw, 0)
  );

  const roofSign = groundFrame(96, -7.2, 6.8);
  const roofYaw = roofSign.heading - Math.PI * 0.12;
  scene.add(
    prefabs.neonSign({
      id: "ninja-v64-rooftop-neon",
      name: "ninja-v64-rooftop-neon",
      text: "SHADOW",
      color: "#38f0ff",
      flicker: "steady",
      emissive: 5.4,
      letterHeight: 1.05,
      tubeRadius: 0.04,
      backingFrame: false,
      tubeLight: false,
      seed: 6434
    }).position(roofSign.x, roofSign.y, roofSign.z).rotate(0, roofYaw, 0)
  );

  // 4. Refractive shockwave ring (`effects.shockwave`) on dash-slash impacts.
  const slashShockwave = effects.shockwave({
    name: "ninja-v64-shockwave",
    origin: [0, -500, 0],
    maxRadius: 5.8,
    distortion: 0.42,
    duration: 0.48,
    ringWidth: 0.14,
    chromaticSplit: 0.22,
    tint: "#ff5c8a"
  });
  slashShockwave.update(1.0);
  const shockJson = slashShockwave.toJSON();
  const shockMat = shockJson.material?.kind === "custom" && shockJson.material.custom
    ? (() => {
        const swU = slashShockwave.shockwave.getUniforms();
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
  scene.add({ ...shockJson, material: shockMat, frustumCulled: false, runtime: { id: "ninja-v64-shockwave" } });

  return {
    scene,
    bind(app: AuraApp): WorldRuntime {
      const inner = base.bind(app);
      const leavesHandle = app.nodes.get("ninja-v64-leaves");
      const firefliesHandle = app.nodes.get("ninja-v64-fireflies");
      const shockHandle = app.nodes.get("ninja-v64-shockwave");
      let shockActive = false;

      return {
        ...inner,
        update(state: SimState, dt: number, time: number, events: readonly SimEvent[]): void {
          inner.update(state, dt, time, events);

          // Anchor sakura leaves & lantern fireflies smoothly ahead of the runner.
          const anchor = groundFrame(state.s + 9, 0, 0);
          leavesHandle?.setPosition(anchor.x, anchor.y, anchor.z);
          firefliesHandle?.setPosition(anchor.x, anchor.y + 0.4, anchor.z);

          if (!options.reducedMotion) {
            for (const ev of events) {
              if (!SHOCKWAVE_EVENTS.has(ev.type)) continue;
              const es = typeof ev.s === "number" ? ev.s : state.s;
              const lat = typeof ev.lane === "number" ? ev.lane * laneOffset(es) : state.x;
              const f = groundFrame(es, lat, Math.max(0.4, state.y + 0.85));
              slashShockwave.trigger([f.x, f.y, f.z]);
              shockActive = true;
              const sw = slashShockwave.shockwave;
              shockHandle?.setPosition(f.x, f.y, f.z);
              shockHandle?.setUniform?.("u_shockOrigin", [f.x, f.y, f.z]);
              shockHandle?.setUniform?.("u_shockParams", [Math.max(0.15, sw.getCurrentRadius()), sw.getProgress(), sw.getCurrentDistortion(), sw.ringWidth]);
              break;
            }
          }

          if (shockActive) {
            const progress = slashShockwave.update(Math.max(0, Math.min(0.1, dt)));
            const sw = slashShockwave.shockwave;
            shockHandle?.setUniform?.("u_shockOrigin", [sw.origin[0], sw.origin[1], sw.origin[2]]);
            shockHandle?.setUniform?.("u_shockParams", [sw.getCurrentRadius(), progress, sw.getCurrentDistortion(), sw.ringWidth]);
            if (progress >= 1) shockActive = false;
          }
        }
      };
    }
  };
}
