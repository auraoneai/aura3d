import { expect, it } from "vitest";
import { parseLDraw } from "../../../packages/assets/src/loaders/LegacySceneLoaders";
import { conditionalLineVisible } from "../../../packages/rendering/src/forward/ConditionalLine";
import { lines } from "../../../packages/engine/src/agent-api/nodes/lines";
import { material } from "../../../packages/engine/src/agent-api/nodes/material";
import { tsl } from "../../../packages/engine/src/agent-api/nodes/tsl/index";
import { AuraCustomShaderMaterial } from "../../../packages/engine/src/agent-api/compiler/customMaterial";
import { ShaderLibrary } from "../../../packages/rendering/src/ShaderLibraryCore";

it("retains transformed MPD edges and mirrors projected visibility under a camera orbit", async () => {
  const parsed = await parseLDraw(`0 FILE main.ldr
1 4 10 0 0 -1 0 0 0 1 0 0 0 1 fold.dat
0 FILE fold.dat
2 24 0 0 0 1 0 0
5 16 0 0 0 1 0 0 0 1 0 0 0 1`);
  expect(parsed.edges).toHaveLength(2);
  const [line, fold] = parsed.edges!;
  expect(line!.points).toEqual(fold!.points);
  expect(fold!.points[1][0]).toBeCloseTo(0.0036, 8);
  expect(fold!.colorCode).toBe("4");
  const controls = fold!.controls!;
  expect(controls[0][1]).toBe(-0.0004);
  expect(controls[1][2]).toBe(-0.0004);
  expect(lines.conditional({ points: fold!.points, controls }).toJSON().controls).toEqual(controls);
  expect(() => lines.conditional({ points: fold!.points, controls: [] })).toThrow(/controls/);
  for (let i = 0; i < 64; i++) {
    const angle = (i + 0.5) * Math.PI / 32, c = Math.cos(angle), s = Math.sin(angle);
    const view = [1,0,0,0, 0,c,s,s, 0,-s,c,c, 0,0,0,1];
    for (const mirror of [1, -1]) {
      const model = [mirror,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1];
      expect(conditionalLineVisible([...fold!.points, ...controls], model, view)).toBe(c * s < 0);
    }
  }
});

it("shares the seeded timber graph across UV seams and emits paired stages", () => {
  const sample = (seed: number, uv: number[]) => tsl.evaluate(material.woodNode({ seed }), { positionLocal: [0.5,0.1,0.5], uv });
  expect(sample(32, [0,0])).toEqual(sample(32, [1,1]));
  expect(sample(32, [0,0])).not.toEqual(sample(33, [0,0]));
  const spec = material.wood({ seed: 32 }).custom!;
  expect(spec.glsl.fragment).toContain("sin(");
  expect(spec.wgsl?.fragment).toContain("sin(");
  expect(() => material.wood({ scale: 0 })).toThrow(/scale/);
});

const options = {
  attributes: { a_position: 0 },
  glsl: {
    vertex: "#version 300 es\nlayout(location=0) in vec3 a_position;\nvoid main(){vec3 cameraPosition=vec3(0.);gl_Position=vec4(a_position+cameraPosition,1.);}\n",
    fragment: "#version 300 es\nprecision highp float;\nuniform vec3 u_cameraPosition;\nout vec4 color;\nvoid main(){color=vec4(u_cameraPosition,1.);}\n"
  },
  wgsl: {
    vertex: "@vertex fn vs(@location(0) p:vec3<f32>)->@builtin(position) vec4<f32>{return vec4<f32>(p,1.);}",
    fragment: "struct Data {u_cameraPosition:vec3<f32>,}\n@group(0) @binding(0) var<uniform> data:Data;\n@fragment fn fs()->@location(0) vec4<f32>{return vec4<f32>(data.u_cameraPosition,1.);}"
  },
  uniforms: { u_cameraPosition: { type: "vec3", value: [1,0,0] } }
} as const;
it("preserves all four authored stages through the registered shader library", () => {
  const runtime = new AuraCustomShaderMaterial(material.raw(options).custom!);
  try {
    const compiled = new ShaderLibrary().compileSource(runtime.shaderKey, { defines: { EXTRA: true } });
    expect(compiled.vertex).toBe(options.glsl.vertex);
    expect(compiled.fragment).toBe(options.glsl.fragment);
    expect(compiled.webgpu?.vertex).toBe(options.wgsl.vertex);
    expect(compiled.webgpu?.fragment).toBe(options.wgsl.fragment);
    expect(compiled.portableBindings?.map(binding => binding.name)).toEqual(["u_cameraPosition"]);
  } finally { runtime.dispose(); }
  const duplicate = options.glsl.fragment.replace("out vec4", "uniform vec3 u_cameraPosition; out vec4");
  expect(() => material.raw({ ...options, glsl: { ...options.glsl, fragment: duplicate } })).toThrow(/conflicting/);
  expect(() => material.raw({ ...options, attributes: { a_position: 3 } })).toThrow(/missing input/);
  expect(() => material.raw({ ...options, uniforms: {} })).toThrow(/uniform block/);
});
