import { createFormatGlDouble } from "./parity-format-gl-double";
import { describe, expect, it, vi } from "vitest";
import { MockRenderDevice, createCubeCamera, type RenderItem, type RenderSource } from "../../../packages/rendering/src";
import { multiplyPlanarMatrices } from "../../../packages/rendering/src/PlanarReflection";
import type { CubeCameraReflectionFace } from "../../../packages/rendering/src/ReflectionProbe";

const FACE_AXES = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]] as const;
type FaceCamera = Pick<CubeCameraReflectionFace, "viewProjectionMatrix" | "viewMatrix" | "projectionMatrix">;

/**
 * A stand-in renderer over the mock device. For each face render it records what it was asked to
 * draw and paints the face one flat colour: bright when the "object" (a world point) is in front
 * of that face's camera, dark otherwise.
 */
function standInRenderer(object: { position: readonly [number, number, number] }) {
  const device = new MockRenderDevice();
  const calls: { source: RenderSource; camera: FaceCamera }[] = [];
  return {
    device,
    calls,
    render(source: RenderSource, camera: FaceCamera) {
      calls.push({ source, camera });
      const m = camera.viewProjectionMatrix;
      const [x, y, z] = object.position;
      const w = m[3]! * x + m[7]! * y + m[11]! * z + m[15]!;
      const ndcX = (m[0]! * x + m[4]! * y + m[8]! * z + m[12]!) / w;
      const ndcY = (m[1]! * x + m[5]! * y + m[9]! * z + m[13]!) / w;
      const visible = w > 0 && Math.abs(ndcX) <= 1 && Math.abs(ndcY) <= 1;
      const target = source.renderTarget!;
      const pixels = new Uint8Array(target.width * target.height * 4);
      for (let i = 0; i < pixels.length; i += 4) pixels.set(visible ? [240, 60, 20, 255] : [4, 8, 12, 255], i);
      device.writeRenderTargetPixels!(target, pixels);
      return device.getDiagnostics();
    }
  };
}

const items: RenderItem[] = [];

describe("createCubeCamera", () => {
  it("renders six faces from its position with a 90 degree lens along the six axes", () => {
    const renderer = standInRenderer({ position: [5, 2, 3] });
    const cube = createCubeCamera(renderer, { position: [0, 2, 3], resolution: 8, near: 0.5, far: 60 });
    expect(cube.texture).toBeUndefined();
    expect(cube.environmentLighting).toBeUndefined();
    expect(cube.renderTargets).toEqual([]);
    const result = cube.update(items);

    expect(renderer.calls).toHaveLength(6);
    expect(cube.revision).toBe(1);
    expect(cube.resolution).toBe(8);
    expect(cube.renderTargets).toHaveLength(6);
    renderer.calls.forEach((call, index) => {
      expect(call.source.renderTarget).toBe(cube.renderTargets[index]);
      expect(call.source.renderTarget!.width).toBe(8);
      expect(call.source.cameraPosition).toEqual([0, 2, 3]);
      expect(call.source.cameraPolicy).toBe("require");
      // A point one unit along this face's axis from the cube camera is dead centre of the face,
      // and a point at 45 degrees to the side is exactly on its edge (a 90 degree lens).
      const axis = FACE_AXES[index]!;
      const { viewProjectionMatrix: m, viewMatrix, projectionMatrix } = call.camera;
      const composed = multiplyPlanarMatrices(projectionMatrix, viewMatrix);
      composed.forEach((value, i) => expect(value).toBeCloseTo(m[i]!, 6));
      const [x, y, z] = [5, 2, 3];
      const depth = -(viewMatrix[2]! * x + viewMatrix[6]! * y + viewMatrix[10]! * z + viewMatrix[14]!);
      expect(depth).toBeCloseTo(5 * axis[0], 6);
      const project = (p: readonly [number, number, number]) => {
        const w = m[3]! * p[0] + m[7]! * p[1] + m[11]! * p[2] + m[15]!;
        return [(m[0]! * p[0] + m[4]! * p[1] + m[8]! * p[2] + m[12]!) / w, (m[1]! * p[0] + m[5]! * p[1] + m[9]! * p[2] + m[13]!) / w, w];
      };
      const centre = project([0 + axis[0], 2 + axis[1], 3 + axis[2]]);
      expect(centre[0]).toBeCloseTo(0, 6);
      expect(centre[1]).toBeCloseTo(0, 6);
      expect(centre[2]).toBeGreaterThan(0);
      const side: [number, number, number] = axis[0] !== 0 ? [axis[0], 0, 1] : [1, axis[1], axis[2]];
      const edge = project([0 + side[0], 2 + side[1], 3 + side[2]]);
      expect(Math.max(Math.abs(edge[0]!), Math.abs(edge[1]!))).toBeCloseTo(1, 6);
    });

    // The object sits on +X from the cube camera, so only the +X face is bright.
    expect(result.texture.dimension).toBe("cube");
    expect(result.texture.cubeFaces.map(face => face.face)).toEqual(["px", "nx", "py", "ny", "pz", "nz"]);
    const firstPixel = result.texture.cubeFaces.map(face => face.mipLevels[0]!.data![0]);
    expect(firstPixel).toEqual([240, 4, 4, 4, 4, 4]);
    expect(cube.texture).toBe(result.texture);
    expect(cube.environmentLighting?.environmentCubeMapTexture?.texture).toBe(result.texture);
    expect(cube.environmentLighting?.environmentMapIntensity).toBe(1);
  });

  it("re-captures when the scene changes and reports which faces changed", () => {
    const object = { position: [5, 0, 0] as [number, number, number] };
    const renderer = standInRenderer(object);
    const cube = createCubeCamera(renderer, { resolution: 4 });
    expect(cube.update(items).changedFaceCount).toBe(6);
    expect(cube.update(items).changedFaceCount).toBe(0); // nothing moved
    object.position = [0, 0, -5];
    const moved = cube.update(items);
    expect(moved.changedFaceCount).toBe(2); // +X lost the object, -Z gained it
    expect(moved.texture.cubeFaces.map(face => face.mipLevels[0]!.data![0])).toEqual([4, 4, 4, 4, 4, 240]);
    expect(cube.revision).toBe(3);
  });

  it("follows a new position on the next update", () => {
    const renderer = standInRenderer({ position: [0, 0, 0] });
    const cube = createCubeCamera(renderer, { position: [-5, 0, 0], resolution: 4 });
    // From x = -5 the object at the origin is on +X.
    expect(cube.update(items).texture.cubeFaces[0]!.mipLevels[0]!.data![0]).toBe(240);
    cube.position = [0, 7, 0];
    expect(cube.position).toEqual([0, 7, 0]);
    renderer.calls.length = 0;
    const moved = cube.update(items);
    // From above, the object is straight down: the -Y face.
    expect(moved.texture.cubeFaces.map(face => face.mipLevels[0]!.data![0])).toEqual([4, 4, 4, 240, 4, 4]);
    expect(renderer.calls.every(call => call.source.cameraPosition![1] === 7)).toBe(true);
    expect(() => { cube.position = [0, Number.NaN, 0]; }).toThrow(/finite/);
  });

  it("passes extra render settings through and refuses to update after dispose", () => {
    const renderer = standInRenderer({ position: [5, 0, 0] });
    const cube = createCubeCamera(renderer, { resolution: 4, intensity: 0.5, name: "lobby" });
    const marker: RenderItem[] = [];
    cube.update(marker, { frustumCulling: true });
    expect(renderer.calls[0]!.source.frustumCulling).toBe(true);
    expect(renderer.calls[0]!.source.environmentLighting).toBe(false);
    expect(cube.environmentLighting?.environmentMapIntensity).toBe(0.5);
    cube.dispose();
    expect(cube.texture).toBeUndefined();
    expect(cube.renderTargets).toEqual([]);
    expect(() => cube.update(marker)).toThrow(/lobby is disposed/);
    expect(() => cube.dispose()).not.toThrow();
  });

  it("updateAsync gives the same faces as update and works on a device without a synchronous read", async () => {
    const sync = createCubeCamera(standInRenderer({ position: [5, 2, 3] }), { position: [0, 2, 3], resolution: 4 });
    const expected = sync.update(items).texture.cubeFaces.map(face => [...face.mipLevels[0]!.data!]);

    const renderer = standInRenderer({ position: [5, 2, 3] });
    const cube = createCubeCamera(renderer, { position: [0, 2, 3], resolution: 4 });
    const result = await cube.updateAsync(items);
    expect(result.texture.cubeFaces.map(face => [...face.mipLevels[0]!.data!])).toEqual(expected);
    // Only the +X face sees the object.
    expect(result.texture.cubeFaces.map(face => face.mipLevels[0]!.data![0])).toEqual([240, 4, 4, 4, 4, 4]);
    expect(cube.texture).toBe(result.texture);
    expect(cube.environmentLighting).toBe(result.environmentLighting);
    expect(cube.renderTargets).toHaveLength(6);
    expect(cube.revision).toBe(1);
    expect(renderer.calls).toHaveLength(6);

    // A device whose synchronous read throws, as the WebGPU device does: update() fails with the
    // device's error, updateAsync() reads through readPixelsAsync.
    const asyncOnly = standInRenderer({ position: [0, 9, 0] });
    const device = asyncOnly.device as unknown as { readPixels: (...rect: number[]) => Uint8Array; readPixelsAsync?: (...rect: number[]) => Promise<Uint8Array> };
    const read = device.readPixels.bind(asyncOnly.device);
    let asyncReads = 0;
    device.readPixelsAsync = async (x, y, width, height) => { asyncReads += 1; return read(x!, y!, width!, height!); };
    device.readPixels = () => { throw new Error("synchronous read is not supported on this device"); };
    const probe = createCubeCamera(asyncOnly, { resolution: 4 });
    expect(() => probe.update(items)).toThrow(/synchronous read is not supported/);
    const captured = await probe.updateAsync(items);
    expect(asyncReads).toBe(6);
    // The object is straight up: the +Y face.
    expect(captured.texture.cubeFaces.map(face => face.mipLevels[0]!.data![0])).toEqual([4, 4, 240, 4, 4, 4]);

    // Moving the cube camera and disposing behave as with update().
    probe.position = [0, 20, 0];
    const moved = await probe.updateAsync(items);
    expect(moved.texture.cubeFaces.map(face => face.mipLevels[0]!.data![0])).toEqual([4, 4, 4, 240, 4, 4]);
    probe.dispose();
    await expect(probe.updateAsync(items)).rejects.toThrow(/is disposed/);
  });
});

it("queues all WebGL2 HDR layers synchronously, excluding self without reading pixels", () => {
  const { device, named } = createFormatGlDouble({ extensions: ["EXT_color_buffer_float"] });
  const programs = new MockRenderDevice();
  // This GL double records transfers only. Use reflection for the shader and count draws separately.
  vi.spyOn(device, "createShaderProgram").mockImplementation(shader => programs.createShaderProgram(shader));
  const draw = vi.spyOn(device, "draw").mockImplementation(() => {});
  const exclude = { label: "mirror" } as RenderItem;
  const linked = { cubeCameraEnvMap: "probe" } as RenderItem;
  const other = { label: "visible" } as RenderItem;
  const renderer = { device, render(source: RenderSource) {
    expect(source.renderItems).toEqual([other]);
    return device.getDiagnostics();
  } };
  const camera = createCubeCamera(renderer, { name: "probe", resolution: 4, exclude });
  try {
    const result = camera.update([exclude, linked, other]);
    expect(result.texture.format).toBe("rgba16f");
    expect(result.texture.mipLevelCount).toBe(3);
    expect(named("readPixels")).toHaveLength(0);
    expect(draw).toHaveBeenCalledTimes(18);
    expect(named("blitFramebuffer")).toHaveLength(18);
    expect(named("framebufferTexture2D").filter(call => call.args[4] === 2).map(call => call.args[2]))
      .toEqual(Array.from({ length: 6 }, (_, i) => 0x8515 + i));
  } finally {
    camera.dispose();
    device.dispose();
    programs.dispose();
  }
});
