import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createCustomShaderMaterial } from "../../../packages/engine/src/agent-api/compiler/customMaterial";
import type { AuraCustomMaterialSpec } from "../../../packages/engine/src/agent-api/nodes/types";
import { globalShaderSource } from "../../../packages/rendering/src/index";
import { injectPortableBindings } from "../../../packages/rendering/src/WebGPUDevice";
import { groundSpec } from "../../../apps/showcase-roadster-rush/src/art/ground";
import { hexToUnit } from "../../../apps/showcase-roadster-rush/src/art/look";
import { APEX_PLUMES, APEX_PLUME_SCROLL, rearPlumeGain } from "../../../apps/showcase-roadster-rush/src/art/plume";
import { idolTrafficPaint, IDOL_TRAFFIC } from "../../../apps/showcase-roadster-rush/src/render/idolFleet";
import { SPARK_GLOW } from "../../../apps/showcase-roadster-rush/src/render/landingFx";
import { bodyMatrixFromYXZ, rotateOffsetByMat3 } from "../../../apps/showcase-roadster-rush/src/native/presentation";
import { CAR_BOX, FLAME_BOX, RoadComfort, TRAFFIC_COMFORT } from "../../../apps/showcase-roadster-rush/src/render/roadComfort";
import { contrastKept, screenSpeed } from "../../../examples/shared/motion-comfort";
import { apexRampDeckMaterial, apexRampRailMaterial } from "../../../apps/showcase-roadster-rush/src/art/paint";
import { APEX_PROCEDURAL_MATERIALS } from "../../../apps/showcase-roadster-rush/src/art/proceduralModels";
import { heroFilm } from "./heroFilm";
import { WIDE, shown, trafficFilm } from "./trafficFilm";
import { NEAR_BRAKE_BAR, NEAR_COIN, NEAR_DIM, WIDE_BRAKE_BAR, WIDE_COIN, isUpright, lightShare, metresAhead, nearTint } from "../../../apps/showcase-roadster-rush/src/render/nearDim";
import { rushFor, TOWER_RUSH_LIGHT, towerGlassSpec } from "../../../apps/showcase-roadster-rush/src/render/towers";
import { APEX_PLAYER_WAKE, HERO_WAKE, PLAYER_WAKE_COLOR, TAIL_RIBBON_COLOR, WakeTrail, heroWakeIntensity, packEnds, wakeIntensity, wakeSpec, type WakeSegment } from "../../../apps/showcase-roadster-rush/src/render/wakes";

const has = (tool: string): boolean => spawnSync(tool, ["--version"]).status === 0;
function compile(tool: string, files: Readonly<Record<string, string>>): void {
  const dir = mkdtempSync(join(tmpdir(), "flash-shader-"));
  try {
    for (const [name, source] of Object.entries(files)) writeFileSync(join(dir, name), source);
    const paths = Object.keys(files).map((name) => join(dir, name));
    for (const args of tool === "naga" ? paths.map((path) => [path]) : [paths]) {
      const r = spawnSync(tool, args, { encoding: "utf8" });
      expect(r.status, r.stdout + r.stderr).toBe(0);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const linear = (hex: string): number[] => hexToUnit(hex).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
const uniform = (spec: { readonly uniforms?: object }, name: string): unknown => ((spec.uniforms as Record<string, { value: unknown }>)[name])!.value;
const options = { life: APEX_PLAYER_WAKE.life, headWidth: APEX_PLAYER_WAKE.headWidth, tailWidth: APEX_PLAYER_WAKE.tailWidth };

/** Ribbon strength `back` metres behind the nozzle, read from the segments as the shader does. */
function strengthAt(segments: readonly WakeSegment[], nozzleZ: number, back: number): number {
  for (const s of segments) {
    const newer = s.center[2] + s.axis[2] / 2, older = s.center[2] - s.axis[2] / 2, k = (nozzleZ + back - newer) / (older - newer);
    if (k >= 0 && k <= 1) return s.strength + (s.endStrength - s.strength) * k;
  }
  return 0;
}

describe("Apex Overdrive flash safety (WCAG 2.3.1)", () => {
  it("the hero's ribbons keep a steady brightness while their points stream past the camera", () => {
    const trail = new WakeTrail(options.life, APEX_PLAYER_WAKE.segments), out: WakeSegment[] = [];
    const seen: Record<string, number[]> = { 1: [], 3: [], 6: [] };
    for (let i = 0; i < 240; i++) {
      const t = i / 120, z = -50 * t;
      trail.sample(0, 0.5, z, t);
      trail.segmentsFrom([0, 0.5, z], t, options, 1, out);
      if (t > 1) for (const back of [1, 3, 6]) seen[back]!.push(strengthAt(out, z, back));
    }
    for (const values of Object.values(seen)) {
      expect(Math.min(...values)).toBeGreaterThan(0.3);
      expect(Math.max(...values) - Math.min(...values)).toBeLessThan(0.02);
    }
  });

  it("packs both ends of a segment into one instance scale", () => {
    for (const [newer, older] of [[1, 0.8], [0.34, 0.05], [0, 0], [0.999, 1], [0.14, 0.14]] as const) {
      const packed = Math.fround(packEnds(newer, older));
      expect(packed).toBeGreaterThan(0);
      expect(Math.floor(packed) / 1000).toBeCloseTo(newer, 3);
      expect((packed - Math.floor(packed) - 0.1) / 0.8).toBeCloseTo(older, 3);
    }
  });

  it("the hero's ribbons glow softly, end before they pass under the lens and are not a saturated red", () => {
    for (const night of [1, 1.7]) expect(heroWakeIntensity(night)).toBeLessThan(wakeIntensity(night) * 0.4);
    const spec = wakeSpec(PLAYER_WAKE_COLOR, 0, [40, 90], true);
    expect(uniform(spec, "wakeNear")).toEqual([...HERO_WAKE.near]);
    expect(uniform(wakeSpec("#ff2a3c", 1, [140, 320]), "wakeNear")).toEqual([0, 0]);
    const [r, g, b] = linear(TAIL_RIBBON_COLOR) as [number, number, number], core = HERO_WAKE.core / heroWakeIntensity(1);
    expect((r + core) / (r + g + b + 3 * core)).toBeLessThan(0.8);
  });

  it("no roof mirrors the sun, and landing sparks glow well below white", () => {
    for (const type of Object.keys(IDOL_TRAFFIC) as (keyof typeof IDOL_TRAFFIC)[]) {
      const [paint] = idolTrafficPaint(type), flat = ["van", "boxtruck", "bus", "carrier"].includes(type);
      expect(paint!.roughness, type).toBeGreaterThanOrEqual(flat ? 0.75 : 0.45);
      expect(paint!.clearcoat, type).toBeLessThanOrEqual(flat ? 0.1 : 0.4);
      expect(paint!.clearcoatRoughness, type).toBeGreaterThanOrEqual(0.35);
    }
    const [r, g, b] = linear(SPARK_GLOW.emissive) as [number, number, number];
    expect((0.2126 * r + 0.7152 * g + 0.0722 * b) * SPARK_GLOW.emissiveIntensity).toBeLessThan(0.3);
  });

  const LOOK = { position: [0, 3.6, 5.2], target: [0, 0.6, -6], fov: 55 } as const, ASPECT = 16 / 9;
  function road() {
    let released = 0, added = 0;
    const comfort = new RoadComfort({ camera: { presented: () => LOOK }, post: { addPostPass: () => { added++; return () => { released++; }; }, setPassUniform: () => undefined } });
    let z = 0;
    const flat = bodyMatrixFromYXZ(0, 0, 0);
    return {
      comfort, counts: () => [added, released], jump: () => { comfort.frame(1 / 60, ASPECT, 0, 0, (z += 4000), [0, 0, -1.15], flat, 0); },
      drive: (seconds: number, speed: number, root: readonly [number, number, number] = [0, 0, -1.15], body = flat, roadY = 0) => { for (let s = 0; s < seconds; s += 1 / 60) comfort.frame(1 / 60, ASPECT, 0, 0, (z -= speed / 60), root, body, roadY); }
    };
  }
  /** A drawn point as the pass sees it: uv from the bottom left, and depth. */
  function project([x, y, z]: readonly [number, number, number]): [number, number, number] {
    const h = Math.hypot(3, 11.2), dy = y - 3.6, dz = z - 5.2, depth = (-3 * dy - 11.2 * dz) / h, ly = Math.tan((27.5 * Math.PI) / 180);
    return [0.5 + x / depth / (ly * ASPECT) / 2, 0.5 + (11.2 * dy - 3 * dz) / h / depth / ly / 2, depth];
  }

  it("evens out what rushes past, leaves the far road alone, stops with the run and ignores a restart", () => {
    const { comfort, counts, jump, drive } = road();
    const kept = (u: number, v: number, depth: number) => contrastKept(screenSpeed(comfort.uniforms, u, v, depth), TRAFFIC_COMFORT);
    drive(0.5, 0);
    expect(kept(0.9, 0.2, 5)).toBe(1);
    drive(1, 50);
    expect(kept(0.9, 0.2, 5)).toBeCloseTo(0.3, 2);
    expect(kept(0.52, 0.6, 60)).toBe(1);
    drive(1.5, 0);
    expect(kept(0.9, 0.2, 5)).toBeGreaterThan(0.99);
    jump();
    expect(Math.abs(comfort.uniforms.move[2])).toBeLessThan(0.1);
    comfort.dispose();
    expect(counts()).toEqual([4, 4]);
  });

  it("keeps the whole car and its flames sharp in every pose: cruising, dropped camera, lane change, hop, flight", () => {
    const { comfort, drive } = road();
    const poses = [[0, 0, 0, 0, 0, 0], [0.4, 0.9, 0, 0, 0, 0], [-1.2, 0.5, 0.03, 0.12, 0.1, 0.5], [1.4, 0.9, -0.05, -0.15, -0.1, 0.9], [0.3, 1.6, 0.12, 0, 0, 0.6], [0, 2.4, 0.1, 0.05, 0.3, -6]] as const;
    for (const [x, y, pitch, yaw, roll, roadY] of poses) {
      const root = [x, y, -1.15] as const, body = bodyMatrixFromYXZ(pitch, yaw, roll);
      drive(0.05, 45, root, body, roadY);
      const { subject, subjectReach, second, secondReach } = comfort.uniforms;
      for (const [box, area, reach] of [[CAR_BOX, subject, subjectReach], [FLAME_BOX, second!, secondReach!]] as const)
        for (const cx of [-box.x, box.x]) for (const cy of box.y) for (const cz of box.z) {
          const [u, v, depth] = project(rotateOffsetByMat3(root, body, [cx, cy, cz]));
          expect(Math.hypot((u - area[0]) / area[2], (v - area[1]) / area[3]), `${x},${y} outline`).toBeLessThanOrEqual(0.75);
          expect(Math.abs(depth - reach[0]) / reach[1], `${x},${y} depth`).toBeLessThanOrEqual(0.7);
        }
    }
  });

  it("keeps the truck beside the player readable: its edges smear under 1.6% of the picture at any speed, about one frame at 100 km/h", () => {
    const { comfort, drive } = road();
    for (const speed of [28, 45, 80]) {
      drive(1, speed);
      for (const point of [[2.4, 0.5, -4], [2.4, 3.4, -4], [4.8, 3.4, -1], [2.4, 1, 0]] as const) {
        const rate = screenSpeed(comfort.uniforms, ...project(point)), { seconds, longest } = TRAFFIC_COMFORT.smear;
        expect(Math.min(seconds, longest / rate) * rate).toBeLessThanOrEqual(0.016 + 1e-9);
      }
    }
    expect(TRAFFIC_COMFORT.smear.seconds).toBeLessThan(1 / 60);
  });

  it("burns the rear flames at full gain while cruising and at a steady, dimmer gain in a boost", () => {
    expect(rearPlumeGain(0.28)).toBe(APEX_PLUMES.rear.intensity);
    expect(rearPlumeGain(1)).toBeCloseTo(1.25, 6);
    expect(rearPlumeGain(1.35)).toBe(rearPlumeGain(1));
    expect(rearPlumeGain(1)).toBeGreaterThan(APEX_PLUMES.rear.intensity * 0.6);
  });

  it("the hero's ribbons and flames pass the film check in the lane changes where the brighter ribbons failed", async () => {
    // Seed 7, 26 to 41 s of a real autopilot run. The second look is what a GPU run flagged for 0.8 s.
    const [now, before] = await heroFilm(7, 15, [{}, { gain: 0.18, core: 0.034, near: [2.3, 4.8], lines: 1 }], 26);
    expect(before!.seconds).toBeGreaterThan(0.5);
    expect(now!.seconds).toBe(0);
    expect(now!.area).toBeLessThan(0.2);
  }, 240_000);

  it("the painted edge lines pass the film check with the trails in the quickest lane changes, and failed at their old brightness", async () => {
    const [now, before] = await heroFilm(5, 5, [{}, { lines: 1 }], 38);
    expect(before!.seconds).toBeGreaterThan(0.2);
    expect(now!.seconds).toBe(0);
    expect(now!.area).toBeLessThan(0.2);
  }, 240_000);

  it("coin rows and brake bars pass the film check on a phone in the runs where they failed at full light", async () => {
    // The live game was flagged for 2.1 of 15 s at 390 x 844, mostly by coins crossing one spot after the other.
    const near = { coin: (m: number) => lightShare(NEAR_COIN, m), bar: (m: number) => lightShare(NEAR_BRAKE_BAR, m) };
    for (const seed of [11, 5]) {
      const [now, before] = await trafficFilm(seed, 30, [near, {}], 4);
      expect(before!.seconds, `seed ${seed}`).toBeGreaterThan(0.5);
      expect(now!.seconds, `seed ${seed}`).toBe(0);
      expect(now!.area, `seed ${seed}`).toBeLessThan(0.15);
    }
  }, 240_000);

  it("coin rows pass the film check on a wide screen too, dimmed less there, in the runs where they failed at full light", async () => {
    // The live game was flagged for 0.3 of 15 s at 960 x 540: a row of coins past pale truck roofs.
    const near = { coin: (m: number) => lightShare(WIDE_COIN, m), bar: (m: number) => lightShare(WIDE_BRAKE_BAR, m) };
    for (const seed of [8, 7]) {
      const [now, before] = await trafficFilm(seed, 40, [near, {}], 4, undefined, WIDE);
      expect(before!.seconds, `seed ${seed}`).toBeGreaterThan(0.3);
      expect(now!.seconds, `seed ${seed}`).toBe(0);
      expect(now!.area, `seed ${seed}`).toBeLessThan(0.15);
    }
    for (const [wide, phone] of [[WIDE_COIN, NEAR_COIN], [WIDE_BRAKE_BAR, NEAR_BRAKE_BAR]] as const) wide.forEach((v, i) => expect(v).toBeGreaterThan(phone[i]!));
    const [r, g, b] = shown([1, 0.45, 0.03].map((v, i) => v * WIDE_COIN[i]!), 0);
    expect(r).toBeGreaterThan(145); expect(r).toBeGreaterThan(g * 1.3); expect(g).toBeGreaterThan(b * 2.5);
  }, 240_000);

  it("near coins stay gold and brake bars red, both well above the road, and far ones keep all their light", () => {
    const light = (c: readonly number[]): number => { const [r, g, b] = c.map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4)) as [number, number, number]; return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
    const lit = (scene: readonly number[], share: readonly number[], fade: number) => shown(scene.map((v, i) => v * share[i]!), fade);
    for (const fade of [0, 1]) {
      const coin = lit([1, 0.45, 0.03], NEAR_COIN, fade), bar = lit([4.4, 0.12, 0.13], NEAR_BRAKE_BAR, fade);
      expect(coin[0]).toBeGreaterThan(coin[1] * 1.3); expect(coin[1]).toBeGreaterThan(coin[2] * 3);
      expect(bar[0]).toBeGreaterThan(180); expect(bar[0]).toBeGreaterThan(Math.max(bar[1], bar[2]) * 2);
      for (const c of [coin, bar]) expect((light(c) + 0.05) / (0.006 + 0.05)).toBeGreaterThan(2);
    }
    expect(lightShare(NEAR_COIN, NEAR_DIM[1])).toEqual([1, 1, 1]);
    expect(nearTint(NEAR_COIN)(0.7, -80)).toBe("#ffffff");
    expect(metresAhead(3.6, 5.2)).toBeCloseTo(0, 6);
    expect([[390, 844], [844, 390], [1280, 720], [0, 0]].map(([w, h]) => isUpright(w!, h!))).toEqual([true, false, false, false]);
  });

  it("coins glow gold instead of white, and the carrier beside the lens has no mirror rails and a darker deck", () => {
    const coin = APEX_PROCEDURAL_MATERIALS.boltCrystalHardwarePbr() as { emissive?: string; emissiveIntensity?: number }, [r, g, b] = linear(coin.emissive!) as [number, number, number];
    expect((0.2126 * r + 0.7152 * g + 0.0722 * b) * coin.emissiveIntensity!).toBeLessThan(0.7);
    expect((apexRampRailMaterial() as { roughness?: number }).roughness).toBeGreaterThan(0.5);
    expect(idolTrafficPaint("carrier")[0]!.color).toBe("#d0d0d0");
    expect(idolTrafficPaint("boxtruck")[0]!.color).toBeUndefined();
  });

  it("plumes breathe and scroll under three times a second", () => {
    // the noise repeats once a cell, the Rocket Send bands 9 / 2 pi times per scroll unit
    expect((APEX_PLUME_SCROLL * 9) / (2 * Math.PI)).toBeLessThan(3);
  });

  it("near city lights and tower windows are fully settled at road speed, and still at rest", () => {
    expect(rushFor(0)).toBe(0);
    expect(rushFor(18)).toBe(1);
    for (const source of [groundSpec(), towerGlassSpec("slab")]) for (const code of [source.glsl.fragment, source.wgsl!.fragment]) expect(code).toMatch(/blurNear = .*rush/);
  });

  it("near towers lose about half their light at road speed only, in both shader languages, and the ramps are burnt orange", () => {
    const { left, near } = TOWER_RUSH_LIGHT, dim = (rush: string, camera: string) => `${(1 - left).toFixed(2)} * ${rush} * (1.0 - smoothstep(${near[0].toFixed(1)}, ${near[1].toFixed(1)}, length(${camera} - vW)))`;
    expect(left).toBeLessThanOrEqual(0.55);
    for (const variant of ["slab", "stepped", "blade"] as const) {
      const spec = towerGlassSpec(variant);
      expect(spec.glsl.fragment).toContain(dim("rush", "cameraPosition"));
      expect(spec.wgsl!.fragment).toContain(dim("aura.u_rush", "aura.u_cameraPosition"));
    }
    const ramp = apexRampDeckMaterial() as { color?: string; emissiveIntensity?: number }, [r, g, b] = linear(ramp.color!) as [number, number, number];
    expect(0.2126 * r + 0.7152 * g + 0.0722 * b).toBeLessThan(0.19);
    expect(ramp.emissiveIntensity).toBeLessThan(0.1);
  });

  it.skipIf(!has("glslangValidator") || !has("naga"))("the changed programs compile as GLSL and WGSL", () => {
    const specs = { wake: wakeSpec(PLAYER_WAKE_COLOR, 0, [40, 90], true), ground: groundSpec(), tower: towerGlassSpec("stepped") };
    for (const [name, spec] of Object.entries(specs)) {
      const material = createCustomShaderMaterial(spec as AuraCustomMaterialSpec, `apex-flash-${name}`);
      try {
        const pair = globalShaderSource(material.shaderKey)!;
        compile("glslangValidator", { "p.vert": pair.vertex, "p.frag": pair.fragment });
        const wgsl = material.sources.wgsl!;
        compile("naga", { "v.wgsl": injectPortableBindings(wgsl.vertex, pair.portableBindings ?? []), "f.wgsl": injectPortableBindings(wgsl.fragment, pair.portableBindings ?? []) });
      } finally {
        material.dispose();
      }
    }
  });
});
