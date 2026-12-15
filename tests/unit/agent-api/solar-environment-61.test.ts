import { expect, test, vi } from "vitest";
import { buildColorProbe, floatToHalf } from "../../../packages/rendering/src/environment/probeBuild";
import { createRoomEnvironmentScene, sampleRoomEnvironment } from "../../../packages/rendering/src/environment/RoomEnvironmentScene";
import { lights } from "../../../packages/engine/src/agent-api/nodes/lights";
import { sky } from "../../../packages/engine/src/agent-api/nodes/sky";
import { environments } from "../../../packages/engine/src/agent-api/nodes/environments.composite";

vi.mock("../../../packages/engine/src/agent-api/nodes/environments.world", () => ({ worldEnvBuilders: {} }));
vi.mock("../../../packages/engine/src/agent-api/environmentsPrefiltered", () => ({ prefilteredEnvBuilders: {} }));
vi.mock("../../../packages/engine/src/agent-api/nodes/material", () => ({
  material: { emissive: (v: unknown) => v, pbr: (v: unknown) => v }
}));

test("R187-179 constant linear light retains chromaticity at every face and mip, independent of backdrop", () => {
  for (const rgb of [[1, 0, 0], [0, 1, 0]] as const) {
    const color = environments.color(rgb, { exposure: 2, background: false }).toJSON();
    const radiance = [2 * rgb[0], 2 * rgb[1], 0] as const;
    expect(color).toMatchObject({ environment: "color", radiance, background: false });
    const probe = buildColorProbe(radiance);
    expect(probe.sh9.slice(0, 3)).toEqual(Float32Array.from(radiance, v => v * Math.sqrt(4 * Math.PI)));
    expect(probe.sh9.slice(3).every(v => v === 0)).toBe(true);
    expect(probe.specularCube.cubeFaces).toHaveLength(6);
    for (const face of probe.specularCube.cubeFaces) {
      expect(face.mipLevels).toHaveLength(7);
      for (const mip of face.mipLevels) {
        const pixel = [...radiance, 1].map(floatToHalf);
        expect(Array.from(mip.data!).every((v, i) => v === pixel[i % 4])).toBe(true);
      }
    }
    probe.dispose();
    expect(probe.specularCube.disposed).toBe(true);
  }
  expect(() => environments.color([1, -1, 0])).toThrow();
  expect(() => environments.color([1, 1, 1], { exposure: Infinity })).toThrow();
});

test("R187-181 panel centre rays resolve all five authored radiances", () => {
  const panels = createRoomEnvironmentScene().panels;
  expect(panels.map(p => sampleRoomEnvironment(p.position))).toEqual([64, 32, 24, 16, 48].map(v => [v, v, v]));
});

test("R187-184 twelve daylight keys track their sky disc and release the shadow at dusk", async () => {
  const { physicalLightDescriptor, selectShadowedLights } = await import("../../../packages/engine/src/agent-api/compiler/lights");
  const { resolveShadowSystemConfig } = await import("../../../packages/engine/src/agent-api/compiler/shadows");
  for (let hour = 6.5; hour < 18; hour++) {
    const { nodes, sky: spec } = sky.dayNight({ hour, starLimit: 0, cloudLimit: 0 });
    if (!("sun" in spec) || !spec.sun) throw new Error("Missing sky disc");
    const a = spec.sun.azimuthDeg * Math.PI / 180;
    const e = spec.sun.elevationDeg * Math.PI / 180;
    const keys = nodes.filter(n => n.kind === "light");
    expect(keys).toHaveLength(1);
    expect(keys[0]).toMatchObject({ target: [0, 0, 0], shadow: { cascades: 2, blend: 0.1 } });
    const key = physicalLightDescriptor(keys[0]!, "sun")!;
    const [x, y, z] = key.direction;
    const config = resolveShadowSystemConfig({ nodes } as Parameters<typeof resolveShadowSystemConfig>[0], [key], "medium");
    expect(config).toMatchObject({ cascades: 2, blend: 0.1 });
    expect(x * Math.sin(a) * Math.cos(e) + y * Math.sin(e) + z * Math.cos(a) * Math.cos(e)).toBeCloseTo(-1, 6);
  }
  const night = sky.dayNight({ hour: 18 }).nodes.filter(n => n.kind === "light");
  expect(night).toMatchObject([{ shadow: false }]);
  expect(selectShadowedLights([physicalLightDescriptor(night[0]!, "moon")!], { autoSunShadow: true }).casters).toHaveLength(0);
  expect(sky.dayNight({ keyLight: false }).nodes.some(n => n.kind === "light")).toBe(false);
  expect(lights.sun({ position: [3, 4, 5], elevationDeg: -45, shadow: { cascades: 3 } }).toJSON())
    .toMatchObject({ position: [3, 4, 5], shadow: { cascades: 3, blend: 0.1 } });
});

test("R187-179 binds a synchronous owned probe without an image request", async () => {
  const { explicitEnvironmentResolution, bindPrd02EnvironmentProbe } = await import("../../../packages/engine/src/agent-api/compiler/environment");
  const { resolveQrFlags } = await import("../../../packages/engine/src/contracts/flags");
  const { MockRenderDevice } = await import("../../../packages/rendering/src/RenderDevice");
  const flags = resolveQrFlags({ options: { A3D_QR_LIGHTING: true } });
  const device = new MockRenderDevice();
  const node = environments.color([0.25, 0, 1], { exposure: 2, background: false });
  const resolution = explicitEnvironmentResolution(node.toJSON(), null)!;
  expect(resolution.background).toBe(false);
  const fetch = vi.fn();
  vi.stubGlobal("fetch", fetch);
  try {
    const binding = bindPrd02EnvironmentProbe(resolution, { device, flags, tier: "medium" });
    expect(binding.pending).toBeNull();
    expect(binding.ownsProbe).toBe(true);
    expect(binding.probe.source).toBe("color");
    expect(binding.probe.sh9[2]).toBeCloseTo(2 * Math.sqrt(4 * Math.PI));
    expect(fetch).not.toHaveBeenCalled();
    binding.probe.dispose();
  } finally {
    vi.unstubAllGlobals();
  }
});

test("R187-185 rejects dimensions that become zero or infinite in shader uniforms", () => {
  const options = { url: "panorama.hdr", radius: 30, captureHeight: 1.6 };
  expect(() => environments.grounded({ ...options, radius: 1e-60 })).toThrow(RangeError);
  expect(() => environments.grounded({ ...options, captureHeight: 1e100 })).toThrow(RangeError);
  expect(() => environments.grounded({ ...options, origin: [0, 1e80, 0] })).toThrow(RangeError);
});
