import { describe, expect, it, vi } from "vitest";
import { WebGL2DrawCallBinder } from "../../../packages/rendering/src/webgl2/MultiDraw";
import { floatUniformUnchanged, storeFloatUniform } from "../../../packages/rendering/src/webgl2/uniformValueCompare";

/**
 * Parity step 3b: the last-value comparison of float uniform uploads moved out of the per-uniform callback into small
 * functions of their own (packages/rendering/src/webgl2/uniformValueCompare.ts) so it runs unboxed. A lit, shadowed
 * material compares about 650 floats per draw; inline they cost about 7 KB of heap numbers per draw (pbr harness scene:
 * 603 KB to 546 KB allocated per frame). These cases pin what must not change: an unchanged value is skipped, and a
 * changed one is uploaded on the very next draw, for every element kind and position.
 */
function binderWith(types: Record<string, string>) {
  const calls: { setter: string; name: unknown; data: number[] }[] = [];
  const record = (setter: string) => vi.fn((location: { name: string }, ...rest: unknown[]) => {
    const data = rest[rest.length - 1] as ArrayLike<number>;
    calls.push({ setter, name: location.name, data: Array.from(data) });
  });
  const gl = {
    getUniformLocation: (_program: unknown, name: string) => ({ name }),
    uniform1fv: record("uniform1fv"), uniform2fv: record("uniform2fv"), uniform3fv: record("uniform3fv"), uniform4fv: record("uniform4fv"),
    uniformMatrix4fv: record("uniformMatrix4fv"), uniformMatrix3fv: record("uniformMatrix3fv")
  };
  const binder = new WebGL2DrawCallBinder({ counters: { uniformLocationLookupCount: 0 }, stateCache: { onInvalidate() {} }, gl } as never);
  const shader = {
    handle: {},
    reflection: { uniforms: new Set(Object.keys(types)), uniformDetails: new Map(Object.entries(types).map(([name, type]) => [name, { type }])) }
  };
  return { calls, upload: (uniforms: Map<string, unknown>) => binder.uploadUniforms(shader as never, uniforms as never) };
}

describe("float uniform upload: a changed value is uploaded on the next draw", () => {
  it("skips an unchanged matrix and uploads it again after any one element changes", () => {
    const { calls, upload } = binderWith({ u_modelMatrix: "mat4" });
    const matrix = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 2, 3, 4, 1]);
    const uniforms = new Map<string, unknown>([["u_modelMatrix", matrix]]);
    upload(uniforms);
    upload(uniforms);
    expect(calls).toHaveLength(1);
    // Every position, first and last included: the comparison reads the whole value.
    for (const index of [0, 7, 15]) {
      matrix[index] = matrix[index]! + 0.5;
      upload(uniforms);
      expect(calls[calls.length - 1]!.data[index]).toBe(matrix[index]);
      upload(uniforms);
    }
    expect(calls).toHaveLength(4);
    expect(calls.every((call) => call.setter === "uniformMatrix4fv")).toBe(true);
  });

  it("does the same for a plain number array and for a long vec4 array", () => {
    const { calls, upload } = binderWith({ u_baseColor: "vec4", u_lightData: "vec4" });
    const colour = [0.8, 0.4, 0.2, 1];
    const lights = new Float32Array(384);
    const uniforms = new Map<string, unknown>([["u_baseColor", colour], ["u_lightData", lights]]);
    upload(uniforms);
    upload(uniforms);
    expect(calls.map((call) => call.name)).toEqual(["u_baseColor", "u_lightData"]);
    lights[383] = 2.5;
    upload(uniforms);
    expect(calls.map((call) => call.name)).toEqual(["u_baseColor", "u_lightData", "u_lightData"]);
    expect(calls[2]!.data[383]).toBe(2.5);
    colour[3] = 0.5;
    upload(uniforms);
    expect(calls[3]).toMatchObject({ name: "u_baseColor", setter: "uniform4fv" });
    upload(uniforms);
    expect(calls).toHaveLength(4);
  });

  it("uploads a different array object with a changed value, and skips one with equal content", () => {
    const { calls, upload } = binderWith({ u_tint: "vec3" });
    upload(new Map([["u_tint", [0.1, 0.2, 0.3]]]));
    upload(new Map([["u_tint", new Float32Array([0.1, 0.2, 0.3])]]));
    expect(calls).toHaveLength(1);
    upload(new Map([["u_tint", new Float32Array([0.1, 0.2, 0.35])]]));
    expect(calls).toHaveLength(2);
    // A length change replaces the snapshot and uploads.
    upload(new Map([["u_tint", new Float32Array([0.1, 0.2, 0.35, 0.1, 0.2, 0.35])]]));
    expect(calls).toHaveLength(3);
  });

  it("compares in float32, as WebGL uploads: a difference below float32 precision is not a change", () => {
    const { calls, upload } = binderWith({ u_tint: "vec3" });
    const tint = [0.1, 0.2, 0.3];
    const uniforms = new Map<string, unknown>([["u_tint", tint]]);
    upload(uniforms);
    tint[0] = tint[0]! + Number.EPSILON;
    upload(uniforms);
    expect(calls).toHaveLength(1);
    tint[0] = 0.1 + 1e-6;
    upload(uniforms);
    expect(calls).toHaveLength(2);
  });

  it("uploads a value holding NaN on every draw (NaN never equals the snapshot)", () => {
    const { calls, upload } = binderWith({ u_tint: "vec3" });
    const uniforms = new Map<string, unknown>([["u_tint", [0.1, Number.NaN, 0.3]]]);
    upload(uniforms);
    upload(uniforms);
    upload(uniforms);
    expect(calls).toHaveLength(3);
  });
});

describe("uniformValueCompare", () => {
  it("floatUniformUnchanged agrees with an element-wise float32 comparison for every input kind", () => {
    const snapshot = new Float32Array([0.1, 0.2, 0.3, 4]);
    expect(floatUniformUnchanged(snapshot, [0.1, 0.2, 0.3, 4], 4)).toBe(true);
    expect(floatUniformUnchanged(snapshot, new Float32Array([0.1, 0.2, 0.3, 4]), 4)).toBe(true);
    expect(floatUniformUnchanged(snapshot, new Float64Array([0.1, 0.2, 0.3, 4]), 4)).toBe(true);
    expect(floatUniformUnchanged(snapshot, [0.1, 0.2, 0.3, 5], 4)).toBe(false);
    expect(floatUniformUnchanged(snapshot, new Float32Array([0.11, 0.2, 0.3, 4]), 4)).toBe(false);
    expect(floatUniformUnchanged(snapshot, new Float64Array([0.1, 0.2, 0.31, 4]), 4)).toBe(false);
    // Only the first `length` elements are compared.
    expect(floatUniformUnchanged(snapshot, [0.1, 0.2, 9, 9], 2)).toBe(true);
    // Signed zero equals zero, as `!==` treats it; NaN equals nothing.
    expect(floatUniformUnchanged(new Float32Array([0]), [-0], 1)).toBe(true);
    expect(floatUniformUnchanged(new Float32Array([Number.NaN]), [Number.NaN], 1)).toBe(false);
  });

  it("storeFloatUniform writes the float32 conversion of each element", () => {
    const snapshot = new Float32Array(4);
    storeFloatUniform(snapshot, [0.1, 0.2, 0.3, 4], 4);
    expect(Array.from(snapshot)).toEqual([Math.fround(0.1), Math.fround(0.2), Math.fround(0.3), 4]);
    expect(floatUniformUnchanged(snapshot, [0.1, 0.2, 0.3, 4], 4)).toBe(true);
    storeFloatUniform(snapshot, new Float32Array([5, 6, 7, 8]), 2);
    expect(Array.from(snapshot)).toEqual([5, 6, Math.fround(0.3), 4]);
  });
});
