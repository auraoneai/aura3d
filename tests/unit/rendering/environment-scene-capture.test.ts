/**
 * Scene captures for image-based lighting: cube face texels run top-down while GPU readbacks run bottom-up, and
 * WebGPU can only read back asynchronously. A captured sky used to light WebGL2 scenes from below and never reached
 * WebGPU at all.
 */
import { describe, expect, it } from "vitest";
import { GPUPMREMGenerator } from "../../../packages/rendering/src/environment/GPUPMREMGenerator";
import type { PrefilterCubeSource } from "../../../packages/rendering/src/environment/workers/cpuPrefilter";
import type { RenderDevice } from "../../../packages/rendering/src/RenderDevice";
import { bakeRoomFaces, probeFor } from "../../../packages/engine/src/production-runtime/world/BiomeResolver";

const SIZE = 64;

/** Readback whose first (bottom) row is dark and last (top) row bright, like a sky above a ground. */
function bottomUp(): Float32Array {
  const pixels = new Float32Array(SIZE * SIZE * 4);
  for (let y = 0; y < SIZE; y += 1) pixels.fill(y, y * SIZE * 4, (y + 1) * SIZE * 4);
  return pixels;
}

function device(kind: "webgl2" | "webgpu") {
  const log: string[] = [];
  let id = 0;
  const value = {
    kind, disposed: false, contextLost: false, activeFrameToken: 1,
    probe: kind === "webgl2" ? { floatColorBuffer: true } : undefined,
    createRenderTarget: () => { const n = id++; return { dispose: () => log.push(`dispose${n}`) }; },
    getRenderTarget: () => null,
    setRenderTarget: () => undefined,
    readFloatPixels: () => { if (kind === "webgpu") throw new Error("sync readback"); return bottomUp(); },
    ...(kind === "webgpu" ? { readFloatRenderTarget: async () => { log.push("read"); return bottomUp(); } } : {})
  };
  return { device: value as unknown as RenderDevice, log };
}

function capturingPrefilter() {
  const seen: PrefilterCubeSource[] = [];
  return {
    seen,
    prefilter: (source: PrefilterCubeSource) => { seen.push(source); return { levels: [{ faceSize: SIZE, faces: source.faces }] } as never; }
  };
}

describe("environment scene capture", () => {
  it("WebGL2: hands the prefilter top-down rows", () => {
    const { seen, prefilter } = capturingPrefilter();
    const { device: gl } = device("webgl2");
    new GPUPMREMGenerator(gl, { prefilter }).fromScene(() => undefined, { faceSize: SIZE }).dispose();
    expect(seen[0]!.faces).toHaveLength(6);
    expect(seen[0]!.faces[0]![0]).toBe(SIZE - 1);
    expect(seen[0]!.faces[0]!.at(-1)).toBe(0);
  });

  it("WebGPU: draws six faces before reading, flips them, and frees every target", async () => {
    const { seen, prefilter } = capturingPrefilter();
    const { device: gpu, log } = device("webgpu");
    const probe = await new GPUPMREMGenerator(gpu, { prefilter }).fromSceneAsync((face) => { log.push(`draw${face}`); }, { faceSize: SIZE });
    expect(log.slice(0, 6)).toEqual([0, 1, 2, 3, 4, 5].map((face) => `draw${face}`));
    expect(log.filter((entry) => entry.startsWith("dispose"))).toHaveLength(6);
    expect(seen[0]!.faces[3]![0]).toBe(SIZE - 1);
    expect(probe.source).toBe("capture");
    probe.dispose();
  });

  it("room biomes ask for the procedural room, tinted at equal luminance", () => {
    expect(probeFor({ source: "room", colorTemperatureK: 2700, intensity: 1 }, "high")).toEqual({ room: { colorTemperatureK: 2700 } });
    const white = bakeRoomFaces(6500, 8);
    const warm = bakeRoomFaces(2700, 8);
    const mean = (faces: readonly Float32Array[], c: number) => faces.reduce((sum, face) => sum + face.reduce((s, v, i) => (i % 4 === c ? s + v : s), 0), 0);
    expect(mean(warm, 0) / mean(warm, 2)).toBeGreaterThan(2 * mean(white, 0) / mean(white, 2));
    expect(mean(warm, 0)).toBeGreaterThan(0);
  });
});
