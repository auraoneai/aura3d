import { describe, expect, it } from "vitest";
import { OutlineOutput } from "../../../packages/addons/src/effects/OutlineOutput";
import {
  ForwardPass, Geometry, MockRenderDevice, PortableShaderMaterial, ShaderLibrary, SkinnedLitMaterial, Texture,
  MaterialInstance, TexturedPBRMaterial, VertexBuffer, VertexFormat
} from "../../../packages/rendering/src";

describe("OutlineOutput 6.0 callers", () => {
  it("supports mapping batches with the original method as a callback", () => {
    const geometry = Geometry.litTriangle();
    const output = new OutlineOutput({ widthSpace: "world", width: 0.2 });
    const batches = [[{ geometry }]].map((items) => output.items(items));
    expect(batches[0]).toHaveLength(1);
    expect(output.items.length).toBe(1);
    expect(output.render.length).toBe(3);
    output.dispose();
    geometry.dispose();
  });

  it("keeps validating source materials for disabled legacy shells while profiles can skip them", () => {
    const geometry = Geometry.litTriangle();
    const material = new SkinnedLitMaterial();
    material.dispose();
    for (const options of [{ width: 0 }, { opacity: 0 }, { color: [0, 0, 0, 0] as const }]) {
      const output = new OutlineOutput(options);
      expect(() => output.items([{ geometry, material }])).toThrow(/disposed material/);
      output.dispose();
    }
    const selective = new OutlineOutput({ width: 0, profiles: new Map() });
    expect(selective.items([{ geometry, material }])).toEqual([]);
    selective.dispose();
    geometry.dispose();
  });
});

describe("R187-695 animated inverted hull", () => {
  it("registers a jaw bend plus lip morph over 30 frames and retires each previous pose", () => {
    const vertices = new VertexBuffer(VertexFormat.P3N3J4W4, 3);
    const points = [[0, 0], [0.5, 0], [0.25, 0.25]] as const;
    points.forEach(([x, y], i) => {
      vertices.setAttribute(i, "position", [x, y, 0]);
      vertices.setAttribute(i, "normal", [1, 0, 0]);
      vertices.setAttribute(i, "joints", [0, 1, 0, 0]);
      vertices.setAttribute(i, "weights", [1 - i / 2, i / 2, 0, 0]);
    });
    const geometry = new Geometry(vertices);
    const material = new SkinnedLitMaterial();
    const output = new OutlineOutput({ width: 0.02 });
    const morphTargets = [{ name: "smile", positions: [[0, 0, 0], [0, 0, 0], [0, 0.1, 0]],
      normals: [[0, 0, 0], [0, 0, 0], [0, 0.4, 0]] }] as const;
    let previous: Geometry | undefined;
    for (let frame = 0; frame < 30; frame++) {
      const angle = (frame + 1) / 30;
      const t = Math.sin(angle * Math.PI);
      const c = Math.cos(angle), s = Math.sin(angle);
      const matrices = new Float32Array([1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1, c,s,0,0, -s,c,0,0, 0,0,1,0, 0,0,0,1]);
      const shells = output.items([{ geometry, material, morphTargets, morphWeights: [t], skinning: { jointCount: 2, matrices } }]);
      expect(shells).toHaveLength(1);
      const shell = shells[0]!;
      expect(shell.skinning).toBeUndefined();
      expect(shell.morphTargets).toBeUndefined();
      if (previous) expect(previous.disposed).toBe(true);
      previous = shell.geometry;
      points.forEach(([x, y], i) => {
        const a = 1 + (c - 1) * i / 2, b = s * i / 2;
        const py = y + (i === 2 ? 0.1 * t : 0);
        const normalAngle = Math.atan2(b, a) + Math.atan(i === 2 ? 0.4 * t : 0);
        const expectedX = a * x - b * py + 0.02 * Math.cos(normalAngle);
        const expectedY = b * x + a * py + 0.02 * Math.sin(normalAngle);
        const actual = shell.geometry.vertexBuffer.getAttribute(i, "position");
        // Orthographic projection at 1024 px/world unit.
        expect(Math.hypot(actual[0]! - expectedX, actual[1]! - expectedY) * 1024).toBeLessThan(1);
      });
    }
    expect(vertices.getAttribute(2, "position")).toEqual([0.25, 0.25, 0]);
    output.dispose();
    geometry.dispose();
    material.dispose();
  });

  it("uses the second set of skin weights and preserves zero-weight vertices", () => {
    const vertices = new VertexBuffer(VertexFormat.P3N3J8W8, 3);
    for (let i = 0; i < 3; i++) {
      vertices.setAttribute(i, "position", [i, 0, 0]);
      vertices.setAttribute(i, "normal", [0, 1, 0]);
      vertices.setAttribute(i, "weights1", [i ? 1 : 0, 0, 0, 0]);
    }
    const geometry = new Geometry(vertices);
    const output = new OutlineOutput({ width: 0.25 });
    const matrices = new Float32Array([1,0,0,0, 0,1,0,0, 0,0,1,0, 2,0,0,1]);
    const skinning = { jointCount: 1, matrices, extraInfluences: true };
    const shell = output.items([{ geometry, skinning }])[0]!;
    expect(shell.geometry.vertexBuffer.getAttribute(0, "position")).toEqual([0, 0.25, 0]);
    expect(shell.geometry.vertexBuffer.getAttribute(1, "position")).toEqual([3, 0.25, 0]);
    matrices[0] = NaN;
    expect(() => output.items([{ geometry, skinning }])).toThrow(/palette/);
    expect(shell.geometry.disposed).toBe(false);
    output.dispose();
    geometry.dispose();
  });

  it("maintains world width along the inverse transpose normal", () => {
    const geometry = Geometry.litTriangle();
    geometry.vertexBuffer.setAttribute(0, "normal", [1, 1, 0]);
    const output = new OutlineOutput({ width: 0.2, widthSpace: "world" });
    const modelMatrix = [2,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1];
    const [x, y] = output.items([{ geometry, modelMatrix }])[0]!.geometry.vertexBuffer.getAttribute(0, "position");
    expect((x! + 0.5) * 2).toBeCloseTo(0.2 / Math.sqrt(5));
    expect(y! + 0.5).toBeCloseTo(0.4 / Math.sqrt(5));
    output.dispose();
    geometry.dispose();
  });

  it("carries transformed cutout UVs and keeps source alpha separate from outline opacity", () => {
    const geometry = Geometry.box();
    const texture = new Texture({ width: 1, height: 1 });
    const material = new TexturedPBRMaterial({ baseColorTexture: texture, baseColorTextureTransform: { offset: [0.25, 0] } });
    material.setParameter("u_alphaCutoff", 0.5);
    const instance = new MaterialInstance(material);
    instance.setOverride("u_baseColorTextureOffset", [0.125, 0]);
    const shaderLibrary = new ShaderLibrary();
    const output = new OutlineOutput({ shaderLibrary, opacity: 0.1 });
    const shell = output.items([{ geometry, material: instance }])[0]!;
    expect(shell.geometry.vertexBuffer.getAttribute(0, "uv")[0]).toBeCloseTo(geometry.vertexBuffer.getAttribute(0, "uv")[0]! + 0.125);
    expect(shell.material?.getParameter("u_mask")).toEqual([1, 0.5]);
    expect(shell.material?.getParameter("u_outlineColor")).toEqual([0, 0, 0, 0.1]);
    const device = new MockRenderDevice();
    expect((shell.material as PortableShaderMaterial).compile(device)).toMatchObject({ ok: true });
    device.beginFrame(2, 2);
    new ForwardPass({ shaderLibrary, items: [shell] }).execute({ device, width: 2, height: 2 });
    device.endFrame();
    expect(device.drawCommands).toHaveLength(1);
    output.dispose();
    expect(texture.disposed).toBe(false);
    device.dispose();
    material.dispose();
    texture.dispose();
    geometry.dispose();
  });
});

describe("R187-695/708 independently styled toon hulls", () => {
  it("keeps the assigned pixel widths on two touching surfaces over a joint and morph cycle", () => {
    const vertices = new VertexBuffer(VertexFormat.P3N3J4W4, 3);
    for (let i = 0; i < 3; i++) {
      vertices.setAttribute(i, "position", [i === 1 ? 0.25 : 0, i === 2 ? 0.25 : 0, 0]);
      vertices.setAttribute(i, "normal", [1, 0, 0]);
      vertices.setAttribute(i, "weights", [1, 0, 0, 0]);
    }
    const geometry = new Geometry(vertices);
    const base = new SkinnedLitMaterial();
    const left = new MaterialInstance(base), right = new MaterialInstance(base);
    const output = new OutlineOutput({
      widthSpace: "screen", width: 0,
      profiles: new Map<SkinnedLitMaterial | MaterialInstance, { width: number; color: readonly [number, number, number] }>([
        [base, { width: 2, color: [1, 0, 0] }],
        [right, { width: 5, color: [0, 1, 0] }]
      ])
    });
    const viewport = { width: 800, height: 400, viewProjectionMatrix: [
      0.5,0,0,0, 0,1,0,0, 0,0,-1,-1, 0,0,-0.2,0
    ] };
    expect(() => output.items([{ geometry, material: left }])).toThrow(/viewport/);
    for (let i = 0; i < 30; i++) {
      const angle = i / 30 * 2 * Math.PI;
      const c = Math.cos(angle), s = Math.sin(angle), depth = 3 + s;
      const morph = 0.125 * c;
      const skinning = { jointCount: 1, matrices: new Float32Array([c,s,0,0, -s,c,0,0, 0,0,1,0, 0,0,-depth,1]) };
      const morphTargets = [{ positions: [[0,0.125,0], [0,0.125,0], [0,0.125,0]] }] as const;
      const items = [left, right].map((material, j) => ({
        material, geometry, skinning, morphTargets, morphWeights: [c],
        modelMatrix: [1,0,0,0, 0,1,0,0, 0,0,1,0, 0.25*c*j,0.25*s*j,0,1]
      }));
      const shells = output.items([...items, { geometry }], viewport);
      expect(shells).toHaveLength(2);
      shells.forEach((shell, j) => {
        const [x,y,z] = shell.geometry.vertexBuffer.getAttribute(0, "position");
        // Independent projection: both axes are 200 framebuffer pixels/unit at depth one.
        const width = j === 0 ? 2 : 5;
        expect((x! + morph * s) * 200 / depth).toBeCloseTo(c * width, 3);
        expect((y! - morph * c) * 200 / depth).toBeCloseTo(s * width, 3);
        expect(z).toBeCloseTo(-depth);
        expect(shell.material?.getParameter("u_baseColor")).toEqual(j ? [0,1,0,1] : [1,0,0,1]);
        expect(shell.skinning).toBeUndefined();
        expect(shell.morphWeights).toBeUndefined();
      });
    }
    output.dispose();
    geometry.dispose();
    base.dispose();
  });
});
