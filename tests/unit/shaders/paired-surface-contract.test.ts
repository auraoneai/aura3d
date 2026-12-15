import { spawnSync } from "node:child_process";
import { createClippingBinding } from "../../../packages/rendering/src/ClippingPlanes";
import { clippedCustom } from "../../../packages/engine/src/agent-api/nodes/shaders/clippedCustom";
import { clipping } from "../../../packages/engine/src/agent-api/nodes/clipping";

import { expect, it } from "vitest";
import { ShaderLibrary } from "../../../packages/rendering/src/ShaderLibraryCore";
import { UniformsGroup } from "../../../packages/rendering/src/UniformsGroup";
import { PortableShaderMaterial } from "../../../packages/rendering/src/PortableShaderMaterial";
import { VelocityHistory, velocityMotionInputs } from "../../../packages/rendering/src/forward/Velocity";
import { VertexBuffer } from "../../../packages/rendering/src/VertexBuffer";
import { VertexFormat } from "../../../packages/rendering/src/VertexFormat";
import { Geometry } from "../../../packages/rendering/src/Geometry";
import { deformObjectMotionGeometry } from "../../../packages/rendering/src/renderer/ObjectMotionPass";
import { applyCustomUniformWrites, AuraCustomShaderMaterial } from "../../../packages/engine/src/agent-api/compiler/customMaterial";
import { pbrHooks } from "../../../packages/engine/src/agent-api/nodes/material.pbrHooks";
import { tsl } from "../../../packages/engine/src/agent-api/nodes/tsl/index";

const raw = {
  rawAttributes: { a_position: 0 },
  uniforms: { tint: { type: "vec3", value: [1, 0, 0] } },
  glsl: {
    vertex: "#version 300 es\nlayout(location=0) in vec3 a_position;\nvoid main(){gl_Position=vec4(a_position,1.);}",
    fragment: "#version 300 es\nprecision highp float;\nuniform vec3 tint;\nout vec4 color;\nvoid main(){color=vec4(tint,1.);}"
  },
  wgsl: {
    vertex: "@vertex fn vs(@location(0) p:vec3<f32>)->@builtin(position) vec4<f32>{return vec4<f32>(p,1.);}",
    fragment: "struct Data {tint:vec3<f32>,}\n@group(0) @binding(0) var<uniform> data:Data;\n@fragment fn fs()->@location(0) vec4<f32>{return vec4<f32>(data.tint,1.);}"
  }
} as const;

it("preserves a non-prefixed clip-space binding in both registered stages and on live writes", () => {
  const shader = new AuraCustomShaderMaterial(raw);
  try {
    const stages = new ShaderLibrary().compileSource(shader.shaderKey);
    expect(stages.vertex).toBe(raw.glsl.vertex);
    expect(stages.webgpu?.fragment).toBe(raw.wgsl.fragment);
    expect(stages.portableBindings?.map(b => b.name)).toEqual(["tint"]);
    expect(applyCustomUniformWrites(shader, new Map([["tint", [0, 1, 0] as const]]))).toBe(1);
    expect(Array.from(shader.getParameter("tint") as Float32Array)).toEqual([0, 1, 0]);
  } finally { shader.dispose(); }
  expect(() => new AuraCustomShaderMaterial({ ...raw, wgsl: { vertex: raw.wgsl.vertex } })).toThrow(/both backends/);
  expect(() => new AuraCustomShaderMaterial({ ...raw, wgsl: { ...raw.wgsl, vertex: raw.wgsl.vertex.replace("vec3<f32>", "vec2f") } })).toThrow(/input type/);
  expect(() => new AuraCustomShaderMaterial({ ...raw, wgsl: { ...raw.wgsl, fragment: "// @fragment fn nope()" } })).toThrow(/entry point/);
  expect(() => new AuraCustomShaderMaterial({ ...raw, requiredFeatures: ["skinning"] })).toThrow(/missing required feature/);
});

it("maps explicit transform fields in authored order", () => {
  const shader = new AuraCustomShaderMaterial({
    ...raw, rawTransforms: ["u_modelViewProjection"],
    glsl: { ...raw.glsl, vertex: raw.glsl.vertex.replace("void main", "uniform mat4 u_modelViewProjection;\nvoid main").replace("=vec4", "=u_modelViewProjection*vec4") },
    wgsl: {
      vertex: "struct Data {u_modelViewProjection:mat4x4<f32>,tint:vec3<f32>,}\n@group(0) @binding(0) var<uniform> data:Data;\n" + raw.wgsl.vertex.replace("return ", "return data.u_modelViewProjection*"),
      fragment: raw.wgsl.fragment.replace("tint:", "u_modelViewProjection:mat4x4<f32>,tint:")
    }
  });
  try { expect(new ShaderLibrary().compileSource(shader.shaderKey).portableBindings?.map(b => b.name)).toEqual(["u_modelViewProjection", "tint"]); }
  finally { shader.dispose(); }
});

it("shares typed blocks with custom shadow stages and subtracts source from destination", () => {
  const group = new UniformsGroup("wind", [{ name: "gain", type: "float", value: 0 }]);
  const stages = {
    glsl: {
      vertex: "void main(){gl_Position=modelViewProjectionMatrix*vec4(position*wind.gain,1.);}",
      fragment: "out vec4 outColor; void main(){outColor=vec4(1.);}"
    },
    wgsl: {
      vertex: "@vertex fn vs(@location(0) p:vec3<f32>)->@builtin(position) vec4<f32>{return aura.u_modelViewProjection*vec4<f32>(p*wind.gain,1.);}",
      fragment: "@fragment fn fs()->@location(0) vec4<f32>{return vec4<f32>(1.);}"
    }
  };
  const shader = new AuraCustomShaderMaterial({ ...stages, uniformGroups: [group], blending: "custom", blendEquation: { equation: "reverse-subtract", src: "one", dst: "one", equationAlpha: "add", srcAlpha: "zero", dstAlpha: "one" }, castShadow: true, depthStages: stages, requiredFeatures: ["paired", "depth", "uniformGroups"] });
  try {
    const depth = new ShaderLibrary().compileSource(shader.customDepthShaderKey!);
    expect(depth.webgpu?.sharedUniformSizes).toEqual([group.definition.layout.byteLength]);
    expect(depth.vertex).toContain("AuraShared");
    expect(shader.uniformGroups[0]).toBe(group);
    expect(shader.renderState.blendMode).toEqual({
      kind: "custom", color: { equation: "reverse-subtract", src: "one", dst: "one" },
      alpha: { equation: "add", src: "zero", dst: "one" }
    });
  } finally { shader.dispose(); }
  expect(group.ownerCount).toBe(0);
});

it("keeps one displacement program for 120 writes and snapshots both velocity poses", () => {
  const phase = tsl.uniform(0, { name: "phase" });
  const make = (revision: string, scale: number) => new AuraCustomShaderMaterial(pbrHooks({
    revision, position: tsl.positionLocal.add(tsl.vec3(0, phase.mul(scale), 0))
  }).custom!);
  const shader = make("wind-1", 1);
  const geometry = new Geometry(new VertexBuffer(VertexFormat.P3, 3), null, "triangles");
  try {
    const history = new VelocityHistory();
    const matrix = new Float32Array([1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1]);
    const item = { geometry, material: shader };
    const key = shader.shaderKey;
    const depth = shader.customDepthShaderKey!;
    expect(PortableShaderMaterial.hasGraphClippingContract(shader, depth, "depth")).toBe(true);
    for (let frame = 1; frame <= 120; frame++) {
      expect(applyCustomUniformWrites(shader, new Map([["phase", frame]]))).toBe(1);
      history.prepare(matrix, [0,0], frame);
      const inputs = velocityMotionInputs(history.prepareItem(item))!;
      if (frame === 120) {
        const motion = deformObjectMotionGeometry(item, inputs)!;
        try { expect(Array.from(motion.vertexBuffer.floats.slice(0, 6))).toEqual([0,120,0,0,119,0]); }
        finally { motion.dispose(); }
      }
      history.commit(frame);
      expect(shader.shaderKey).toBe(key);
      expect(shader.customDepthShaderKey).toBe(depth);
    }
    const replacement = make("wind-2", 2);
    try {
      expect(replacement.shaderKey).not.toBe(key);
      expect(replacement.customDepthShaderKey).not.toBe(depth);
      expect(PortableShaderMaterial.hasGraphClippingContract(replacement, replacement.graphSkinningDepthShaderKeys?.eight, "depth")).toBe(true);
    } finally { replacement.dispose(); }
  } finally { shader.dispose(); geometry.dispose(); }
});

it("retains the shared clipping group across custom stage changes and rejects edited depth", () => {
  const group = clipping.material({ planes: [[1,0,0,0], [0,1,0,0]], clipShadows: false });
  const build = (revision: string) => clippedCustom({
    clipping: group, revision, color: { glsl: "vec4(1.)", wgsl: "vec4<f32>(1.)" },
    position: { glsl: "localPosition * u_scale", wgsl: "localPosition * aura.u_scale" },
    uniforms: { scale: { type: "f32", value: 1 } }
  });
  for (const spec of [build("1"), build("2")]) {
    expect(spec.clipping).toBe(group);
    group.update({ clipShadows: false });
    expect(createClippingBinding({ material: group, pass: "shadow" }).groups).toHaveLength(0);
    const shader = new AuraCustomShaderMaterial(spec.custom!);
    try {
      expect(shader.graphMaterial).toBe(false);
      expect(PortableShaderMaterial.hasGraphClippingContract(shader)).toBe(true);
      expect(PortableShaderMaterial.hasGraphClippingContract(shader, shader.customDepthShaderKey!, "depth")).toBe(true);
      const depth = new ShaderLibrary().compileSource(shader.customDepthShaderKey!);
      expect(depth.vertex).toContain("localPosition * u_scale");
      expect(depth.webgpu?.fragment).toContain("auraGraphIsClipped");
      group.update({ clipShadows: true, planes: [[1,0,0,1], [0,1,0,-1]] });
      expect(spec.clipping?.clipShadows).toBe(true);
      const planes = (pass: "shadow" | "forward" | "depth") => createClippingBinding({ material: group, pass }).planes;
      expect(planes("forward")).toEqual(planes("depth"));
      expect(planes("forward")).toEqual(planes("shadow"));
      shader.hotReload(shader.sources);
      expect(PortableShaderMaterial.hasGraphClippingContract(shader)).toBe(false);
    } finally { shader.dispose(); }
  }
  const custom = build("3").custom!;
  const copied = new AuraCustomShaderMaterial({ ...custom });
  try { expect(PortableShaderMaterial.hasGraphClippingContract(copied)).toBe(false); }
  finally { copied.dispose(); }
});

it.runIf(spawnSync("glslangValidator", ["--version"]).status === 0)("compiles registered raw, custom clipping and PBR hook stages", () => {
  const library = new ShaderLibrary();
  const clipped = clippedCustom({
    clipping: clipping.material({ planes: [[1,0,0,0]] }),
    color: { glsl: "vec4(worldPosition,1.)", wgsl: "vec4<f32>(worldPosition,1.)" }
  });
  const pbr = pbrHooks({ revision: "t", position: tsl.positionLocal.mul(tsl.uniform(1, { name: "wave" })) });
  for (const spec of [raw, clipped.custom!, pbr.custom!]) {
    const shader = new AuraCustomShaderMaterial(spec);
    try {
      for (const key of [shader.shaderKey, shader.customDepthShaderKey]) {
        if (!key) continue;
        const pair = library.compileSource(key);
        for (const stage of ["vert", "frag"]) {
          const result = spawnSync("glslangValidator", ["--stdin", "-S", stage], {
            input: stage === "vert" ? pair.vertex : pair.fragment, encoding: "utf8"
          });
          expect(result.status, key + stage + result.stdout + result.stderr).toBe(0);
        }
      }
    } finally { shader.dispose(); }
  }
});
