import { describe, expect, it } from "vitest";
import { material, texture, tsl } from "../../../packages/engine/src/agent-api/index.js";
import { createCustomShaderMaterial, hasPositionQueryCertificate } from "../../../packages/engine/src/agent-api/compiler/customMaterial.js";
import { MockRenderDevice, globalShaderSource } from "../../../packages/rendering/src";

// three.js r187 parity, step 12: the TSL node tree lowers to WGSL as well as GLSL, so one `material.node(...)` source
// draws on WebGL2 and on WebGPU. These tests cover the emitted WGSL's structure and the places where it must differ
// from the GLSL to give the same result. That the WGSL compiles in a browser and draws the same pixels as the GLSL is
// checked by tests/browser/parity-tsl-webgpu.spec.ts (software WebGL2 and software WebGPU).

type Options = Parameters<typeof tsl.compile>[0];
const wgslOf = (options: Options): { vertex: string; fragment: string } => {
  const result = tsl.compile(options) as unknown as { wgsl?: { vertex: string; fragment: string } };
  expect(result.wgsl, "tsl.compile returns the WGSL twin").toBeDefined();
  return result.wgsl!;
};

/** Structural checks on generated WGSL: balance, temporaries declared before use, and no GLSL spellings left over. */
function wgslProblems(source: string): string[] {
  const problems: string[] = [];
  for (const [open, close] of [["{", "}"], ["(", ")"]] as const) {
    if (source.split(open).length !== source.split(close).length) problems.push(`unbalanced ${open}${close}`);
  }
  const declared = new Set<string>();
  for (const line of source.split("\n")) {
    for (const match of line.matchAll(/\b(t\d+|tslv\d+|tslLoopI\d+)\b/g)) {
      const name = match[1]!;
      if (new RegExp(`\\b(?:let|var)\\s+${name}\\s*:`).test(line)) declared.add(name);
      else if (!declared.has(name)) problems.push(`${name} used before declaration: ${line.trim()}`);
    }
  }
  for (const [pattern, what] of [
    [/\bvec[234]\(/, "GLSL vector constructor"],
    [/\b(?:float|int)\(/, "GLSL scalar cast"],
    [/\?[^:\n]*:/, "ternary operator"],
    [/\btexture\(/, "GLSL texture()"],
    [/\b(?:gl_Position|gl_FragCoord|outColor|uTime|modelMatrix|normalMatrix)\b/, "GLSL built-in name"],
    [/\bfloat\b|\bmat4\b/, "GLSL type name"]
  ] as const) {
    if (pattern.test(source)) problems.push(`${what} in WGSL`);
  }
  return problems;
}

describe("tsl to WGSL lowering", () => {
  it("tsl.compile returns paired stages and attaches them to the material.custom spec", () => {
    const result = tsl.compile({ colorNode: tsl.vec3(tsl.uv(), 0.25) });
    const wgsl = wgslOf({ colorNode: tsl.vec3(tsl.uv(), 0.25) });
    expect(result.spec.wgsl?.fragment).toBe(wgsl.fragment);
    expect(result.spec.wgsl?.vertex).toBe(wgsl.vertex);
    expect(wgsl.fragment).toContain("/* @aura3d-bindings */");
    expect(wgsl.fragment).toMatch(/@fragment fn fs_main\(input: TslVaryings\) -> @location\(0\) vec4<f32>/);
    expect(wgsl.vertex).toMatch(/@vertex fn vs_main\(@location\(0\) position: vec3<f32>, @location\(2\) uv: vec2<f32>\) -> TslVaryings/);
    expect(wgslProblems(wgsl.fragment)).toEqual([]);
    expect(wgslProblems(wgsl.vertex)).toEqual([]);
    // GLSL is still emitted next to it.
    expect(result.spec.glsl.fragment).toContain("outColor");
  });

  it("material.node no longer needs a hand-written WGSL twin, with or without backend: \"wgsl\"", () => {
    for (const backend of [undefined, "glsl", "wgsl"] as const) {
      const spec = material.node({ colorNode: tsl.Fn(() => {
        const acc = tsl.vec3(0, 0, 0).toVar();
        tsl.Loop(3, ({ i }) => { acc.addAssign(tsl.vec3(tsl.float(i).mul(0.1), 0, 0)); });
        return acc;
      })(), ...(backend ? { backend } : {}) });
      expect(spec.kind).toBe("custom");
      expect(spec.custom?.wgsl?.fragment, `backend ${String(backend)}`).toMatch(/for \(var tslLoopI\d+: i32 = 0; tslLoopI\d+ < 3; tslLoopI\d+\+\+\)/);
      expect(wgslProblems(spec.custom!.wgsl!.fragment!)).toEqual([]);
    }
  });

  it("backend: \"wgsl\" lowers every accessor and function, through the graph adapter or the direct emitter", () => {
    const u = tsl.uv().x;
    const trees: Record<string, Options["colorNode"]> = {
      vertexColor: tsl.vertexColor().rgb,
      screenUV: tsl.vec3(tsl.screenUV, 0),
      screenSize: tsl.vec3(tsl.screenSize.div(1024), 0),
      frontFacing: tsl.select(tsl.frontFacing, tsl.vec3(1, 0, 0), tsl.vec3(0, 1, 0)),
      secondUv: tsl.vec3(tsl.uv(1), 0),
      matrices: tsl.modelWorldMatrix.mul(tsl.vec4(1, 0, 0, 1)).xyz,
      varying: tsl.vec3(tsl.varying(u), 0, 0),
      math: tsl.vec3(tsl.asin(u), tsl.noise(tsl.uv()), tsl.hash(u)),
      tangents: tsl.normalMap(tsl.vec3(0.5, 0.5, 1)),
      subset: tsl.vec3(tsl.uv(), 0)
    };
    for (const [name, colorNode] of Object.entries(trees)) {
      const spec = material.node({ backend: "wgsl", colorNode });
      expect(spec.kind, name).toBe("custom");
      expect(spec.custom?.wgsl?.fragment, name).toContain("@fragment");
      expect(spec.custom?.glsl.fragment, name).toContain("void main()");
      const instance = createCustomShaderMaterial(spec.custom!);
      expect(instance.compile(new MockRenderDevice()).ok, name).toBe(true);
      instance.dispose();
    }
  });

  it("a graph with no vertex work uses a default vertex stage that remaps clip depth, and stays position-certified", () => {
    const spec = material.node({ colorNode: tsl.color("#ff0000") });
    expect(spec.custom?.glsl.vertex).toBeUndefined();
    const vertex = spec.custom!.wgsl!.vertex!;
    // GL clip z in [-w, w] becomes WebGPU's [0, w]; a zero-to-one reversed frame passes z through.
    expect(vertex).toContain("override a3dZeroToOneProjection: bool = false;");
    expect(vertex).toContain("select(clip.z * 0.5 + clip.w * 0.5, clip.z, a3dZeroToOneProjection)");
    const instance = createCustomShaderMaterial(spec.custom!);
    expect(instance.sources.wgsl?.vertex).toContain("@vertex");
    expect(instance.sources.wgsl?.fragment).toContain("@fragment");
    expect(instance.compile(new MockRenderDevice()).ok).toBe(true);
    // Ray queries only accept a custom program whose vertex stage is proven to leave positions alone.
    expect(hasPositionQueryCertificate(instance)).toBe(true);
    instance.dispose();
  });

  it("a graph with vertex work writes its own vertex stage with the same depth remap and only the attributes it reads", () => {
    const displaced = wgslOf({ positionNode: tsl.positionLocal.mul(2) });
    expect(displaced.vertex).toMatch(/@vertex fn vs_main\(@location\(0\) position: vec3<f32>\) -> TslVaryings/);
    expect(displaced.vertex).toContain("select(tslClip.z * 0.5 + tslClip.w * 0.5, tslClip.z, a3dZeroToOneProjection)");
    const normal = wgslOf({ colorNode: tsl.normalWorld });
    expect(normal.vertex).toContain("@location(1) normal: vec3<f32>");
    expect(normal.vertex).not.toContain("@location(2)");
    expect(normal.vertex).toContain("normalize((aura.u_normalMatrix * vec4<f32>(normal, 0.0)).xyz)");
  });

  it("varyings carry the same locations in the vertex output and the fragment input", () => {
    const { vertex, fragment } = wgslOf({
      colorNode: tsl.positionLocal.add(tsl.positionWorld).add(tsl.normalLocal).add(tsl.normalWorld).add(tsl.vec3(tsl.uv(), 0))
    });
    const struct = (source: string): string => /struct TslVaryings \{[^}]*\};/.exec(source)![0];
    expect(struct(vertex)).toBe(struct(fragment));
    expect(struct(vertex).match(/@location\(\d+\)/g)).toEqual(["@location(0)", "@location(1)", "@location(2)", "@location(3)", "@location(4)"]);
    for (const name of ["vTslPositionLocal", "vTslPositionWorld", "vTslNormalLocal", "vTslNormalWorld", "vTslUv"]) {
      expect(vertex).toContain(`output.${name} = `);
      expect(fragment).toContain(`input.${name}`);
    }
    expect(wgslProblems(vertex)).toEqual([]);
    expect(wgslProblems(fragment)).toEqual([]);
  });

  it("reads uniforms and textures through the generated bind group, under the names the GLSL twin uses", () => {
    const handle = texture.data({ width: 1, height: 1, data: new Uint8Array([255, 128, 0, 255]) });
    const gain = tsl.uniform(0.5, { name: "uGain" });
    const flag = tsl.uniform(true, { name: "uFlag" });
    const steps = tsl.uniform(3, { name: "uSteps", type: "int" });
    const options: Options = {
      colorNode: tsl.select(flag, tsl.texture(handle, tsl.uv(), { name: "uMap" }).rgb.mul(gain), tsl.vec3(tsl.float(steps), tsl.uniform(1), tsl.time))
    };
    const result = tsl.compile(options);
    const { fragment } = wgslOf(options);
    expect(result.uniforms.map((uniform) => uniform.name)).toEqual(["uFlag", "uMap", "uGain", "uSteps", "tslUniform0"]);
    expect(fragment).toContain("aura.u_uGain");
    // bool is not host-shareable in WGSL: the uniform block stores a u32.
    expect(fragment).toContain("(aura.u_uFlag != 0u)");
    expect(fragment).toContain("f32(aura.u_uSteps)");
    expect(fragment).toContain("aura.u_tslUniform0");
    expect(fragment).toContain("aura.u_time");
    expect(fragment).toContain("textureSample(u_uMapTexture, u_uMapSampler, input.vTslUv)");
    expect(wgslProblems(fragment)).toEqual([]);
  });

  it("writes the WGSL form where WGSL and GLSL differ", () => {
    const f = tsl.uniform(0.5, { name: "uF" });
    const v = tsl.uniform([1, 2, 3], { name: "uV" });
    const n = tsl.uniform(2, { name: "uN", type: "int" });
    const text = (node: Parameters<typeof tsl.vec3>[0]): string => wgslOf({ colorNode: tsl.vec3(0, 0, 0).add(node) }).fragment;
    // GLSL mod is floored; WGSL % truncates.
    expect(text(tsl.mod(f, 0.3))).toContain("(aura.u_uF - 0.3 * floor(aura.u_uF / 0.3))");
    // The GLSL prelude makes pow total for negative bases; the WGSL does the same.
    expect(text(tsl.pow(v, 2))).toContain("pow(max(abs(aura.u_uV), vec3<f32>(1e-30)), vec3<f32>(2.0))");
    // select(condition, whenTrue, whenFalse) is WGSL select(whenFalse, whenTrue, condition).
    expect(text(tsl.select(tsl.lessThan(f, 1), v, tsl.vec3(0, 0, 0)))).toMatch(/select\(vec3<f32>\(0\.0, 0\.0, 0\.0\), aura\.u_uV, t\d+\)/);
    expect(text(tsl.atan2(f, 2))).toContain("atan2(aura.u_uF, 2.0)");
    expect(text(tsl.saturate(v))).toContain("saturate(aura.u_uV)");
    // A scalar is widened to the vector it is combined with, and an int to float.
    expect(text(tsl.max(v, f))).toContain("max(aura.u_uV, vec3<f32>(aura.u_uF))");
    expect(text(tsl.mul(n, f))).toContain("(f32(aura.u_uN) * aura.u_uF)");
    // WGSL dot takes vectors only.
    expect(text(tsl.dot(f, f))).toContain("(aura.u_uF * aura.u_uF)");
    expect(text(tsl.dot(v, v))).toContain("dot(aura.u_uV, aura.u_uV)");
    // Integer-valued float literals always carry a fraction; negative ones are parenthesised.
    expect(text(tsl.mul(v, -2))).toContain("(aura.u_uV * (-2.0))");
    expect(text(tsl.mul(v, 1e21))).toContain("1e+21");
  });

  it("lowers Fn, If, Loop, variables and compound assignment with uniform texture gradients", () => {
    const handle = texture.data({ width: 1, height: 1, data: new Uint8Array([255, 128, 0, 255]) });
    const { fragment } = wgslOf({
      colorNode: tsl.Fn(() => {
        const acc = tsl.vec3(0, 0, 0).toVar();
        const count = tsl.float(0).toVar();
        tsl.Loop({ start: 1, end: 4 }, ({ i }) => {
          tsl.If(tsl.lessThan(tsl.float(i), tsl.uv().x.mul(4)), () => {
            acc.addAssign(tsl.texture(handle, tsl.uv(), { name: "uMap" }).rgb);
            count.addAssign(1);
          }).ElseIf(tsl.greaterThan(tsl.uv().y, 0.5), () => { acc.mulAssign(0.5); })
            .Else(() => { acc.assign(tsl.vec3(1, 0, 0)); });
        });
        return acc.div(count.max(1));
      })()
    });
    expect(fragment).toMatch(/var tslv0: vec3<f32> = vec3<f32>\(0\.0, 0\.0, 0\.0\);/);
    expect(fragment).toMatch(/var tslv1: f32 = 0\.0;/);
    expect(fragment).toMatch(/for \(var tslLoopI\d+: i32 = 1; tslLoopI\d+ < 4; tslLoopI\d+\+\+\) \{/);
    expect(fragment).toMatch(/if \(t\d+\) \{/);
    expect(fragment).toMatch(/\} else if \(t\d+\) \{/);
    expect(fragment).toContain("} else {");
    expect(fragment).toContain("tslv0 *= 0.5;");
    expect(fragment).toContain("tslv1 += 1.0;");
    expect(fragment).toMatch(/let (t\d+): vec2<f32> = dpdx\(input\.vTslUv\);[\s\S]*let (t\d+): vec2<f32> = dpdy\(input\.vTslUv\);[\s\S]*for \([\s\S]*textureSampleGrad\(u_uMapTexture, u_uMapSampler, input\.vTslUv, \1, \2\)/);
    expect(fragment).not.toContain("textureSampleLevel");
    expect(fragment).not.toMatch(/\btextureSample\(/);
    expect(wgslProblems(fragment)).toEqual([]);
  });

  it("keeps loop-dependent coordinates inside their declaring scope", () => {
    const handle = texture.data({ width: 1, height: 1, data: new Uint8Array([255, 128, 0, 255]) });
    const { fragment } = wgslOf({ colorNode: tsl.Fn(() => {
      const color = tsl.vec3(0, 0, 0).toVar();
      tsl.Loop({ end: 3 }, ({ i }) => {
        color.assign(tsl.texture(handle, tsl.uv().add(tsl.float(i)), { name: "loopMap" }).rgb);
      });
      return color;
    })() });
    expect(fragment).toMatch(/for \([\s\S]*textureSampleLevel\(u_loopMapTexture, u_loopMapSampler, t\d+, 0\.0\)/);
    expect(fragment).not.toContain("textureSampleGrad");
    expect(wgslProblems(fragment)).toEqual([]);
  });

  it("a node-indexed uniform array lowers to a select ladder over the element uniforms", () => {
    const palette = tsl.uniformArray([[1, 0, 0], [0, 1, 0], [0, 0, 1]], "vec3", { name: "uPalette" });
    const { fragment } = wgslOf({ colorNode: palette.element(tsl.int(tsl.uv().x.mul(3))) });
    expect(fragment).toMatch(/select\(select\(aura\.u_uPalette_2, aura\.u_uPalette_1, t\d+ == 1\), aura\.u_uPalette_0, t\d+ == 0\)/);
    expect(wgslProblems(fragment)).toEqual([]);
  });

  it("emissive, opacity and the alpha test reach the WGSL fragment", () => {
    const { fragment } = wgslOf({
      colorNode: tsl.vec4(1, 0, 0, tsl.uv().x), emissiveNode: tsl.vec3(0, 0.5, 0), opacityNode: tsl.float(0.5), alphaTest: 0.25, transparent: true
    });
    expect(fragment).toContain("var tslAlpha: f32 = tslColor.a;");
    expect(fragment).toContain("tslRgb += vec3<f32>(0.0, 0.5, 0.0);");
    expect(fragment).toContain("tslAlpha *= 0.5;");
    expect(fragment).toContain("if (tslAlpha < 0.25) { discard; }");
    expect(fragment).toContain("return vec4<f32>(tslRgb, tslAlpha);");
  });

  it("fog: true mixes the scene fog into the WGSL colour, whichever vertex stage the graph needs", () => {
    const red = tsl.vec3(1, 0, 0);
    // No fog requested: no fog code and no world-position varying.
    const plain = material.node({ colorNode: red }).custom!;
    expect(plain.wgsl!.fragment).not.toContain("tslSceneFog");
    expect(plain.wgsl!.vertex).not.toContain("world");
    // Fog on a graph with no vertex work: a default stage that passes the world position at location 0.
    const fogged = material.node({ colorNode: red, fog: true }).custom!;
    expect(fogged.glsl.vertex).toBeUndefined();
    expect(fogged.wgsl!.fragment).toContain("fn tslSceneFog(color: vec3<f32>, world: vec3<f32>, screen: vec2<f32>) -> vec3<f32>");
    expect(fogged.wgsl!.fragment).toContain("tslRgb = tslSceneFog(tslRgb, input.vTslPositionWorld, vec2<f32>(input.position.x, aura.u_resolution.y - input.position.y));");
    expect(fogged.wgsl!.fragment).toContain("@location(0) vTslPositionWorld: vec3<f32>,");
    expect(fogged.wgsl!.vertex).toContain("@location(0) world: vec3f,");
    expect(fogged.wgsl!.vertex).toContain("output.world = (aura.u_modelMatrix * vec4f(position, 1.0)).xyz;");
    expect(fogged.wgsl!.vertex).toContain("select(clip.z * 0.5 + clip.w * 0.5, clip.z, a3dZeroToOneProjection)");
    // The three fog modes, the height falloff and the opacity cap of the GLSL chunk are all present.
    for (const term of ["u_environmentFogEnabled", "u_environmentFogMode", "u_environmentFogNear", "u_environmentFogFar", "u_environmentFogDensity",
      "u_environmentFogHeightFalloff", "u_environmentFogHeightReference", "u_environmentFogMaxOpacity", "u_environmentFogColor", "u_volumetricIntensity"]) {
      expect(fogged.wgsl!.fragment, term).toContain(`aura.${term}`);
    }
    const instance = createCustomShaderMaterial(fogged);
    expect(instance.customDiagnostics.some((line) => line.includes("CUSTOM_FOG_UNAPPLIED"))).toBe(false);
    expect(instance.compile(new MockRenderDevice()).ok).toBe(true);
    // The fog stage moves positions exactly as the default one, so ray queries still accept the material.
    expect(hasPositionQueryCertificate(instance)).toBe(true);
    instance.dispose();
    // A graph that writes its own vertex stage carries the world position among its varyings.
    const displaced = material.node({ colorNode: tsl.vec3(tsl.uv(), 0), positionNode: tsl.positionLocal.mul(2), fog: true }).custom!;
    expect(displaced.wgsl!.vertex).toContain("output.vTslPositionWorld = (aura.u_modelMatrix * vec4<f32>(tslPosition, 1.0)).xyz;");
    expect(displaced.wgsl!.fragment).toContain("tslSceneFog(tslRgb, input.vTslPositionWorld,");
    expect(wgslProblems(displaced.wgsl!.fragment!)).toEqual([]);
    const own = createCustomShaderMaterial(displaced);
    expect(own.compile(new MockRenderDevice()).ok).toBe(true);
    own.dispose();
  });

  it("castShadow gives a displaced node material a shadow depth program with its own vertex stage in both languages", () => {
    const displaced = { colorNode: tsl.vec3(1, 0.4, 0.1), positionNode: tsl.positionLocal.mul(1.6) };
    // Default: no depth program of its own, so the shadow pass draws the undisplaced geometry, as before.
    const plain = createCustomShaderMaterial(material.node(displaced).custom!);
    expect(material.node(displaced).custom?.castShadow).toBeUndefined();
    expect(plain.customDepthShaderKey).toBeUndefined();
    plain.dispose();
    const spec = material.node({ ...displaced, castShadow: true });
    expect(spec.custom?.castShadow).toBe(true);
    const casting = createCustomShaderMaterial(spec.custom!);
    expect(casting.customDepthShaderKey).toBe(`${casting.shaderKey}/depth`);
    // The shadow pass runs the material's own vertex stage in both languages, with a depth-only fragment.
    const depth = globalShaderSource(casting.customDepthShaderKey!)!;
    expect(depth.vertex).toContain("vec3 tslPosition");
    expect(depth.fragment).toContain("gl_FragCoord.z");
    expect(depth.webgpu?.vertex).toContain("let tslPosition: vec3<f32>");
    expect(depth.webgpu?.vertex).toContain("@vertex fn vs_main");
    expect(depth.webgpu?.fragment).toContain("a3dFragCoord.z");
    expect(casting.compile(new MockRenderDevice()).ok).toBe(true);
    casting.dispose();
    // `false` is the default spelled out.
    const off = createCustomShaderMaterial(material.node({ ...displaced, castShadow: false }).custom!);
    expect(off.customDepthShaderKey).toBeUndefined();
    off.dispose();
  });

  it("every graph of the material.node compile-through set bakes with both languages and compiles on the mock device", () => {
    const handle = texture.data({ width: 1, height: 1, data: new Uint8Array([255, 128, 0, 255]) });
    const graphs: Record<string, Options> = {
      colour: { colorNode: tsl.uniform("#ff8800", { name: "uTint" }).mul(tsl.sin(tsl.time).mul(0.5).add(0.5)) },
      displaced: {
        positionNode: tsl.positionLocal.add(tsl.normalLocal.mul(tsl.sin(tsl.positionLocal.y.add(tsl.time)).mul(0.1))),
        colorNode: tsl.normalWorld.mul(0.5).add(0.5), opacityNode: tsl.uv().x, transparent: true
      },
      worldFog: { colorNode: tsl.mix(tsl.color("#223344"), tsl.color("#ffffff"), tsl.saturate(tsl.distance(tsl.positionWorld, tsl.cameraPosition).div(50))) },
      textured: { colorNode: tsl.texture(handle, tsl.uv().mul(2), { name: "uMap" }).rgb, positionNode: tsl.positionLocal.add(tsl.texture(handle, tsl.uv(), { name: "uHeight" }).rgb) }
    };
    for (const [name, options] of Object.entries(graphs)) {
      const instance = createCustomShaderMaterial(material.node(options).custom!);
      expect(wgslProblems(instance.sources.wgsl!.vertex), name).toEqual([]);
      expect(wgslProblems(instance.sources.wgsl!.fragment), name).toEqual([]);
      expect(instance.compile(new MockRenderDevice()).ok, name).toBe(true);
      instance.dispose();
    }
    // A texture read in the vertex stage cannot use implicit derivatives.
    expect(wgslOf(graphs.textured!).vertex).toContain("textureSampleLevel(u_uHeightTexture, u_uHeightSampler, uv, 0.0)");
  });
});
