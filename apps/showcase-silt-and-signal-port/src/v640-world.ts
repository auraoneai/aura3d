/**
 * Aura3D 6.4.1 route wrapper for Duneglide (`showcase-silt-and-signal-port`).
 * Augments the base desert world with v6.4.0 wind-rippled aeolian sand dunes
 * (`world.aeolianSurface`), soaring desert hawks (`world.flock`), and wind-blown
 * desert chaff/petals (`world.leaves`).
 */
import { world, type AuraApp } from "@aura3d/engine";
import { CHAPTERS } from "../../../examples/silt-and-signal-port/chapters-data";
import type { Sim } from "../../../examples/silt-and-signal-port/sim";
import {
  buildWorld as baseBuildWorld,
  type BuildOptions,
  type World,
  type WorldRuntime
} from "../../../examples/silt-and-signal-port/world";

export { type BuildOptions, type World, type WorldRuntime };

export function buildWorld(chapter: number, buildOptions: BuildOptions = {}): World {
  const base = baseBuildWorld(chapter, buildOptions);
  const scene = base.scene;
  const ch = CHAPTERS[chapter] ?? CHAPTERS[0]!;
  const firstPt = ch.objectives[0]?.points[0];
  const baseX = firstPt?.x ?? 0;
  const baseZ = (firstPt?.z ?? -40) + 12;

  // 1. Shimmering wind-rippled aeolian desert sand surface flanking the launch basin.
  const leftX = baseX - 54;
  const leftZ = baseZ - 32;
  const leftY = base.terrain.heightAt(leftX, leftZ) - 0.65;
  scene.add(
    world.aeolianSurface({
      id: "duneglide-v64-aeolian-west",
      name: "duneglide-v64-aeolian-west",
      biome: "sand",
      glints: true,
      gusts: 0.72,
      wind: [6.8, 0.28, 2.4],
      rippleFrequency: 8.5,
      rippleAmplitude: 0.26,
      glintIntensity: 1.35,
      seed: 6451
    }).position(leftX, leftY, leftZ).scale([1.9, 1.15, 2.2])
  );

  const rightX = baseX + 54;
  const rightZ = baseZ - 48;
  const rightY = base.terrain.heightAt(rightX, rightZ) - 0.65;
  scene.add(
    world.aeolianSurface({
      id: "duneglide-v64-aeolian-east",
      name: "duneglide-v64-aeolian-east",
      biome: "sand",
      glints: true,
      gusts: 0.68,
      wind: [6.8, 0.28, 2.4],
      rippleFrequency: 9.0,
      rippleAmplitude: 0.24,
      glintIntensity: 1.3,
      seed: 6452
    }).position(rightX, rightY, rightZ).scale([1.9, 1.15, 2.2])
  );

  // 2. Soaring desert hawks (`world.flock`, lightweight 20 count).
  const hawksNode = {
    ...world.flock({
      id: "duneglide-v64-hawks",
      name: "duneglide-v64-hawks",
      preset: "birds",
      count: 20,
      bounds: [32, 9, 32],
      seed: 6453
    }).toJSON(),
    position: [baseX, base.terrain.heightAt(baseX, baseZ) + 22, baseZ - 26] as const,
    runtime: { id: "duneglide-v64-hawks" }
  };
  scene.add(hawksNode);

  // 3. Wind-blown desert chaff & petals (`world.leaves`, lightweight 48 count).
  const chaffNode = {
    ...world.leaves({
      id: "duneglide-v64-chaff",
      name: "duneglide-v64-chaff",
      preset: "autumn",
      count: 48,
      windTurbulence: 1.55,
      swirlRadius: 18,
      height: 8.5,
      windDirection: [0.92, -0.05, 0.38],
      seed: 6454
    }).toJSON(),
    position: [baseX, base.terrain.heightAt(baseX, baseZ) + 0.5, baseZ] as const,
    runtime: { id: "duneglide-v64-chaff" }
  };
  scene.add(chaffNode);

  return {
    ...base,
    scene,
    bind(app: AuraApp, bindOptions?: Parameters<World["bind"]>[1]): WorldRuntime {
      const inner = base.bind(app, bindOptions);
      const hawksHandle = app.nodes.get("duneglide-v64-hawks");
      const chaffHandle = app.nodes.get("duneglide-v64-chaff");

      return {
        ...inner,
        update(sim: Sim, dt: number, time: number, aspect: number, cut?: boolean): void {
          inner.update(sim, dt, time, aspect, cut);
          const s = sim.state;
          const groundY = base.terrain.heightAt(s.x, s.z);
          // Keep hawks circling high over the glider's canyon vista and desert chaff swirling around the dunes.
          hawksHandle?.setPosition(s.x, Math.max(groundY + 18, s.y + 12), s.z - 16);
          chaffHandle?.setPosition(s.x, Math.max(groundY + 0.2, s.y - 3.0), s.z);
        }
      };
    }
  };
}
