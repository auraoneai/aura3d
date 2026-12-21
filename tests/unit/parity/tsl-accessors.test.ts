import { describe, expect, it } from "vitest";
import { material, tsl } from "../../../packages/engine/src/agent-api/index.js";
import { createCustomShaderMaterial } from "../../../packages/engine/src/agent-api/compiler/customMaterial.js";
import { AuraRuntimeError } from "../../../packages/engine/src/agent-api/compiler/errors.js";
import { MockRenderDevice } from "../../../packages/rendering/src";

// three.js r187 parity, step 12: the accessors added to the `tsl` namespace (model and camera matrices, view space,
// screen coordinates, second UV set, vertex colour, facing, varying) and the matrix types they need. Values are
// checked on the CPU reference against independent arithmetic, and the GLSL and WGSL text for the names each language
// reads. That both languages draw the CPU value is checked by tests/browser/parity-tsl-webgpu.spec.ts.

type Node = ReturnType<typeof tsl.float>;
type Context = NonNullable<Parameters<typeof tsl.evaluate>[1]>;
const close = (actual: readonly number[], expected: readonly number[], digits = 6): void => {
  expect(actual.length).toBe(expected.length);
  actual.forEach((value, index) => expect(value, `component ${index}`).toBeCloseTo(expected[index]!, digits));
};
const codeOf = (fn: () => unknown): string | undefined => {
  try { fn(); } catch (error) { return error instanceof AuraRuntimeError ? error.code : `non-aura:${String(error)}`; }
  return undefined;
};
const sources = (options: Parameters<typeof tsl.compile>[0]): { glslVertex: string; glsl: string; wgslVertex: string; wgsl: string } => {
  const result = tsl.compile(options);
  return { glslVertex: result.vertex, glsl: result.fragment, wgslVertex: result.wgsl!.vertex, wgsl: result.wgsl!.fragment };
};

/** A model moved to (5, -2, 1) and scaled by (2, 3, 4); a camera at (0, 0, 4) looking down -z. Column-major. */
const MODEL = [2, 0, 0, 0, 0, 3, 0, 0, 0, 0, 4, 0, 5, -2, 1, 1];
const VIEW = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, -4, 1];
const PROJECTION = [1.5, 0, 0, 0, 0, 2.5, 0, 0, 0, 0, -1.002, -1, 0, 0, -0.2002, 0];
const context: Context = {
  positionLocal: [1, 1, 1],
  positionWorld: [7, 1, 5],
  normalLocal: [0, 0, 1],
  normalWorld: [0, 0, 1],
  cameraPosition: [0, 0, 4],
  uv: [0.3, 0.7],
  uv1: [0.9, 0.1],
  vertexColor: [0.2, 0.4, 0.6, 0.8],
  modelWorldMatrix: MODEL,
  modelNormalMatrix: [1 / 2, 0, 0, 0, 1 / 3, 0, 0, 0, 1 / 4],
  cameraViewMatrix: VIEW,
  cameraProjectionMatrix: PROJECTION,
  screenCoordinate: [32.5, 96.5],
  screenSize: [128, 256],
  frontFacing: true
};
const at = (node: Node, overrides: Context = {}): number[] => [...tsl.evaluate(node, { ...context, ...overrides }).value];

describe("tsl matrices", () => {
  it("constructors take a diagonal value, columns, column-major numbers or a larger matrix", () => {
    expect(tsl.mat2(1).type).toBe("mat2");
    close(at(tsl.mat3(2)), [2, 0, 0, 0, 2, 0, 0, 0, 2]);
    close(at(tsl.mat2(1, 2, 3, 4)), [1, 2, 3, 4]);
    close(at(tsl.mat2(tsl.vec2(1, 2), tsl.vec2(3, 4))), [1, 2, 3, 4]);
    // The upper-left 3 x 3 of a 4 x 4: columns keep their first three rows.
    close(at(tsl.mat3(tsl.modelWorldMatrix)), [2, 0, 0, 0, 3, 0, 0, 0, 4]);
    close(at(tsl.mat2(tsl.mat3(1, 2, 3, 4, 5, 6, 7, 8, 9))), [1, 2, 4, 5]);
    expect(codeOf(() => tsl.mat3(1, 2, 3))).toBe("tsl-type-mismatch");
    expect(codeOf(() => tsl.mat2(tsl.vec3(1, 2, 3), tsl.vec3(4, 5, 6)))).toBe("tsl-type-mismatch");
    // A matrix cannot be made larger.
    expect(codeOf(() => tsl.mat4(tsl.mat3(1)))).toBe("tsl-type-mismatch");
  });

  it("products follow the column-vector convention", () => {
    // Column-major (1, 2, 3, 4) is the matrix [[1, 3], [2, 4]].
    const m = tsl.mat2(1, 2, 3, 4);
    close(at(tsl.mul(m, tsl.vec2(1, 1))), [4, 6]);
    // A row vector times the matrix is the transpose applied to the vector.
    close(at(tsl.mul(tsl.vec2(1, 1), m)), [3, 7]);
    close(at(tsl.mul(m, tsl.mat2(0, 1, 1, 0))), [3, 4, 1, 2]);
    close(at(tsl.mul(m, 2)), [2, 4, 6, 8]);
    close(at(tsl.add(m, tsl.mat2(1))), [2, 2, 3, 5]);
    expect(tsl.mul(tsl.modelWorldMatrix, tsl.vec4(1, 0, 0, 1)).type).toBe("vec4");
    expect(tsl.mul(tsl.modelWorldMatrix, tsl.cameraViewMatrix).type).toBe("mat4");
    expect(codeOf(() => tsl.mul(tsl.modelWorldMatrix, tsl.vec3(1, 0, 0)))).toBe("tsl-type-mismatch");
    expect(codeOf(() => tsl.mul(tsl.mat2(1), tsl.mat3(1)))).toBe("tsl-type-mismatch");
    expect(codeOf(() => tsl.div(tsl.mat2(1), 2))).toBe("tsl-type-mismatch");
    expect(codeOf(() => tsl.sin(tsl.mat2(1)))).toBe("tsl-type-mismatch");
  });

  it("transpose, determinant and inverse", () => {
    close(at(tsl.transpose(tsl.mat2(1, 2, 3, 4))), [1, 3, 2, 4]);
    close(at(tsl.determinant(tsl.mat2(1, 2, 3, 4))), [-2]);
    // A triangular matrix: the determinant is the product of the diagonal.
    close(at(tsl.determinant(tsl.mat3(2, 0, 0, 5, 3, 0, 7, 9, 4))), [24]);
    close(at(tsl.determinant(tsl.modelWorldMatrix)), [24]);
    for (const [matrix, size] of [
      [tsl.mat2(2, 0.5, -0.7, 1.1), 2],
      [tsl.mat3(2, 0.5, -1, 0.1, 1.5, 0.4, -0.7, 0.2, 1.1), 3],
      [tsl.mat4(2, 0.5, -1, 0.3, 0.1, 1.5, 0.4, -0.2, -0.7, 0.2, 1.1, 0.6, 0.9, -0.4, 0.25, 1.3), 4]
    ] as const) {
      // M times its inverse is the identity.
      const identity = Array.from({ length: size * size }, (_, index) => (index % (size + 1) === 0 ? 1 : 0));
      close(at(tsl.mul(matrix, tsl.inverse(matrix))), identity);
      close(at(tsl.mul(tsl.inverse(matrix), matrix)), identity);
    }
    // The inverse of a translate-and-scale matrix undoes it.
    close(at(tsl.inverse(tsl.modelWorldMatrix).mul(tsl.vec4(7, 1, 5, 1))), [1, 1, 1, 1]);
    expect(codeOf(() => tsl.inverse(tsl.vec3(1, 2, 3)))).toBe("tsl-type-mismatch");
    expect(codeOf(() => tsl.determinant(tsl.float(1)))).toBe("tsl-type-mismatch");
  });
});

describe("tsl accessors: values", () => {
  it("model accessors", () => {
    close(at(tsl.modelWorldMatrix.mul(tsl.vec4(tsl.positionLocal, 1))), [7, 1, 5, 1]);
    close(at(tsl.modelPosition), [5, -2, 1]);
    close(at(tsl.modelScale), [2, 3, 4]);
    close(at(tsl.modelNormalMatrix.mul(tsl.vec3(1, 1, 1))), [1 / 2, 1 / 3, 1 / 4]);
    // View times model: the local point (1, 1, 1) is at world (7, 1, 5), one unit in front of the camera plane z = 4.
    close(at(tsl.modelViewMatrix.mul(tsl.vec4(tsl.positionLocal, 1))), [7, 1, 1, 1]);
    close(at(tsl.modelViewProjection), [7 * 1.5, 1 * 2.5, -1.002 * 1 - 0.2002, -1]);
    close(at(tsl.positionGeometry), [1, 1, 1]);
    close(at(tsl.normalGeometry), [0, 0, 1]);
  });

  it("camera and view-space accessors", () => {
    close(at(tsl.positionView), [7, 1, 1]);
    close(at(tsl.cameraWorldMatrix.mul(tsl.vec4(0, 0, 0, 1))), [0, 0, 4, 1]);
    close(at(tsl.cameraNormalMatrix), [1, 0, 0, 0, 1, 0, 0, 0, 1]);
    close(at(tsl.normalView), [0, 0, 1]);
    close(at(tsl.mul(tsl.cameraProjectionMatrixInverse, tsl.cameraProjectionMatrix)), [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1], 5);
    const length = Math.hypot(7, 1, 1);
    // Toward the camera in view space; away from the camera in world space.
    close(at(tsl.positionViewDirection), [-7 / length, -1 / length, -1 / length]);
    close(at(tsl.positionWorldDirection), [7 / length, 1 / length, 1 / length]);
    // A camera turned a quarter turn about y: world +x becomes view -z, so a +x normal faces away from the camera.
    const turned = [0, 0, -1, 0, 0, 1, 0, 0, 1, 0, 0, 0, 0, 0, 0, 1];
    close(at(tsl.normalView, { cameraViewMatrix: turned, normalWorld: [1, 0, 0] }), [0, 0, -1]);
  });

  it("screen, second UV set, vertex colour and facing", () => {
    close(at(tsl.screenCoordinate), [32.5, 96.5]);
    close(at(tsl.screenSize), [128, 256]);
    close(at(tsl.screenUV), [32.5 / 128, 96.5 / 256]);
    close(at(tsl.viewportUV), at(tsl.screenUV));
    close(at(tsl.viewportCoordinate), at(tsl.screenCoordinate));
    close(at(tsl.viewportSize), at(tsl.screenSize));
    close(at(tsl.uv()), [0.3, 0.7]);
    close(at(tsl.uv(0)), [0.3, 0.7]);
    close(at(tsl.uv(1)), [0.9, 0.1]);
    close(at(tsl.vertexColor()), [0.2, 0.4, 0.6, 0.8]);
    expect(tsl.vertexColor().type).toBe("vec4");
    expect(at(tsl.frontFacing)).toEqual([1]);
    expect(at(tsl.faceDirection)).toEqual([1]);
    expect(at(tsl.faceDirection, { frontFacing: false })).toEqual([-1]);
    // varying() does not change the value, only where it is computed.
    close(at(tsl.varying(tsl.positionLocal.mul(2))), [2, 2, 2]);
    close(at(tsl.positionLocal.mul(2).toVarying()), [2, 2, 2]);
    // A constant needs no interpolation.
    expect(tsl.varying(tsl.vec3(1, 2, 3)).data.k).toBe("const");
    expect(codeOf(() => tsl.varying(tsl.frontFacing))).toBe("tsl-type-mismatch");
    expect(codeOf(() => tsl.varying(tsl.modelWorldMatrix))).toBe("tsl-type-mismatch");
    // 6.4.3: geometry carries four UV sets; uv(3) is the fourth, uv(4) does not exist.
    expect(tsl.uv(3).data).toEqual({ k: "builtin", name: "uv3" });
    expect(codeOf(() => tsl.uv(4))).toBe("tsl-unsupported-node");
    // A matrix of the wrong size in the context is named instead of read out of range.
    expect(codeOf(() => tsl.evaluate(tsl.modelPosition, { modelWorldMatrix: [1, 0, 0, 0, 1, 0, 0, 0, 1] }))).toBe("invalid-tsl-graph");
    expect(codeOf(() => tsl.evaluate(tsl.modelPosition, {}))).toBe("invalid-tsl-graph");
  });
});

describe("tsl accessors: lowering to GLSL and WGSL", () => {
  it("matrix accessors read the frame uniforms each language exposes", () => {
    const text = sources({
      colorNode: tsl.modelWorldMatrix.mul(tsl.vec4(1, 0, 0, 1)).xyz
        .add(tsl.cameraViewMatrix.mul(tsl.vec4(0, 1, 0, 1)).xyz)
        .add(tsl.cameraProjectionMatrix.mul(tsl.vec4(0, 0, 1, 1)).xyz)
        .add(tsl.modelNormalMatrix.mul(tsl.vec3(0, 0, 1)))
    });
    expect(text.glsl).toContain("modelMatrix * vec4(1.0, 0.0, 0.0, 1.0)");
    expect(text.glsl).toContain("viewMatrix * vec4(0.0, 1.0, 0.0, 1.0)");
    expect(text.glsl).toContain("projectionMatrix * vec4(0.0, 0.0, 1.0, 1.0)");
    expect(text.glsl).toContain("normalMatrix * vec3(0.0, 0.0, 1.0)");
    expect(text.wgsl).toContain("aura.u_modelMatrix * vec4<f32>(1.0, 0.0, 0.0, 1.0)");
    expect(text.wgsl).toContain("aura.u_viewMatrix * vec4<f32>(0.0, 1.0, 0.0, 1.0)");
    expect(text.wgsl).toContain("aura.u_projectionMatrix * vec4<f32>(0.0, 0.0, 1.0, 1.0)");
    // The renderer keeps the 3 x 3 normal matrix in a 4 x 4 slot.
    expect(text.wgsl).toContain("mat3x3<f32>(aura.u_normalMatrix[0].xyz, aura.u_normalMatrix[1].xyz, aura.u_normalMatrix[2].xyz) * vec3<f32>(0.0, 0.0, 1.0)");
  });

  it("matrix constructors and inverse use each language's own form", () => {
    const u = tsl.uv().x;
    const text = sources({
      colorNode: tsl.mat3(u).mul(tsl.vec3(1, 1, 1))
        .add(tsl.mat3(tsl.modelWorldMatrix).mul(tsl.vec3(1, 0, 0)))
        .add(tsl.inverse(tsl.mat3(tsl.vec3(u, 0, 0), tsl.vec3(0, 1, 0), tsl.vec3(0, 0, 1))).mul(tsl.vec3(1, 0, 0)))
        .add(tsl.transpose(tsl.mat3(tsl.cameraViewMatrix)).mul(tsl.vec3(0, 1, 0)))
        .add(tsl.vec3(tsl.determinant(tsl.cameraViewMatrix), 0, 0))
    });
    // GLSL builds a diagonal matrix from one value and cuts a mat3 out of a mat4; WGSL writes both out.
    expect(text.glsl).toContain("mat3(vTslUv.x)");
    expect(text.glsl).toContain("mat3(modelMatrix)");
    expect(text.wgsl).toContain("mat3x3<f32>(input.vTslUv.x, 0.0, 0.0, 0.0, input.vTslUv.x, 0.0, 0.0, 0.0, input.vTslUv.x)");
    expect(text.wgsl).toContain("mat3x3<f32>(aura.u_modelMatrix[0].xyz, aura.u_modelMatrix[1].xyz, aura.u_modelMatrix[2].xyz)");
    // GLSL ES 3.00 has inverse(); WGSL gets one declared function per matrix size it uses.
    expect(text.glsl).toMatch(/inverse\(t\d+\)/);
    expect(text.glsl).not.toContain("tslInverse");
    expect(text.wgsl.match(/fn tslInverse3\(m: mat3x3<f32>\) -> mat3x3<f32>/g)).toHaveLength(1);
    expect(text.wgsl).toMatch(/tslInverse3\(t\d+\)/);
    expect(text.wgsl).not.toContain("fn tslInverse4");
    expect(text.glsl).toMatch(/transpose\(t\d+\)/);
    expect(text.wgsl).toMatch(/transpose\(t\d+\)/);
    expect(text.glsl).toContain("determinant(viewMatrix)");
    expect(text.wgsl).toContain("determinant(aura.u_viewMatrix)");
    expect(sources({ colorNode: tsl.cameraWorldMatrix.mul(tsl.vec4(0, 0, 0, 1)).xyz }).wgsl).toContain("fn tslInverse4(m: mat4x4<f32>) -> mat4x4<f32>");
  });

  it("the second UV set and vertex colour become required engine attributes at their fixed locations", () => {
    const options = { colorNode: tsl.vec3(tsl.uv(1), 0).add(tsl.vertexColor().rgb) };
    const text = sources(options);
    // The marker lists the attributes in a fixed order, whichever is used first in the graph.
    expect(text.glslVertex).toContain("// @aura3d-tsl-attributes:a_uv1,a_color");
    expect(sources({ colorNode: tsl.vertexColor().rgb.add(tsl.vec3(tsl.uv(1), 0)) }).glslVertex).toContain("// @aura3d-tsl-attributes:a_uv1,a_color");
    expect(text.glslVertex).toContain("in vec2 a_uv1;");
    expect(text.glslVertex).toContain("in vec4 a_color;");
    expect(text.glslVertex).toContain("vTslUv1 = a_uv1;");
    expect(text.glslVertex).toContain("vTslColor = a_color;");
    // The geometry's fixed stream locations on WebGPU: colour 4, second UV set 7.
    expect(text.wgslVertex).toContain("@location(4) color: vec4<f32>");
    expect(text.wgslVertex).toContain("@location(7) uv1: vec2<f32>");
    expect(text.wgslVertex).toContain("output.vTslUv1 = uv1;");
    expect(text.wgslVertex).toContain("output.vTslColor = color;");
    expect(text.wgsl).toContain("input.vTslUv1");
    expect(text.wgsl).toContain("input.vTslColor");
    const instance = createCustomShaderMaterial(material.node(options).custom!);
    // A geometry without these attributes fails the draw with the material-geometry contract error on both back ends.
    expect(instance.requiredAttributes).toEqual(expect.arrayContaining(["a_position", "a_uv1", "a_color"]));
    expect(instance.compile(new MockRenderDevice()).ok).toBe(true);
    instance.dispose();
    // A material that reads neither asks for neither.
    const plain = createCustomShaderMaterial(material.node({ colorNode: tsl.vec3(tsl.uv(), 0) }).custom!);
    expect(plain.requiredAttributes).not.toContain("a_uv1");
    expect(plain.requiredAttributes).not.toContain("a_color");
    plain.dispose();
    // In the vertex stage they are read directly.
    const displaced = sources({ positionNode: tsl.positionLocal.add(tsl.vec3(tsl.uv(1), 0)) });
    expect(displaced.glslVertex).toContain("// @aura3d-tsl-attributes:a_uv1");
    expect(displaced.wgslVertex).toContain("@location(7) uv1: vec2<f32>");
  });

  it("screen coordinates are measured from the top-left corner on both back ends", () => {
    const text = sources({ colorNode: tsl.vec3(tsl.screenUV, 0) });
    // GLSL window coordinates have y up, so y is flipped; the WebGPU framebuffer's y already points down.
    expect(text.glsl).toContain("vec2(gl_FragCoord.x, uResolution.y - gl_FragCoord.y)");
    expect(text.glsl).toMatch(/\(t\d+ \/ uResolution\)/);
    expect(text.wgsl).toContain("@fragment fn fs_main(@builtin(position) tslFragCoord: vec4<f32>) -> @location(0) vec4<f32>");
    expect(text.wgsl).toContain("(tslFragCoord.xy / aura.u_resolution)");
    // With varyings the window position comes from the varyings struct.
    const withVaryings = sources({ colorNode: tsl.vec3(tsl.screenUV, tsl.uv().x) });
    expect(withVaryings.wgsl).toContain("@fragment fn fs_main(input: TslVaryings) -> @location(0) vec4<f32>");
    expect(withVaryings.wgsl).toContain("let tslFragCoord: vec4<f32> = input.position;");
    // Per-fragment values cannot be read in the vertex stage.
    expect(codeOf(() => tsl.compile({ positionNode: tsl.positionLocal.add(tsl.vec3(tsl.screenUV, 0)) }))).toBe("invalid-tsl-graph");
    expect(codeOf(() => tsl.compile({ colorNode: tsl.vec3(tsl.varying(tsl.screenUV), 0) }))).toBe("invalid-tsl-graph");
  });

  it("facing arrives as a built-in in each language", () => {
    const text = sources({ colorNode: tsl.select(tsl.frontFacing, tsl.vec3(0, 1, 0), tsl.vec3(1, 0, 0)).mul(tsl.faceDirection), side: "double" });
    expect(text.glsl).toContain("gl_FrontFacing");
    expect(text.wgsl).toContain("@builtin(front_facing) tslFrontFacing: bool");
    expect(text.wgsl).toMatch(/select\(vec3<f32>\(1\.0, 0\.0, 0\.0\), vec3<f32>\(0\.0, 1\.0, 0\.0\), tslFrontFacing\)/);
    expect(codeOf(() => tsl.compile({ positionNode: tsl.positionLocal.mul(tsl.faceDirection) }))).toBe("invalid-tsl-graph");
  });

  it("varying() computes in the vertex stage and reads the interpolated value in the fragment stage", () => {
    const wave = tsl.varying(tsl.sin(tsl.positionLocal.x.mul(4)));
    const text = sources({ colorNode: tsl.vec3(wave, wave, tsl.varying(tsl.uv().mul(2)).y) });
    // The sine is computed per vertex, once, and not in the fragment stage.
    expect(text.glslVertex).toMatch(/sin\(t\d+\)/);
    expect(text.glsl).not.toContain("sin(");
    expect(text.wgsl).not.toContain("sin(");
    expect(text.glslVertex).toContain("out float vTslVarying0;");
    expect(text.glslVertex).toContain("out vec2 vTslVarying1;");
    expect(text.glsl).toContain("in float vTslVarying0;");
    expect(text.glslVertex).toMatch(/vTslVarying0 = t\d+;/);
    expect(text.glsl).toContain("vec3(vTslVarying0, vTslVarying0, vTslVarying1.y)");
    // Both stages declare the same interface.
    const struct = (source: string): string => /struct TslVaryings \{[^}]*\};/.exec(source)![0];
    expect(struct(text.wgslVertex)).toBe(struct(text.wgsl));
    expect(struct(text.wgsl)).toContain("@location(0) vTslVarying0: f32,");
    expect(struct(text.wgsl)).toContain("@location(1) vTslVarying1: vec2<f32>,");
    expect(text.wgslVertex).toMatch(/output\.vTslVarying0 = t\d+;/);
    expect(text.wgsl).toContain("vec3<f32>(input.vTslVarying0, input.vTslVarying0, input.vTslVarying1.y)");
  });

  it("a material using every added accessor bakes with both languages and compiles on the mock device", () => {
    const colorNode = tsl.modelWorldMatrix.mul(tsl.vec4(tsl.positionLocal, 1)).xyz
      .add(tsl.modelNormalMatrix.mul(tsl.normalLocal)).add(tsl.modelViewMatrix.mul(tsl.vec4(tsl.positionLocal, 1)).xyz)
      .add(tsl.varying(tsl.modelViewProjection.xyz)).add(tsl.modelPosition).add(tsl.modelScale)
      .add(tsl.cameraWorldMatrix.mul(tsl.vec4(0, 0, 0, 1)).xyz).add(tsl.cameraProjectionMatrixInverse.mul(tsl.vec4(0, 1, 0, 0)).xyz)
      .add(tsl.cameraNormalMatrix.mul(tsl.normalWorld)).add(tsl.positionView).add(tsl.positionViewDirection).add(tsl.positionWorldDirection)
      .add(tsl.positionGeometry).add(tsl.normalView).add(tsl.normalGeometry)
      .add(tsl.vec3(tsl.screenCoordinate, 0)).add(tsl.vec3(tsl.screenSize, 0)).add(tsl.vec3(tsl.screenUV, 0))
      .add(tsl.vec3(tsl.viewportCoordinate, 0)).add(tsl.vec3(tsl.viewportSize, 0)).add(tsl.vec3(tsl.viewportUV, 0))
      .add(tsl.vec3(tsl.uv(1), 0)).add(tsl.vertexColor().rgb).mul(tsl.faceDirection)
      .add(tsl.vec3(tsl.determinant(tsl.mat2(tsl.uv(), tsl.uv())), tsl.transpose(tsl.mat4(1)).mul(tsl.vec4(1, 1, 1, 1)).x, tsl.inverse(tsl.mat2(tsl.uv().x.add(1))).mul(tsl.uv()).x));
    const instance = createCustomShaderMaterial(material.node({ colorNode, side: "double" }).custom!);
    expect(instance.sources.wgsl?.vertex).toContain("@vertex");
    expect(instance.compile(new MockRenderDevice()).ok).toBe(true);
    instance.dispose();
    for (const name of ["modelWorldMatrix", "modelNormalMatrix", "modelViewMatrix", "modelViewProjection", "modelPosition", "modelScale", "cameraViewMatrix",
      "cameraProjectionMatrix", "cameraWorldMatrix", "cameraProjectionMatrixInverse", "cameraNormalMatrix", "positionView", "positionViewDirection",
      "positionWorldDirection", "positionGeometry", "normalView", "normalGeometry", "screenCoordinate", "screenSize", "screenUV", "viewportCoordinate",
      "viewportSize", "viewportUV", "vertexColor", "frontFacing", "faceDirection", "varying", "mat2", "mat3", "mat4", "transpose", "determinant", "inverse"]) {
      expect(tsl.supportedNames, name).toContain(name);
      expect((tsl as unknown as Record<string, unknown>)[name], name).toBeDefined();
    }
  });
});
