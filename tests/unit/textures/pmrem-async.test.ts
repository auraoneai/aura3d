import { describe, expect, it, vi } from "vitest";
import { MockRenderDevice, type RenderTarget } from "../../../packages/rendering/src/RenderDevice";
import { Texture } from "../../../packages/rendering/src/Texture";
import { createPmremGenerator, type PmremSceneRenderer } from "../../../packages/rendering/src/environment/PmremGenerator";
import { sampleEquirect } from "../../../packages/rendering/src/environment/HdrEquirect";
import { floatToHalf } from "../../../packages/rendering/src/environment/probeBuild";
import { CUBE_FACE_BASIS } from "../../../packages/rendering/src/environment/workers/cpuPrefilter";
import { filterRadiance, type FilterRequest } from "../../../packages/rendering/src/environment/workers/pmremFilter";

const makeGenerator = () => createPmremGenerator({ faceSize: 64, samples: 4 });
const sky = () => ({ width: 2, height: 1, data: new Float32Array([3, 1.5, 0.75, 3, 1.5, 0.75]) });

describe("async environment filtering", () => {
  it("shares packed results without sharing ownership and invalidates by texture revision and settings", async () => {
    const pmrem = makeGenerator();
    const data = Uint16Array.from([3, 1.5, 0.75, 1, 3, 1.5, 0.75, 1], floatToHalf);
    const image = new Texture({ width: 2, height: 1, format: "rgba16f", data, dynamic: true });
    await pmrem.warmUpAsync();
    const [a, b] = await Promise.all([pmrem.fromEquirectangularAsync(image), pmrem.fromEquirectangularAsync(image)]);
    expect(a.texture).not.toBe(b.texture);
    a.dispose();
    expect(Array.from(b.readMip(0).faces[0]!.slice(0, 4))).toEqual([3, 1.5, 0.75, 1]);
    expect(pmrem.diagnostics).toMatchObject({ filters: 1, cacheHits: 1 });
    image.markNeedsUpdate();
    (await pmrem.fromEquirectangularAsync(image)).dispose();
    (await pmrem.fromEquirectangularAsync(image, { samples: 3 })).dispose();
    expect(pmrem.diagnostics.filters).toBe(3);
    image.dispose();
    await expect(pmrem.fromEquirectangularAsync(image)).rejects.toMatchObject({ code: "PMREM_SOURCE_CHANGED" });
    pmrem.dispose();
    expect(b.texture.disposed).toBe(false);
    b.dispose();
  });

  it("uses the worker path, reuses a warmed worker and terminates it on abort", async () => {
    const terminate = vi.fn();
    let created = 0;
    class TestWorker {
      constructor() { created++; }
      onmessage?: (event: { data: unknown }) => void;
      terminate = terminate;
      async postMessage(request: FilterRequest | null) {
        if (request?.samples === 7) return;
        const data = request ? await filterRadiance(request) : null;
        this.onmessage?.({ data });
      }
    }
    vi.stubGlobal("Worker", TestWorker);
    const pmrem = makeGenerator();
    try {
      await pmrem.warmUpAsync();
      const env = await pmrem.fromEquirectangularAsync(sky());
      expect(env.readMip(2).faces[0]![0]).toBe(3);
      env.dispose();
      const abort = new AbortController();
      const pending = pmrem.fromEquirectangularAsync(sky(), { signal: abort.signal, samples: 7 });
      await Promise.resolve();
      abort.abort();
      await expect(pending).rejects.toMatchObject({ name: "AbortError" });
      expect(created).toBe(1);
      expect(terminate).toHaveBeenCalledOnce();
    } finally { pmrem.dispose(); vi.unstubAllGlobals(); }
  });

  it("rejects invalid HDR data before filtering and cancels a non-worker run", async () => {
    const pmrem = makeGenerator();
    const cube = { faceSize: 1, faces: Array.from({ length: 6 }, () => new Float32Array(4).fill(3)) };
    for (const invalid of [-1, NaN, Infinity, 65505]) {
      cube.faces[5]![1] = invalid;
      await expect(pmrem.fromCubemapAsync(cube)).rejects.toMatchObject({ code: "PMREM_SOURCE_INVALID" });
      expect(() => pmrem.fromCubemap(cube)).toThrow(/radiance/);
    }
    expect(pmrem.diagnostics.filters).toBe(0);
    cube.faces[5]![1] = 3;
    const abort = new AbortController();
    const pending = pmrem.fromCubemapAsync(cube, { signal: abort.signal });
    abort.abort();
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
    (await pmrem.fromCubemapAsync(cube)).dispose();
    cube.faces[0]![0] = 4;
    const changed = await pmrem.fromCubemapAsync(cube, { generation: 2 });
    expect(changed.readMip(0).faces[0]![0]).toBe(4);
    changed.dispose();
    pmrem.dispose();
  });

  it("retains the +X highlight and reduces its variance at each roughness", async () => {
    const pmrem = createPmremGenerator({ faceSize: 64, samples: 32 });
    const width = 64, height = 32;
    const data = new Float32Array(width * height * 3);
    for (let y = 14; y < 18; y++) for (let x = 30; x < 34; x++) data.set([3, 1.5, 0.75], (y * width + x) * 3);
    const env = await pmrem.fromEquirectangularAsync({ width, height, data });
    const center = (32 * 64 + 32) * 4;
    const sharp = env.readMip(0);
    expect(Array.from(sharp.faces[0]!.slice(center, center + 3))).toEqual([3, 1.5, 0.75]);
    expect(sharp.faces.slice(1).every(face => face[center] === 0)).toBe(true);
    let previous = Infinity;
    for (let mip = 0; mip < env.mipCount; mip++) {
      const { faces, faceSize } = env.readMip(mip);
      const count = 6 * faceSize * faceSize;
      let sum = 0, squares = 0;
      for (const face of faces) for (let i = 0; i < face.length; i += 4) {
        sum += face[i]!;
        squares += face[i]! ** 2;
      }
      const variance = squares / count - (sum / count) ** 2;
      expect(variance).toBeLessThan(previous);
      previous = variance;
    }
    env.dispose();
    pmrem.dispose();
  });

  it("wraps longitude through the -X seam without extrapolating below zero", () => {
    const image = { width: 2, height: 1, data: new Float32Array([0, 0, 0, 6, 3, 1.5]) };
    for (const z of [0, -0]) expect(sampleEquirect(image, [-1, 0, z])).toEqual([3, 1.5, 0.75]);
  });

  it("aborts every outstanding scene read and releases the targets before returning", async () => {
    const targets: RenderTarget[] = [];
    const device = Object.assign(new MockRenderDevice(), {
      readRenderTargetPixels: ({ signal }: { signal?: AbortSignal }) => new Promise<Float32Array>((_, reject) => {
        signal?.addEventListener("abort", () => reject(signal.reason), { once: true });
      })
    });
    const pmrem = makeGenerator();
    const pending = pmrem.fromSceneAsync({ device, renderProbeFace(_source, _face, target) { targets.push(target); } }, {});
    expect(targets).toHaveLength(6);
    pmrem.dispose();
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
    expect(targets.every(target => target.disposed)).toBe(true);
    expect(pmrem.diagnostics.filters).toBe(0);
  });

  it("submits all reads before waiting, projects off-center axes, flips rows and accounts for bytes", async () => {
    const pmrem = makeGenerator();
    const targets: RenderTarget[] = [];
    const position = [2, -1, 5] as const;
    const device = Object.assign(new MockRenderDevice(), {
      generation: 1,
      async readRenderTargetPixels({ target }: { target: RenderTarget }) {
        await Promise.resolve();
        expect(targets.length % 6).toBe(0);
        const pixels = new Float32Array(64 * 64 * 4);
        if (targets.indexOf(target) % 6 === 0) pixels.set([3, 1.5, 0.75, 1], 63 * 64 * 4);
        return pixels;
      }
    });
    const renderer: PmremSceneRenderer = {
      device,
      renderProbeFace(_, face, target, vp, options) {
        expect(options?.cameraPosition).toEqual(position);
        const [n] = CUBE_FACE_BASIS[face];
        const point = position.map((v, i) => v + n[i]!);
        const clip = (row: number) => point.reduce((sum, v, i) => sum + vp[4 * i + row]! * v, vp[12 + row]!);
        expect([clip(0), clip(1), clip(3)]).toEqual([0, 0, 1]);
        targets.push(target);
      }
    };
    const source = {};
    const capture = () => pmrem.fromSceneAsync(renderer, source, { position, generation: 1 });
    const first = await capture();
    const faces = first.readMip(0).faces;
    expect(Array.from(faces[0]!.slice(0, 3))).toEqual([3, 1.5, 0.75]);
    expect(faces.slice(1).every(face => face.every(x => x === 0))).toBe(true);
    (await capture()).dispose();
    expect(targets).toHaveLength(6);
    expect(pmrem.diagnostics.readbackBytes).toBe(6 * 64 * 64 * 16);
    device.generation++;
    (await capture()).dispose();
    expect(targets).toHaveLength(12);
    expect(targets.every(target => target.disposed)).toBe(true);
    first.dispose();
    pmrem.dispose();
  });
});
