/**
 * three.js r187 parity (s11): `environments.pmrem()` builds a prefiltered environment and
 * `environments.prefiltered(...)` makes it a scene's environment (three's `scene.environment = pmrem.from*(...)`).
 */
import { describe, expect, it, vi } from "vitest";
import { environments, resolveQrFlags, scene, texture } from "../../../packages/engine/src/public/index";
import { createPmremGenerator } from "../../../packages/engine/src/public/renderer";
import { bindPrd02EnvironmentProbe, explicitEnvironmentResolution, prd02EnvironmentProbeRequestKey } from "../../../packages/engine/src/agent-api/compiler/environment";
import type { AuraEnvironmentNodeV2 } from "../../../packages/engine/src/agent-api/nodes/environments";
import { EnvironmentCache, MockRenderDevice } from "../../../packages/rendering/src";
import type { EnvironmentProbe, EnvironmentProbeFactory } from "../../../packages/rendering/src/contracts";

const flat = (value: number) => ({ width: 8, height: 4, data: new Float32Array(8 * 4 * 3).fill(value) });
const nodeOf = (builder: { toJSON(): unknown }): AuraEnvironmentNodeV2 => builder.toJSON() as AuraEnvironmentNodeV2;

describe("environments.pmrem and environments.prefiltered", () => {
  it("builds environments from plain data and from texture handles", () => {
    const pmrem = environments.pmrem({ faceSize: 64 });
    const fromData = pmrem.fromEquirectangular(flat(0.5));
    const handle = texture.data({ width: 8, height: 4, format: "rgba32f", data: new Float32Array(8 * 4 * 4).fill(0.25) });
    const fromHandle = pmrem.fromEquirectangular(handle);
    expect([fromData.faceSize, fromData.mipCount, fromHandle.source]).toEqual([64, 3, "equirect"]);
    expect(fromHandle.readMip(0).faces[0]![0]).toBeCloseTo(0.25, 3);
    const cube = texture.cube([0, 1, 2, 3, 4, 5].map(() => new Float32Array(64 * 64 * 4).fill(2)));
    expect(pmrem.fromCubemap(cube).readMip(0).faces[3]![0]).toBeCloseTo(2, 3);
    pmrem.dispose();
    expect(() => pmrem.fromEquirectangular(flat(1))).toThrowError(expect.objectContaining({ code: "DISPOSED_RESOURCE" }));
  });

  it("keeps bright northern radiance above the scene for raw equirects and bottom-first textures", async () => {
    const header = new TextEncoder().encode("#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n-Y 2 +X 2\n");
    const hdr = Uint8Array.from([...header, 128, 0, 0, 131, 128, 0, 0, 131, 0, 0, 128, 129, 0, 0, 128, 129]);
    const fetchHdr = vi.fn(async () => new Response(hdr));
    vi.stubGlobal("fetch", fetchHdr);
    const pmrem = environments.pmrem({ faceSize: 64 });
    const top = [4, 0, 0, 1, 4, 0, 0, 1];
    const bottom = [0, 0, 1, 1, 0, 0, 1, 1];
    try {
      const loaded = await texture.load("https://example.test/oriented.hdr");
      const rgba = texture.data({ width: 2, height: 2, format: "rgba32f", data: Float32Array.from([...bottom, ...top]) });
      try {
        const raw = { width: 2, height: 2, data: Float32Array.from([...top, ...bottom]) };
        const poles = (source: typeof raw | typeof loaded) => {
          const { faces, faceSize } = pmrem.fromEquirectangular(source).readMip(0);
          const mid = faceSize / 2;
          const center = (mid * faceSize + mid) * 4;
          return [faces[2]!.slice(center, center + 3), faces[3]!.slice(center, center + 3)] as const;
        };
        const expected = poles(raw);
        expect(expected[0][0]!).toBeGreaterThan(expected[1][0]!);
        expect(expected[1][2]!).toBeGreaterThan(expected[0][2]!);
        expect(poles(loaded)).toEqual(expected);
        expect(poles(rgba)).toEqual(expected);
      } finally {
        loaded.dispose();
        rgba.dispose();
      }
    } finally {
      pmrem.dispose();
      vi.unstubAllGlobals();
    }
  });

  it("emits an environment node that carries the environment, with the background off by default", () => {
    const environment = createPmremGenerator({ faceSize: 64 }).fromEquirectangular(flat(1));
    const node = nodeOf(environments.prefiltered(environment, { intensity: 1.5, specularIntensity: 2, rotation: 0.5 })) as AuraEnvironmentNodeV2 & { prefiltered: unknown };
    expect(node).toMatchObject({ kind: "environment", environment: "prefiltered", intensity: 1.5, specularIntensity: 2, rotation: 0.5, background: false });
    expect(node.prefiltered).toBe(environment);
    expect(scene().add(environments.prefiltered(environment)).toJSON().nodes.some((entry) => entry.kind === "environment")).toBe(true);
    expect(() => environments.prefiltered({} as never)).toThrow(/environments.pmrem/);
  });

  it("resolves to a probe request keyed by the environment, stable across scene updates", () => {
    const pmrem = createPmremGenerator({ faceSize: 64 });
    const first = pmrem.fromEquirectangular(flat(1));
    const second = pmrem.fromEquirectangular(flat(2));
    const resolve = (environment: typeof first, options = {}) => explicitEnvironmentResolution(nodeOf(environments.prefiltered(environment, options)), null)!;
    const resolution = resolve(first, { intensity: 2, diffuseIntensity: 0.5 });
    expect(resolution).toMatchObject({ kind: "explicit", probe: { prefiltered: first.id }, intensity: 2, diffuseIntensity: 0.5, specularIntensity: 2, background: false });
    // The same environment gives the same request (no rebind per frame); another environment gives another.
    expect(resolve(first).probe).toBe(resolution.probe);
    expect(prd02EnvironmentProbeRequestKey(resolve(first).probe)).toBe(prd02EnvironmentProbeRequestKey(resolution.probe));
    expect(prd02EnvironmentProbeRequestKey(resolve(second).probe)).not.toBe(prd02EnvironmentProbeRequestKey(resolution.probe));
    expect(resolve(first, { background: true }).background).toMatchObject({ visible: true, blurriness: 0 });
    expect(resolve(first, { background: { blurriness: 0.4 } }).background).toMatchObject({ visible: false, blurriness: 0.4 });
  });

  it("binds the caller's probe without taking ownership, and falls back to the neutral room once it is disposed", () => {
    const device = new MockRenderDevice();
    const neutral = { kind: "environment-probe", dispose() {} } as unknown as EnvironmentProbe;
    const factory = { neutral: () => neutral } as unknown as EnvironmentProbeFactory;
    const cache = new EnvironmentCache(device, factory);
    const environment = createPmremGenerator({ faceSize: 64 }).fromEquirectangular(flat(1));
    const resolution = explicitEnvironmentResolution(nodeOf(environments.prefiltered(environment)), null)!;
    const binding = bindPrd02EnvironmentProbe(resolution, { device, tier: "high", flags: resolveQrFlags({ env: {} }), cache });
    expect(binding.probe).toBe(environment.probe);
    expect([binding.pending, binding.ownsProbe, binding.fallback]).toEqual([null, undefined, undefined]);
    // Releasing the bound probe through the cache (what a compiled scene does on unmount) leaves the caller's environment alive.
    cache.release(binding.probe);
    expect(environment.disposed).toBe(false);
    expect(environment.texture.disposed).toBe(false);

    environment.dispose();
    const after = explicitEnvironmentResolution(nodeOf(environments.prefiltered(environment)), null)!;
    expect(after.probe).toBe("neutral");
    // A resolution made before the disposal binds the neutral floor and reports the fallback.
    const stale = bindPrd02EnvironmentProbe(resolution, { device, tier: "high", flags: resolveQrFlags({ env: {} }), cache });
    expect(stale.probe).not.toBe(environment.probe);
    expect(stale.fallback).toBe(true);
    cache.dispose();
  });
});
