/**
 * GU47 E-D ED-4 / ED-5: `material.custom` in the shadow pass and on instanced nodes.
 *
 *  - `castShadow: true` publishes a depth program (the material's baked vertex stage + a depth-only fragment) and
 *    `DepthPass` draws the caster with it: the light's view-projection rides the matrix built-ins, the material's own
 *    uniforms and `u_time` are bound, so a time-driven sway moves the shadow (pixel proof: phase 2);
 *  - a vertex stage reading `instanceMatrix` / `instanceColor` draws every instance in one call (forward and depth).
 */
import { describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { createCustomShaderMaterial } from "../../../../packages/engine/src/agent-api/compiler/customMaterial";
import { DepthPass, ForwardPass, Geometry, MockRenderDevice, PBRMaterial, globalShaderSource, type RenderItem } from "../../../../packages/rendering/src";
import { Texture } from "../../../../packages/rendering/src/Texture";
import { TextureBinding } from "../../../../packages/rendering/src/TextureBinding";
import { UniformsGroup } from "../../../../packages/rendering/src/UniformsGroup";
import { customDepthShaderKeyOf } from "../../../../packages/rendering/src/DepthPass";

const IDENTITY = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
const LIGHT_VP = new Float32Array([0.1, 0, 0, 0, 0, 0.1, 0, 0, 0, 0, -0.05, 0, 0, 0, -0.5, 1]);
const SWAY_VERTEX = [
  "void main() {",
  "  vec3 p = position;",
  "  p.x += sin(uTime * 2.0 + p.y) * uSway * p.y;",
  "  gl_Position = projectionMatrix * viewMatrix * modelMatrix * vec4(p, 1.0);",
  "}"
].join("\n");
const FRAGMENT = "out vec4 outColor;\nvoid main() { outColor = vec4(0.8, 0.7, 0.5, 1.0); }";
const INSTANCED_VERTEX = "out vec4 vColor;\nvoid main() { vColor = instanceColor; gl_Position = projectionMatrix * viewMatrix * modelMatrix * instanceMatrix * vec4(position, 1.0); }";
const INSTANCED_FRAGMENT = "in vec4 vColor; out vec4 outColor;\nvoid main() { outColor = vColor; }";

function swayCard() {
  return createCustomShaderMaterial({ glsl: { vertex: SWAY_VERTEX, fragment: FRAGMENT }, uniforms: { uSway: { type: "f32", value: 0.35 } }, castShadow: true, side: "double" });
}

function translation(x: number, y: number, z: number): number[] {
  return [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1];
}

function runDepth(casters: readonly RenderItem[], timeSeconds: number) {
  const device = new MockRenderDevice();
  device.beginFrame(256, 256);
  new DepthPass({ casters, viewProjectionMatrix: LIGHT_VP, timeSeconds }).execute({ device, width: 256, height: 256 });
  device.endFrame();
  return device.drawCommands;
}

describe("GU47 ED-4 castShadow on material.custom", () => {
  it("publishes a depth program made of the author's baked vertex stage and a depth-only fragment", () => {
    const material = swayCard();
    const key = material.customDepthShaderKey!;
    expect(key).toBe(`${material.shaderKey}/depth`);
    const pair = globalShaderSource(key)!;
    expect(pair.vertex).toContain("sin(uTime * 2.0 + p.y) * uSway * p.y");
    expect(pair.vertex).toContain(`@aura3d-portable:${key}`);
    expect(pair.fragment).toContain(`@aura3d-portable:${key}`);
    expect(pair.fragment).toContain("a3dDepthColor = vec4(vec3(gl_FragCoord.z), 1.0);");
    expect(customDepthShaderKeyOf(material)).toBe(key);
    material.dispose();
    expect(globalShaderSource(key)).toBeUndefined();
  });

  it("a WGSL twin gives the depth program a WebGPU stage (twin vertex + encoded depth) and leaves its GLSL stages unchanged", () => {
    const twinVertex = "/* @aura3d-bindings */\noverride a3dZeroToOneProjection: bool = false;\n@vertex fn vs_main(@location(0) a_position: vec3<f32>) -> @builtin(position) vec4<f32> {\n  var p = a_position;\n  p.x = p.x + sin(aura.u_uSway * p.y) * p.y;\n  let clip = aura.u_modelViewProjection * vec4<f32>(p, 1.0);\n  return vec4<f32>(clip.xy, select(clip.z * 0.5 + clip.w * 0.5, clip.z, a3dZeroToOneProjection), clip.w);\n}";
    const twinFragment = "/* @aura3d-bindings */\n@fragment fn fs_main() -> @location(0) vec4<f32> { return vec4<f32>(0.8, 0.7, 0.5, 1.0); }";
    const spec = { glsl: { vertex: SWAY_VERTEX, fragment: FRAGMENT }, uniforms: { uSway: { type: "f32" as const, value: 0.35 } }, castShadow: true, side: "double" as const };
    const glslOnly = createCustomShaderMaterial(spec);
    const twin = createCustomShaderMaterial({ ...spec, wgsl: { vertex: twinVertex, fragment: twinFragment } });
    const before = globalShaderSource(glslOnly.customDepthShaderKey!)!;
    const pair = globalShaderSource(twin.customDepthShaderKey!)!;
    expect(before.webgpu).toBeUndefined();
    const strip = (source: string): string => source.replace(/@aura3d-portable:\S+/g, "");
    expect(strip(pair.vertex)).toBe(strip(before.vertex));
    expect(strip(pair.fragment)).toBe(strip(before.fragment));
    expect(pair.webgpu!.vertex).toContain("sin(aura.u_uSway * p.y)");
    expect(pair.webgpu!.vertex).toContain(`@aura3d-portable:${twin.customDepthShaderKey}`);
    expect(pair.webgpu!.fragment).toContain("return vec4f(a3dFragCoord.z, a3dFragCoord.z, a3dFragCoord.z, 1.0);");
    expect(pair.portableBindings!.map((binding) => binding.name)).toEqual(expect.arrayContaining(["u_modelViewProjection", "u_uSway"]));
    glslOnly.dispose();
    twin.dispose();
  });

  it("without castShadow there is no depth program and the caster keeps the position-only depth shader", () => {
    const plain = createCustomShaderMaterial({ glsl: { vertex: SWAY_VERTEX, fragment: FRAGMENT }, uniforms: { uSway: { type: "f32", value: 0.35 } } });
    expect(plain.customDepthShaderKey).toBeUndefined();
    const commands = runDepth([{ geometry: Geometry.litCube(1), material: plain, modelMatrix: IDENTITY, label: "plain" }], 1);
    expect(commands).toHaveLength(1);
    expect(commands[0]!.label).toBe("plain");
    expect(commands[0]!.uniforms!.has("u_time")).toBe(false);
    plain.dispose();
    const pbr = new PBRMaterial({ name: "pbr" });
    expect(customDepthShaderKeyOf(pbr)).toBeUndefined();
  });

  it("DepthPass runs the author vertex stage with the light matrices, the material uniforms and the frame clock", () => {
    const material = swayCard();
    const caster: RenderItem = { geometry: Geometry.litCube(1), material, modelMatrix: new Float32Array(translation(1, 0, -2)), label: "card", castShadow: true };
    const [first] = runDepth([caster], 1.25);
    const [second] = runDepth([caster], 2.5);
    expect(first!.label).toBe("card:custom-depth");
    expect(first!.shader?.reflection.uniforms.has("u_uSway")).toBe(true);
    const uniforms = first!.uniforms!;
    expect(uniforms.get("u_uSway")).toBe(0.35);
    expect(uniforms.get("u_time")).toBe(1.25);
    expect(second!.uniforms!.get("u_time")).toBe(2.5);
    expect(Array.from(uniforms.get("u_projectionMatrix") as ArrayLike<number>)).toEqual(Array.from(LIGHT_VP));
    expect(Array.from(uniforms.get("u_viewMatrix") as ArrayLike<number>)).toEqual(Array.from(IDENTITY));
    expect(Array.from(uniforms.get("u_modelMatrix") as ArrayLike<number>)).toEqual(translation(1, 0, -2));
    expect(first!.renderState?.cullMode).toBe("none");
    // a runtime setUniform write reaches the shadow too
    material.setParameter("u_uSway", 0.9);
    expect(runDepth([caster], 1.25)[0]!.uniforms!.get("u_uSway")).toBe(0.9);
    material.dispose();
  });
});

describe("GU47 ED-5 instanced material.custom", () => {
  const transforms = new Float32Array([...translation(-1, 0, 0), ...translation(0, 0, 0), ...translation(1, 0, 0)]);
  const colors = new Float32Array([1, 0, 0, 1, 0, 1, 0, 1, 0, 0, 1, 1]);

  it("the adapter declares instanceMatrix / instanceColor inputs only for stages that read them", () => {
    const instanced = createCustomShaderMaterial({ glsl: { vertex: INSTANCED_VERTEX, fragment: INSTANCED_FRAGMENT } });
    const vertex = instanced.sources.glsl!.vertex;
    expect(vertex).toContain("in vec4 a_instanceMatrix0;");
    expect(vertex).toContain("#define instanceMatrix (u_a3dInstancing > 0.5");
    expect(vertex).toContain("#define instanceColor (u_a3dInstancing > 0.5 && u_a3dInstanceColors > 0.5 ? a_instanceColor : vec4(1.0))");
    instanced.dispose();
    const plain = createCustomShaderMaterial({ glsl: { vertex: SWAY_VERTEX, fragment: FRAGMENT }, uniforms: { uSway: { type: "f32", value: 0 } } });
    expect(plain.sources.glsl!.vertex).not.toContain("a_instanceMatrix0");
    plain.dispose();
  });

  it("ForwardPass draws every instance in one call with per-instance matrix and colour attributes", () => {
    const material = createCustomShaderMaterial({ glsl: { vertex: INSTANCED_VERTEX, fragment: INSTANCED_FRAGMENT } });
    const device = new MockRenderDevice();
    device.beginFrame(8, 8);
    new ForwardPass({ items: [{ geometry: Geometry.litCube(1), material, modelMatrix: IDENTITY, instanceTransforms: transforms, instanceColors: colors, label: "crowd" }] })
      .execute({ device, width: 8, height: 8 });
    device.endFrame();
    const draws = device.drawCommands.filter((command) => command.label?.startsWith("crowd"));
    expect(draws).toHaveLength(1);
    expect(draws[0]!.instanceCount).toBe(3);
    expect(draws[0]!.instanceAttributes!.map((attribute) => attribute.shaderName)).toEqual(["a_instanceMatrix0", "a_instanceMatrix1", "a_instanceMatrix2", "a_instanceMatrix3", "a_instanceColor"]);
    expect(draws[0]!.uniforms!.get("u_a3dInstancing")).toBe(1);
    expect(draws[0]!.uniforms!.get("u_a3dInstanceColors")).toBe(1);
    material.dispose();
  });

  it("a non-instanced draw of the same material reads identity / white", () => {
    const material = createCustomShaderMaterial({ glsl: { vertex: INSTANCED_VERTEX, fragment: INSTANCED_FRAGMENT } });
    const device = new MockRenderDevice();
    device.beginFrame(8, 8);
    new ForwardPass({ items: [{ geometry: Geometry.litCube(1), material, modelMatrix: IDENTITY, label: "single" }] }).execute({ device, width: 8, height: 8 });
    device.endFrame();
    const draw = device.drawCommands.find((command) => command.label === "single")!;
    expect(draw.uniforms!.get("u_a3dInstancing")).toBe(0);
    expect(draw.uniforms!.get("u_a3dInstanceColors")).toBe(0);
    material.dispose();
  });

  it("a castShadow instanced caster is one instanced depth draw; one without instanceMatrix draws each instance", () => {
    const instanced = createCustomShaderMaterial({ glsl: { vertex: INSTANCED_VERTEX, fragment: INSTANCED_FRAGMENT }, castShadow: true });
    const one = runDepth([{ geometry: Geometry.litCube(1), material: instanced, modelMatrix: IDENTITY, instanceTransforms: transforms, label: "trees" }], 0);
    expect(one).toHaveLength(1);
    expect(one[0]!.instanceCount).toBe(3);
    expect(one[0]!.uniforms!.get("u_a3dInstancing")).toBe(1);
    instanced.dispose();
    const perInstance = swayCard();
    const many = runDepth([{ geometry: Geometry.litCube(1), material: perInstance, modelMatrix: IDENTITY, instanceTransforms: transforms, label: "cards" }], 0);
    expect(many).toHaveLength(3);
    expect(Array.from(many[2]!.uniforms!.get("u_modelMatrix") as ArrayLike<number>)).toEqual(translation(1, 0, 0));
    perInstance.dispose();
  });
});

describe("portable shadow stages", () => {
  const wgsl = { fragment: "@fragment fn fs_main() -> @location(0) vec4f { return vec4f(1.0); }" };
  const glsl = { fragment: FRAGMENT };
  const shadowDepth = {
    glsl: "out vec4 depth; void main() { if (u_time < 0.0) discard; depth = vec4(vec3(gl_FragCoord.z), 1.0); }",
    wgsl: "@fragment fn fs_main(@builtin(position) p: vec4f) -> @location(0) vec4f { if (aura.u_time < 0.0) { discard; } return vec4f(p.zzz, 1.0); }"
  };
  const shadowDistance = {
    glsl: shadowDepth.glsl.replace("u_time", "u_shadowPoint.w"),
    wgsl: shadowDepth.wgsl.replace("aura.u_time", "aura.u_shadowPoint.w")
  };
  it("validates both shadow fragments before registering a material", () => {
    expect(() => createCustomShaderMaterial({ glsl, wgsl, castShadow: true, shadowDepth,
      shadowDistance: { ...shadowDistance, wgsl: "" } })).toThrow(/shadowDistance/);
    expect(() => createCustomShaderMaterial({ glsl, lightVisibility: true })).toThrow(/paired GLSL/);
  });

  it("publishes shared uniform declarations for both shadow pairs with one marker per stage", () => {
    const group = new UniformsGroup("shadowData", [{ name: "offset", type: "vec4", value: [0, 0, 0, 1] }]);
    const material = createCustomShaderMaterial({ glsl, wgsl, castShadow: true, shadowDepth, shadowDistance, uniformGroups: [group] });
    try {
      const declarations = group.declarations(0);
      for (const key of [material.customDepthShaderKey!, material.customDistanceShaderKey!]) {
        const program = globalShaderSource(key)!;
        for (const pair of [program, program.webgpu!]) {
          for (const stage of [pair.vertex, pair.fragment]) {
            expect(stage).toContain(pair === program ? declarations.glsl : declarations.wgsl);
            expect(stage.match(/@aura3d-portable:/g)).toHaveLength(1);
            expect(stage).toContain(program.marker);
          }
        }
      }
    } finally { material.dispose(); group.dispose(); }
  });

  it("submits point and directional fragments with the common vertex and retires both programs", () => {
    const material = createCustomShaderMaterial({ glsl, wgsl, castShadow: true, shadowDepth, shadowDistance });
    const depth = material.customDepthShaderKey!, point = material.customDistanceShaderKey!;
    const geometry = Geometry.triangle(), device = new MockRenderDevice();
    try {
      const pointProgram = globalShaderSource(point)!;
      expect(pointProgram.portableBindings?.map(binding => binding.name)).toContain("u_shadowPoint");
      expect(pointProgram.vertex.replace(point, depth)).toEqual(globalShaderSource(depth)!.vertex);
      device.beginFrame(32, 32);
      for (const shadowPoint of [undefined, [1, 2, 3, 8] as const]) {
        new DepthPass({ casters: [{ geometry, material }], timeSeconds: 4, shadowPoint })
          .execute({ device, width: 32, height: 32 });
      }
      expect(device.drawCommands[0]!.uniforms!.get("u_time")).toBe(4);
      expect(device.drawCommands[0]!.uniforms!.has("u_shadowPoint")).toBe(false);
      expect(device.drawCommands[1]!.uniforms!.get("u_shadowPoint")).toEqual([1, 2, 3, 8]);
      device.endFrame();
    } finally { material.dispose(); geometry.dispose(); device.dispose(); }
    expect(globalShaderSource(point)).toBeUndefined();
    expect(globalShaderSource(depth)).toBeUndefined();
  });

  it("draws a visibility-only receiver under a scene cube without requiring graph IBL", () => {
    const material = createCustomShaderMaterial({ lightVisibility: true,
      glsl: { fragment: "out vec4 color; void main() { color = vec4(a3dLightVisibility(0, vec3(0.0), vec3(0.0,1.0,0.0), gl_FragCoord.xyz)); }" },
      wgsl: { fragment: "@fragment fn fs_main(@builtin(position) p: vec4f) -> @location(0) vec4f { return vec4f(a3dLightVisibility(0, vec3f(0.0), vec3f(0.0,1.0,0.0), p.xyz)); }" }
    });
    const texture = new Texture({ width: 1, height: 1, dimension: "cube", label: "road-environment",
      cubeFaces: (["px", "nx", "py", "ny", "pz", "nz"] as const).map(face => ({
        face, mipLevels: [{ width: 1, height: 1, data: new Uint8Array([64, 128, 192, 255]) }]
      })) });
    const geometry = Geometry.litCube(1);
    const device = new MockRenderDevice();
    try {
      const environmentCube = new TextureBinding({ name: "u_environmentCube", texture, expectedDimension: "cube" });
      device.beginFrame(8, 8);
      new ForwardPass({ items: [{ geometry, environmentCube, material, modelMatrix: IDENTITY, label: "road" }] })
        .execute({ device, width: 8, height: 8 });
      device.endFrame();
      expect(device.drawCommands).toHaveLength(1);
      expect(device.drawCommands[0]!.uniforms!.has("u_graphGlobalEnvCube")).toBe(false);
    } finally { geometry.dispose(); texture.dispose(); material.dispose(); device.dispose(); }
  });

  it("uses graph light visibility with the active cascade, point, local and contact packets", () => {
    const material = createCustomShaderMaterial({ lightVisibility: true,
      glsl: { fragment: "out vec4 color; void main() { color = vec4(a3dLightVisibility(0, vec3(0.0), vec3(0.0,1.0,0.0), gl_FragCoord.xyz)); }" },
      wgsl: { fragment: "@fragment fn fs_main(@builtin(position) p: vec4f) -> @location(0) vec4f { return vec4f(a3dLightVisibility(0, vec3f(0.0), vec3f(0.0,1.0,0.0), p.xyz)); }" }
    });
    try {
      for (const sun of [1, 16 | 32]) {
        const variant = material.graphShadowVariant(material.shaderKey, sun | 2 | 8 | 128)!;
        const pair = globalShaderSource(variant)!;
        // The contact packet is per light since the post-chain lane's per-light contact-shadow atlas (96d9268fea):
        // GLSL multiplies a3dContactShadowLightFactor(index) and WGSL auraGraphContactShadowLight(lightIndex, ...)
        // into every sampled light's visibility, replacing the single-sun auraGraphContactShadow(screen) helper.
        const contact = [
          ["a3dContactShadowLightFactor", "visibility *= a3dContactShadowLightFactor(index);", "u_contactShadowLightSlots"],
          ["auraGraphContactShadowLight", "visibility *= auraGraphContactShadowLight(lightIndex, contactScreen);", "u_contactShadowLightSlots"]
        ] as const;
        [pair.fragment, pair.webgpu!.fragment].forEach((stage, stageIndex) => {
          for (const symbol of ["auraGraphSampleLight", "auraGraphAtlasShadow", "auraGraphPointShadow", ...contact[stageIndex]!,
            sun === 1 ? "u_shadowPcss" : "u_graphCascadePcss"]) expect(stage).toContain(symbol);
          expect(stage).not.toContain("u_spotShadowMapTexture");
        });
        const validation = spawnSync("glslangValidator", ["--stdin", "-S", "frag"], { input: pair.fragment, encoding: "utf8" });
        if (!validation.error) expect(validation.status, validation.stdout).toBe(0);
        expect(pair.webgpu!.fragment).not.toContain("material.");
        const names = pair.portableBindings!.map(binding => binding.name);
          expect(new Set(names).size).toBe(names.length);
          expect(names).toContain(sun === 1 ? "u_shadowPcss" : "u_graphCascadePcss");
          expect(names).toEqual(expect.arrayContaining(["u_contactShadowLightSlots", "u_contactShadowMaskLayout"]));
      }
    } finally { material.dispose(); }
  });
});
