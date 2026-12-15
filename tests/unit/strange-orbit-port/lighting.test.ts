import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { createProductionRuntimeEnvironment } from "../../../packages/engine/src/agent-api/compiler/environment";
import { ENVIRONMENT_INTENSITY, buildWorld } from "../../../examples/strange-orbit-port/world";
import { GOUACHE_SKY_GRADIENT, LOOKS } from "../../../examples/strange-orbit-port/art/look";
import { mineralSpec, skySpec, solidSpec, trackSpec } from "../../../examples/strange-orbit-port/materials";

type Node = {
  kind: string;
  light?: string;
  environment?: string;
  intensity?: number;
  background?: unknown;
  name?: string;
  shadow?: unknown;
  color?: string;
  capture?: unknown;
  castShadow?: boolean;
  receiveShadow?: boolean;
  renderOrder?: number;
  captureEnvironment?: boolean;
  affectsFog?: boolean;
  spec?: {
    model?: string;
    zenith?: string;
    horizon?: string;
    ground?: string;
    mid?: readonly unknown[];
    sun?: { elevationDeg?: number; azimuthDeg?: number };
  };
};

/**
 * LIGHT-01 / SO-4 (lane G15): since 4.5.0 a lights-only scene gets no implicit environment, so the lit procedural riders and
 * props of Craterline GP need explicit image-based fill. `?look=original` keeps the 4.6.1 rig: neutral environment next
 * to the hemisphere, key and fill, the intensity calibrated with the hemisphere on.
 * GU47 WP-25 (SO47-L1/L2/E1): the gouache look rakes an 18-degree key with 3 PCSS cascades, adds the planetshine
 * directional and captures the painted sky into the probe.
 */
describe("strange-orbit-port lighting (look=original)", () => {
  const snapshot = buildWorld({ vehicle: "bike", rider: 0, quality: "low", look: "original" }).scene.toJSON();
  const nodes = snapshot.nodes as readonly Node[];

  it("authors a neutral environment without a background, next to the hemisphere, key and fill", () => {
    const envs = nodes.filter((n) => n.kind === "environment");
    expect(envs).toHaveLength(1);
    expect(envs[0]).toMatchObject({ environment: "neutral", intensity: ENVIRONMENT_INTENSITY, background: false });
    expect(nodes.filter((n) => n.kind === "light").map((n) => n.light).sort()).toEqual(["directional", "directional", "hemisphere"]);
  });

  it("restores image-based fill instead of the lights-only path", () => {
    const env = createProductionRuntimeEnvironment(snapshot, { on: (flag) => flag === "A3D_QR_COMPILER" || flag === "A3D_QR_LIGHTING" }, { implicitFill: false });
    expect(env.preset).toBe("neutral");
    expect(env.lighting.environmentMapIntensity).toBe(ENVIRONMENT_INTENSITY);
    expect(env.lighting.environmentMapSpecularIntensity).toBe(ENVIRONMENT_INTENSITY);
  });

  it("keeps the intensity in a calibrated range", () => {
    expect(ENVIRONMENT_INTENSITY).toBeGreaterThan(0);
    expect(ENVIRONMENT_INTENSITY).toBeLessThanOrEqual(1.5);
  });

  it("keeps the original opaque nebula without a gradient sky contributor", () => {
    expect(nodes.filter((n) => n.kind === "sky")).toEqual([]);
    expect(skySpec(0, "original")).toMatchObject({ side: "double", depthWrite: false });
    expect(skySpec(0, "original").transparent).toBeUndefined();
    expect(skySpec(0, "original").blending).toBeUndefined();
  });
});

describe("strange-orbit-port lighting (gouache, GU47 WP-25)", () => {
  const high = buildWorld({ vehicle: "bike", rider: 0, quality: "high" }).scene.toJSON().nodes as readonly Node[];
  const low = buildWorld({ vehicle: "bike", rider: 0, quality: "low" }).scene.toJSON().nodes as readonly Node[];

  it("rakes one shadowed 18-degree key with 3 PCSS cascades (1 PCF cascade on Low)", () => {
    const key = high.find((n) => n.name === "key")!;
    expect(key.shadow).toMatchObject({ cascades: 3, filter: "pcss" });
    expect(low.find((n) => n.name === "key")!.shadow).toMatchObject({ cascades: 1, filter: "pcf" });
    const [x, y, z] = LOOKS.gouache.key.position;
    expect((Math.asin(y / Math.hypot(x, y, z)) * 180) / Math.PI).toBeCloseTo(18, 5);
    expect(high.filter((n) => n.kind === "light" && n.shadow && n.shadow !== false)).toHaveLength(1);
  });

  it("adds the unshadowed warm planetshine and drops the 4.6.1 cool fill", () => {
    const shine = high.find((n) => n.name === "planetshine")!;
    expect(shine).toMatchObject({ light: "directional", intensity: 0.8 });
    expect(shine.shadow ?? false).toBe(false);
    expect(high.find((n) => n.name === "fill")).toBeUndefined();
  });

  it("adds an unshadowed headlight spot and three red tail points (SO47-L4)", () => {
    expect(high.find((n) => n.name === "headlight")).toMatchObject({ light: "spot", color: "#fff2d8" });
    const tails = high.filter((n) => n.name?.startsWith("tail-"));
    expect(tails).toHaveLength(3);
    for (const n of [...tails, high.find((m) => m.name === "headlight")!]) expect(n.shadow ?? false).toBe(false);
  });

  it("captures the painted sky once at 128 px without a background", () => {
    const env = high.find((n) => n.kind === "environment")!;
    expect(env).toMatchObject({
      environment: "capture",
      background: false,
      capture: { resolution: 128, update: "once", include: "all", position: [0, 30, 0], near: 0.1, far: 5000 }
    });
  });

  it("layers one stylized gradient under the nebula without replacing capture or fog", () => {
    const skies = high.filter((n) => n.kind === "sky");
    expect(skies).toHaveLength(1);
    expect(skies[0]).toMatchObject({
      name: "lunar-sky-gradient",
      captureEnvironment: false,
      affectsFog: false,
      spec: { model: "gradient", zenith: GOUACHE_SKY_GRADIENT.zenith, horizon: GOUACHE_SKY_GRADIENT.horizon, ground: "#05080f", dither: true }
    });
    expect(skies[0]!.spec?.mid).toHaveLength(3);
    const [x, y, z] = LOOKS.gouache.key.position;
    const keyAzimuth = (Math.atan2(x, z) * 180) / Math.PI;
    expect(skies[0]!.spec?.sun).toMatchObject({ elevationDeg: 18, azimuthDeg: keyAzimuth });
  });

  it("keeps the sky dome out of shadows and composites the gouache nebula additively from inside", () => {
    // No negative renderOrder: a blended dome ordered before the opaque phase conflicts with the gradient's
    // after-opaque sky pass (RENDER_ORDER_PHASE_CONFLICT); the additive dome draws in the transparent phase instead.
    const dome = high.find((n) => n.name === "sky-dome");
    expect(dome).toMatchObject({ castShadow: false, receiveShadow: false });
    expect((dome as { renderOrder?: number }).renderOrder ?? 0).toBeGreaterThanOrEqual(0);
    expect(skySpec(0, "gouache")).toMatchObject({ transparent: true, blending: "additive", side: "back", depthWrite: false });
  });

  it("removes both sky layers with the existing debug switch", () => {
    vi.stubGlobal("location", new URL("https://aura3d.test/?off=sky"));
    try {
      const nodes = buildWorld({ vehicle: "bike", rider: 0, quality: "low" }).scene.toJSON().nodes as readonly Node[];
      expect(nodes.filter((n) => n.kind === "sky" || n.name === "sky-dome")).toEqual([]);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("receives cascaded shadows on every lit custom surface family", () => {
    for (const look of ["gouache", "original"] as const) {
      expect(trackSpec(look).receiveShadow, look).toBe(true);
      expect(solidSpec([1, 1, 1], [0, 0, 0], 0, 0, {}, look).receiveShadow, look).toBe(true);
      expect(mineralSpec([1, 1, 1], false, look).receiveShadow, look).toBe(true);
    }
  });

  it("uses captured environment diffuse only for gouache, with matching WebGPU twins", () => {
    for (const spec of [trackSpec, (look: "gouache" | "original") => solidSpec([1, 1, 1], [0, 0, 0], 0, 0, {}, look), (look: "gouache" | "original") => mineralSpec([1, 1, 1], false, look)]) {
      const gouache = spec("gouache");
      const original = spec("original");
      expect(gouache.glsl!.fragment).toContain("#include <a3d_ibl>");
      expect(gouache.glsl!.fragment).toContain("albedo * a3dEnvDiffuse(N) * HEMI_GAIN");
      expect(gouache.wgsl!.fragment).toContain("albedo * a3dEnvDiffuse(N) * HEMI_GAIN");
      expect(original.glsl!.fragment).not.toContain("#include <a3d_ibl>");
      expect(original.glsl!.fragment).toContain("albedo * a3dHemiLight(N) * (HEMI_GAIN / 3.14159265)");
      expect(original.wgsl!.fragment).toContain("albedo * a3dHemiLight(N) * (HEMI_GAIN / 3.14159265)");
      expect(original.wgsl!.fragment).not.toContain("a3dEnvDiffuse");
    }
  });

  it("has no light literal left in the custom shaders (SO47-L1)", () => {
    const source = readFileSync(new URL("../../../examples/strange-orbit-port/shaders.ts", import.meta.url), "utf8");
    expect(source).not.toMatch(/150\.0,\s*280\.0/);
    expect(source).toMatch(/#include <a3d_lights>/);
  });
});
