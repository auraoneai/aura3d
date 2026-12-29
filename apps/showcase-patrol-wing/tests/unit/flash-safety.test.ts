import { beforeAll, describe, expect, it } from "vitest";
import { FxPrimitivePool } from "@aura3d/engine/game";
import { PATROL_SHOCKWAVE_GAP, buildPatrolShockwaveNodes, stepPatrolShockwaves, triggerPatrolShockwave } from "../../src/coastalAtmosphere";
import { FLIGHT_DT } from "../../src/gameplay/flight";
import { PatrolSortie } from "../../src/gameplay/sortie";
import { FLASH_SPREAD, SPARKS, SPARK_COLOR, SPARK_KIND, carried, clearOfLens, flashSize } from "../../src/hitFx";
import { patrolPoseFor } from "../../src/scene";

const linear = (code: number): number => { const c = code / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
const luma = (hex: string): number => [0.2126, 0.7152, 0.0722].reduce((sum, w, i) => sum + w * linear(parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16)), 0);
/** Share of the view's height that one metre fills at one metre (65 degree lens). */
const PER_METRE = 1 / (2 * Math.tan((65 * Math.PI) / 360));

describe("patrol wing hit effects", () => {
  it("rings keep their distance in time, whatever the cannon does", () => {
    buildPatrolShockwaveNodes();
    const shown: number[] = [];
    let now = 0;
    const node = { setPosition: () => node, setScale: () => node, setVisible: (on: boolean) => { if (on) shown.push(now); return node; }, setUniform: () => node };
    for (; now < 5; now += 1 / 60) { triggerPatrolShockwave([0, 20, 0], () => node as never); stepPatrolShockwaves(1 / 60, () => node as never); }
    expect(shown.length).toBeGreaterThan(5);
    shown.slice(1).forEach((t, i) => expect(t - shown[i]!).toBeGreaterThan(PATROL_SHOCKWAVE_GAP - 0.03));
  });

  it("rings add less light than a flash needs", () => {
    for (const node of buildPatrolShockwaveNodes()) {
      const { material } = (node as unknown as { toJSON(): { material: { custom: { uniforms: Record<string, { value: number[] }> } } } }).toJSON(), { u_shockTint, u_shockParams } = material.custom.uniforms;
      const [r, g, b] = u_shockTint!.value as [number, number, number];
      // Brightest crest of the kit's shader: tint x (1 + 2.5 distortion + ripple), times its opacity.
      expect((0.2126 * r + 0.7152 * g + 0.0722 * b) * (1 + 0.1 * 2.5 + 0.3)).toBeLessThan(0.08);
      expect(u_shockParams!.value[2]).toBeLessThanOrEqual(0.1);
    }
  });

  it("the hit flash stays small on screen at any distance and still shows", () => {
    for (let d = 0.5; d < 40; d += 0.5) for (const life of [1, 0.5, 0]) expect((flashSize(life, d) / d) * PER_METRE).toBeLessThanOrEqual(FLASH_SPREAD * PER_METRE + 1e-9);
    expect(FLASH_SPREAD * PER_METRE).toBeLessThan(0.05);
    expect(flashSize(0, 9)).toBeGreaterThan(0.4);
    expect(luma(SPARK_COLOR)).toBeLessThan(0.25);
  });

  describe("sparks on a real autoplay patrol", () => {
    /** Largest share of the lower view covered by sparks at once, and the largest single spark (share of the view's height). */
    const measure = async (spark: "spark" | typeof SPARK_KIND, options: (forward: readonly [number, number, number], speed: number) => object, counts: { shot: number; hit: number; down: number }) => {
      const sortie = await PatrolSortie.createAsync(1), most = { single: 0, cover: 0, live: 0 };
      let pose = patrolPoseFor(sortie.flight as never);
      const pool = new FxPrimitivePool({ tier: "high", seed: 1, sinkFor: (kind) => ({
        setVisible: () => undefined,
        setInstanceTransforms: (m, count) => {
          if (kind !== spark) return;
          const e = pose.position as readonly number[], a = pose.target as readonly number[], f = [a[0]! - e[0]!, a[1]! - e[1]!, a[2]! - e[2]!], l = Math.hypot(...f);
          let cover = 0;
          for (let i = 0; i < count; i++) {
            const d = [m[i * 16 + 12]! - e[0]!, m[i * 16 + 13]! - e[1]!, m[i * 16 + 14]! - e[2]!], depth = (d[0]! * f[0]! + d[1]! * f[1]! + d[2]! * f[2]!) / l, off = Math.sqrt(Math.max(0, d[0]! ** 2 + d[1]! ** 2 + d[2]! ** 2 - depth ** 2));
            if (depth < 0.2 || off / depth > 1.25) continue;
            const size = (m[i * 16]! / depth) * PER_METRE;
            most.single = Math.max(most.single, size);
            cover += size * size;
          }
          most.cover = Math.max(most.cover, cover);
          most.live = Math.max(most.live, count);
        }
      }) });
      for (let i = 0; i < 7200 && sortie.active; i++) {
        for (const event of sortie.step({} as never, false, true).events) {
          const extra = options(sortie.flight.forward, sortie.flight.speed), eye = pose.position as readonly [number, number, number];
          const start = (at: readonly [number, number, number]) => (spark === SPARK_KIND ? clearOfLens(at, eye, sortie.flight.forward) : at);
          if (event.type === "fired") pool.burst(spark, event.muzzle, { ...extra, count: counts.shot });
          else if (event.type === "cannon-hit" && event.at) pool.burst(spark, start(event.at), { ...extra, count: counts.hit });
          else if (event.type === "drone-down") pool.burst(spark, start(event.at), { ...extra, count: counts.down });
        }
        pose = patrolPoseFor(sortie.flight as never);
        pool.tick(FLIGHT_DT);
      }
      return most;
    };
    let before = { single: 0, cover: 0, live: 0 }, now = before;
    beforeAll(async () => {
      before = await measure("spark", () => ({}), { shot: 6, hit: 8, down: 16 });
      now = await measure(SPARK_KIND, carried, SPARKS);
    }, 120_000);

    it("stay ahead of the lens instead of flying into it", () => {
      expect(now.live).toBeGreaterThanOrEqual(SPARKS.down);
      expect(now.single).toBeLessThan(0.08);
      expect(now.cover).toBeLessThan(before.cover * 0.2);
    });
  });
});
