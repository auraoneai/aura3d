import { describe, expect, it } from "vitest";
import { Scene } from "@aura3d/scene";
import { bakeScene, progressiveLightmap, verifyNativeBakedLightmap, type SceneLightmapOptions } from "../../../packages/rendering/src/lighting/NativeLightBaking";

function room() {
  const scene = new Scene();
  const receiver = scene.createMesh({ renderable: { geometry: "wall", material: "matte" } });
  const blocker = scene.createMesh({ renderable: { geometry: "panel", material: "matte" } });
  const sun = scene.createLight("directional");
  sun.castsShadow = true;
  for (const node of [receiver, blocker, sun]) scene.root.addChild(node);
  blocker.transform.setPosition(0, 0, 1);
  const quad = [0,0,0, 1,0,0, 1,1,0, 0,1,0];
  const indices = [0,1,2, 0,2,3];
  const wall = {
    positions: [...quad, ...quad.map((v,i) => i%3 === 0 ? v+1 : v)],
    indices: [...indices, ...indices.map(i => i+4)],
    uv1s: [1/8,1/4, 3/8,1/4, 3/8,3/4, 1/8,3/4, 5/8,1/4, 7/8,1/4, 7/8,3/4, 5/8,3/4]
  };
  const options: SceneLightmapOptions = {
    scene, receiver, geometry: key => key === "wall" ? wall : { positions: quad, indices },
    atlas: { width: 8, height: 4, gutter: 1, uvChannel: 1, texelDensity: 2, charts: [
      { x: 1, y: 1, width: 2, height: 2, triangles: [0,1] },
      { x: 5, y: 1, width: 2, height: 2, triangles: [2,3] }
    ] }
  };
  return { options, sun, blocker, quad };
}

function run(options: SceneLightmapOptions, budget = 32) {
  const job = bakeScene(options);
  while (job.status !== "complete") job.step(budget);
  return job.result();
}

describe("live scene lightmaps", () => {
  it("shadows only the hidden chart including its padding and resumes byte-identically", () => {
    const { options } = room();
    const result = run(options, 1);
    expect(result.irradiance).toEqual(run({ ...options, accelerated: false }).irradiance);
    for (let i = 0; i < 32; i++) {
      expect(result.coverage[i]).toBe(i%4 === 0 || i%4 === 3 || i < 8 || i >= 24 ? 2 : 1);
      expect(result.irradiance[i*3]).toBe(i%8 < 4 ? 0 : 1);
    }
  });

  it("requires UV1 and respects cancellation, light distances and visibility", () => {
    const { options, blocker, sun } = room();
    expect(() => bakeScene({ ...options, atlas: { ...options.atlas, uvChannel: 0 } })).toThrow(/UV1/);
    const signal = new AbortController();
    const job = bakeScene({ ...options, signal: signal.signal });
    job.step(1);
    signal.abort();
    expect(job.step().status).toBe("cancelled");
    expect(() => job.result()).toThrow();
    sun.visible = false;
    const point = options.scene.createLight("point");
    point.castsShadow = true;
    point.transform.setPosition(0.5, 0.5, 0.5);
    options.scene.root.addChild(point);
    expect(run(options).irradiance[0]).toBeGreaterThan(0);
    blocker.transform.setPosition(0,0,0.25);
    expect(run(options).irradiance[0]).toBe(0);
    blocker.visible = false;
    expect(run(options).irradiance[0]).toBeGreaterThan(0);
  });

  it("reduces RMSE at 1, 16 and 256 samples and clears history on light or caster edits", async () => {
    const { options, sun, quad } = room();
    const map = progressiveLightmap({ ...options, indirect: (_p,_n,i) => [(i%17)/16,0,0] });
    // A full 17-sample period has a mean of 0.5. Use 1,088 reference samples.
    const mean = Array.from({length:1088}, (_,i) => (i%17)/16).reduce((a,b) => a+b,0)/1088;
    const errors: number[] = [];
    for (const count of [1,16,256]) {
      while (map.samples < count) await map.sample();
      const values = map.result().irradiance;
      errors.push(Math.sqrt(values.reduce((s,v,i) => s + (v - ((i%3 === 0 ? mean : 0) + (Math.floor(i/3)%8 < 4 ? 0 : 1)))**2, 0)/values.length));
    }
    expect(errors[2]).toBeLessThan(errors[1]!);
    expect(errors[1]).toBeLessThan(errors[0]!);
    const display = map.createRenderData();
    sun.intensity = 2;
    await map.sample();
    expect(map.samples).toBe(1);
    expect(map.result().irradiance[0]).toBe(0);
    expect(map.result().irradiance[12]).toBe(2);
    await map.sample(3);
    expect(map.totalWeight).toBe(4);
    expect(map.result().irradiance[0]).toBe(3/64);
    quad[0] = 0.1;
    await map.sample();
    expect(map.samples).toBe(1);
    map.reset();
    expect(map.totalWeight).toBe(0);
    expect(() => map.result()).toThrow();
    map.dispose();
    await expect(map.sample()).rejects.toThrow(/disposed/);
    expect(verifyNativeBakedLightmap(display)).toEqual({ hasIndirectSampler: true, hasAuthoredLights: true });
    display.texture.dispose();
  });
});

it("integrates finite directional emitters and restarts after moving a shadow caster", async () => {
  const { options, blocker } = room();
  blocker.visible = false;
  const map = progressiveLightmap({ ...options, angularRadius: Math.PI/3 });
  for (let i = 0; i < 256; i++) await map.sample();
  // Uniform solid angle over the 60° cone has average cosine (1+cos(60°))/2.
  expect(map.result().irradiance[0]).toBeCloseTo(0.75, 4);
  blocker.visible = true;
  await map.sample();
  expect(map.samples).toBe(1);
  await map.sample();
  blocker.transform.setPosition(2,0,1);
  await map.sample();
  expect(map.samples).toBe(1);
  map.dispose();
});

it("reuses two GPU sum buffers and releases them, the sample and staging buffers on reset or disposal", async () => {
  type Device = import("../../../packages/rendering/src/lighting/LightmapSums").LightmapComputeDevice;
  type Buffer = ReturnType<Device["createBuffer"]>;
  const live = new Map<Buffer, Float32Array<ArrayBuffer>>();
  const pairs: Buffer[][] = [];
  let group: Buffer[] = [];
  const device: Device = {
    createBuffer({ size }) {
      const buffer: Buffer = {
        destroy() { live.delete(buffer); },
        async mapAsync() {},
        getMappedRange: () => live.get(buffer)!.buffer,
        unmap() {}
      };
      live.set(buffer, new Float32Array(size/4));
      return buffer;
    },
    createShaderModule: ({ code }) => code,
    createComputePipeline: () => ({ getBindGroupLayout: () => ({}) }),
    createBindGroup: ({ entries }) => entries.map(entry => entry.resource.buffer),
    createCommandEncoder: () => ({
      beginComputePass: () => ({
        setPipeline() {},
        setBindGroup(_index, bindings) { group = bindings as Buffer[]; },
        dispatchWorkgroups(count) {
          expect(count).toBe(1);
          pairs.push([group[0]!, group[2]!]);
          const prior = live.get(group[0]!)!, input = live.get(group[1]!)!, output = live.get(group[2]!)!;
          for (let i = 0; i < prior.length; i++) {
            output[i] = prior[i]! + input[i]! * (i%4 === 3 ? 1 : input[i - i%4 + 3]!);
          }
        },
        end() {}
      }),
      copyBufferToBuffer(src, _srcOffset, dst) { live.get(dst)!.set(live.get(src)!); },
      finish() {}
    }),
    queue: { submit() {}, writeBuffer(buffer, _offset, data) { live.get(buffer)!.set(data); } }
  };
  const { options } = room();
  const map = progressiveLightmap({ ...options, device, indirect: (_p, _n, i) => [i,0,0] });
  await map.sample();
  await map.sample(3);
  expect(live.size).toBe(4);
  expect(pairs[0]![0]).toBe(pairs[1]![1]);
  expect(pairs[0]![1]).toBe(pairs[1]![0]);
  expect(map.result().irradiance[0]).toBe(0.75);
  map.reset();
  expect(live.size).toBe(0);
  await map.sample();
  expect(map.result().irradiance[0]).toBe(0);
  map.dispose();
  expect(live.size).toBe(0);
});
