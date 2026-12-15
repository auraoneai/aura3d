import { describe, expect, it } from "vitest";
import { readGlsl, readShaderToy, writeGraph, writeShaders } from "../../../packages/engine/src/agent-api/nodes/tsl/translator.js";
import { conflictingUniform, duplicateUniform, linkedFragment, linkedLibrary } from "./shaders/linked-fragments.js";
import { evaluateTsl } from "../../../packages/engine/src/agent-api/nodes/tsl/interpret.js";

describe("R187-020 linked fragment translation", () => {
  it("preserves linked helper lines, animated uniforms and the ShaderToy coordinate origin", () => {
    const library = readGlsl(`/* helper
    library */
    float pulse(float t) {
      return 0.5 + 0.5 * sin(t);
    }
    vec3 pulse(vec3 t) { return cos(t); }`, "pulse.glsl");
    const entry = readShaderToy(`uniform float gain;
    void mainImage(out vec4 color, in vec2 pixel) {
      vec2 uv = pixel / iResolution.xy;
      color = vec4(uv, gain * pulse(iTime), 1.0);
    }`);
    const graph = writeGraph(entry, [library], { gain: 0.8 });
    const result = writeShaders(graph);
    for (const time of [0, Math.PI / 2, Math.PI]) {
      const color = evaluateTsl(graph.colorNode, { time, screenSize: [640, 480], screenCoordinate: [80, 120] }).value;
      expect(color[0]).toBeCloseTo(0.125);
      expect(color[1]).toBeCloseTo(0.75);
      expect(color[2]).toBeCloseTo(0.4 * (1 + Math.sin(time)));
      expect(color[3]).toBe(1);
    }
    for (const [key, source] of [["glsl", result.fragment], ["wgsl", result.wgsl.fragment]] as const) {
      const line = source.split("\n").findIndex(s => s.includes("sin(")) + 1;
      expect(result.sourceMap[key].get(line)).toEqual({ file: "pulse.glsl", line: 4 });
      expect([...result.sourceMap[key].values()]).toContainEqual({ file: "image.glsl", line: 4 });
    }
    expect(result.uniforms.map(u => u.name)).toContain("gain");
  });

  it("links shared uniforms once and preserves compound assignment and fragment inputs", () => {
    const library = readGlsl(linkedLibrary, "pulse.glsl");
    const entry = readGlsl(linkedFragment);
    const graph = writeGraph(entry, [library], { amplitude: 0.5 });
    const result = writeShaders(graph);
    expect(result.uniforms.map(u => u.name)).toEqual(["amplitude"]);
    for (const frontFacing of [true, false]) {
      const context = { time: Math.PI / 2, uv: [0.75, 0.25], depth: 0.75, frontFacing };
      expect(evaluateTsl(graph.colorNode, context).value).toEqual([0.375, 0.125, frontFacing ? 0.25 : 0.375, 0.5]);
    }
    for (const map of Object.values(result.sourceMap)) {
      expect([...map.values()]).toContainEqual({ file: "pulse.glsl", line: 4 });
      expect([...map.values()]).toContainEqual({ file: "fragment.glsl", line: 5 });
    }
    expect(() => writeGraph(readGlsl(duplicateUniform))).toThrow(/fragment.glsl:2.*duplicate/);
    expect(() => writeGraph(readGlsl(conflictingUniform), [library])).toThrow(/fragment.glsl:2.*conflicting uniform/);
    expect(() => writeGraph(entry, [library], { amplitude: Number.MAX_VALUE })).toThrow(/pulse.glsl:1.*invalid/);
  });

  it("compiles GLSL with named output and configurable vector uniforms", () => {
    const graph = writeGraph(readGlsl(`#version 300 es
      uniform vec3 tint;
      layout(location=0) out vec4 color;
      void main() { color = vec4(tint * v_uv.x, 1.0); }`), [], { tint: [1, 0.5, 0.25] });
    expect(evaluateTsl(graph.colorNode, { uv: [0.5, 0] }).value).toEqual([0.5, 0.25, 0.125, 1]);
    expect(writeShaders(graph).wgsl.fragment).toContain("@fragment");
  });

  it("exposes a lazy reader through tsl and rejects untrusted AST shapes", async () => {
    const { tsl } = await import("../../../packages/engine/src/agent-api/nodes/tsl/index.js");
    const translator = await tsl.translator();
    const entry = translator.readGlsl("void main(){ outColor = vec4(u_time); }");
    expect(Object.isFrozen(entry.functions[0]!.body)).toBe(true);
    expect(() => translator.writeGraph({ ...entry })).toThrow(/readGlsl/);
    const graph = translator.writeGraph(entry);
    expect(evaluateTsl(graph.colorNode, { time: 0.25 }).value).toEqual([0.25, 0.25, 0.25, 0.25]);
    expect(() => writeGraph(readGlsl("uniform float t0;"))).toThrow(/reserved uniform/);
  });

  it("rejects invalid syntax, links, signatures and values at the original source", () => {
    expect(() => readGlsl("void main(){\n  $\n}")).toThrow(/fragment.glsl:2/);
    expect(() => readGlsl("#define X \\\n (0.0)\nvoid main(){\n $\n}")).toThrow(/fragment.glsl:4/);
    expect(() => readGlsl("layout(")).toThrow(/fragment.glsl:1/);
    expect(() => writeGraph(readShaderToy("\nvoid mainImage(){}"))).toThrow(/image.glsl:2/);
    const entry = readGlsl("void main(){\n gl_FragColor=vec4(f(1.));\n}");
    expect(() => writeGraph(entry)).toThrow(/fragment.glsl:2.*no matching function/);
    expect(() => writeGraph(entry, [readGlsl("float f(float t){\n return missing;\n}", "bad")])).toThrow(/bad:2.*missing/);
    expect(() => writeGraph(entry, [readGlsl("float f(float t){return f(t);}")])).toThrow(/recursive/);
    expect(() => writeGraph(readGlsl("uniform float gain;"), [], { gain: NaN })).toThrow(/invalid float uniform/);
    expect(() => writeGraph(readGlsl("void main(){\n gl_FragColor=vec3(0.);\n}"))).toThrow(/fragment.glsl:2.*vec4/);
  });
});
