import { describe, expect, it, vi } from "vitest";
import { PointLight } from "@aura3d/scene";
import { collectLight } from "../../../packages/rendering/src/LightCollector";
import { clusterDepthSlice01, createClusteredForwardLighting, DynamicLightScheduler } from "../../../packages/rendering/src/ClusteredForwardLighting";
import { resolveForwardClusteredLighting } from "../../../packages/rendering/src/forward/Lighting";
import { dispatchClusterBins } from "../../../packages/rendering/src/webgpu/ClusterBins";

const identity = [1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1];
function point(z: number, intensity = 1, range = 0.03) {
  return { ...collectLight(new PointLight()), intensity, range, position: [0,0,z] as const };
}
describe("clustered depth and scale", () => {
  it("separates near and far rows and negotiates explicit fallback", () => {
    // Froxel slices are exponential in view depth: window depth 0.15 is in the near half, 0.9995 in the far half.
    const lights = [point(-0.7), point(0.9995, 1, 1e-5)];
    expect(clusterDepthSlice01(0.15)).toBeLessThan(0.5);
    expect(clusterDepthSlice01(0.9995)).toBeGreaterThan(0.5);
    const packet = resolveForwardClusteredLighting(lights, 64, 64, identity, undefined, { enabled: true, depthSlices: 2 })!;
    expect(packet.diagnostics.selectedIds).toEqual(lights.map(l => [l.source.id]));
    packet.dispose();
    const warnings: string[] = [];
    expect(resolveForwardClusteredLighting(lights, 64, 64, identity, undefined, {
      enabled: true, maxLights: 1, fallback: "forward", onWarning: text => warnings.push(text)
    })).toBeNull();
    expect(warnings[0]).toContain("forward lighting");
    expect(() => resolveForwardClusteredLighting(lights, 64, 64, identity, undefined, {
      enabled: true, maxLights: 1, fallback: "error"
    })).toThrow(/capacity/);
  });

  it("selects bright last occurrences and resolves ties by stable ID", () => {
    const lights = Array.from({ length: 65 }, (_, i) => point(0, i === 64 ? 1000 : 1));
    const build = (input: typeof lights) => {
      const grid = createClusteredForwardLighting(input, 64, 64, identity, { onWarning() {} });
      expect(grid.diagnostics.droppedPerCluster).toEqual([1]);
      expect(grid.diagnostics.selectedIds[0]![0]).toBe(lights[64]!.source.id);
      grid.dispose();
      return grid.diagnostics.selectedIds;
    };
    expect(build(lights)).toEqual(build([...lights].reverse()));
  });

  it("matches independently computed bounds across 600 frames of 256 moving lights", () => {
    const scheduler = new DynamicLightScheduler();
    const lights = Array.from({ length: 256 }, () => point(0));
    const bins: number[] = [], packets: number[] = [];
    for (let frame = 0; frame < 600; frame++) {
      const expected = Array.from({ length: 32 }, () => [] as string[]);
      const orbit = lights.map((light, i) => {
        const a = i * 2.4 + frame * 0.01;
        // Depths sweep the whole froxel range: window depth 1 - 2^-(16 s) for s in [0.02, 0.98].
        const x = Math.cos(a) * 0.83, y = Math.sin(a) * 0.83;
        const z = (1 - 2 ** -(16 * (0.5 + 0.48 * Math.cos(3 * a)))) * 2 - 1;
        // Independent froxel bounds: the light box's window-depth extent through the shader's slice mapping.
        const lo = Math.min(1, Math.floor((clusterDepthSlice01((z - light.range) * 0.5 + 0.5) - 1e-4) * 2));
        const hi = Math.min(1, Math.floor((clusterDepthSlice01((z + light.range) * 0.5 + 0.5) + 1e-4) * 2));
        for (let row = 0; row < 32; row++) {
          const u = row % 4 * 0.5 - 1, v = Math.floor(row / 4) % 4 * 0.5 - 1, w = Math.floor(row / 16);
          if (x + light.range >= u && x - light.range < u + 0.5 && y + light.range >= v && y - light.range < v + 0.5 &&
              w >= Math.max(0, lo) && w <= hi) expected[row]!.push(light.source.id);
        }
        return { ...light, position: [x,y,z] as const };
      });
      const grid = createClusteredForwardLighting(orbit, 256, 256, identity, { scheduler, depthSlices: 2 });
      expect(grid.diagnostics.selectedIds).toEqual(expected);
      bins.push(grid.diagnostics.binMilliseconds);
      packets.push(grid.diagnostics.packetMilliseconds);
      grid.dispose();
    }
    console.info("256 lights, 600 frames, p95 ms", { bins: bins.sort((a,b) => a-b)[569], packetPreparation: packets.sort((a,b) => a-b)[569] });
  }, 15000);

  it("dispatches depth bounds and retires compute buffers after submission", () => {
    const grid = createClusteredForwardLighting([point(0.9995, 1, 1e-5)], 64, 64, identity, { scheduler: new DynamicLightScheduler(), depthSlices: 2 });
    const destroy = vi.fn(), submit = vi.fn(), writeBuffer = vi.fn(), dispatchWorkgroups = vi.fn(), copyBufferToTexture = vi.fn();
    const device = {
      createShaderModule: vi.fn(),
      createComputePipeline: () => ({ getBindGroupLayout: vi.fn() }),
      createBuffer: () => ({ destroy }), createBindGroup: vi.fn(),
      createCommandEncoder: () => ({
        beginComputePass: () => ({ setPipeline: vi.fn(), setBindGroup: vi.fn(), dispatchWorkgroups, end: vi.fn() }),
        copyBufferToTexture, finish: () => "command"
      }),
      queue: { submit, writeBuffer }
    };
    expect(dispatchClusterBins(device, grid.lightIndices.texture!, {})).toBe(true);
    expect(Array.from(writeBuffer.mock.calls[0]![2] as Uint32Array)).toEqual([1,1,64,2, 0,0,1,0,0,1,0,0]);
    expect(dispatchWorkgroups).toHaveBeenCalledWith(1);
    expect(copyBufferToTexture).toHaveBeenCalledWith(expect.objectContaining({ bytesPerRow: 1024 }), expect.anything(), { width: 64, height: 2 });
    expect(submit).toHaveBeenCalledWith(["command"]);
    expect(destroy).toHaveBeenCalledTimes(2);
    expect(grid.diagnostics.computeSubmitMilliseconds).toBeGreaterThanOrEqual(0);
    grid.dispose();
  });

  it("reuses unchanged rows and safely falls back on devices without compute", () => {
    const scheduler = new DynamicLightScheduler();
    const lights = [point(0.7)];
    const build = () => createClusteredForwardLighting(lights, 64, 64, identity, { scheduler, depthSlices: 2 });
    build().dispose();
    const grid = build();
    expect(grid.diagnostics.dirtyClusters).toBe(0);
    expect(grid.diagnostics.repackedLights).toBe(0);
    expect(dispatchClusterBins({}, grid.lightIndices.texture!, {})).toBe(false);
    grid.dispose();
  });
});
