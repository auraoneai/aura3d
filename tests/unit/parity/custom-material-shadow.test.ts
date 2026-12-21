import { describe, expect, it, vi } from "vitest";
import { createCustomShaderMaterial, customMaterialCacheKey } from "../../../packages/engine/src/agent-api/compiler/customMaterial.js";
import { A3D_AUTHOR_GLSL_CHUNKS, A3D_AUTHOR_WGSL_CHUNKS, A3D_SHADOW_WGSL, MockRenderDevice } from "../../../packages/rendering/src";
import { SHADOW_CONTACT_HARDENING_CHUNK_GLSL, SHADOW_FORWARD_FACTOR_GLSL, SHADOW_PCSS_FACTOR_GLSL } from "../../../packages/rendering/src/program/chunks/shadow_forward.glsl";
import { material } from "../../../packages/engine/src/agent-api/nodes/material.js";
import { WGSL_A3D_SHADOW } from "../../../examples/shared/wgsl-author-lights";

function compiledBindings(material: ReturnType<typeof createCustomShaderMaterial>) {
  const device = new MockRenderDevice();
  const create = vi.spyOn(device, "createShaderProgram");
  expect(material.compile(device).ok).toBe(true);
  expect(create).toHaveBeenCalledOnce();
  return create.mock.calls[0]![0].portableBindings ?? [];
}

const FRAGMENT = "in vec3 vWorld; in vec3 vN; out vec4 outColor;\nvoid main() { outColor = vec4(vec3(a3dSunShadowAuto(vWorld, vN)), 1.0); }";
const VERTEX = "out vec3 vWorld; out vec3 vN;\nvoid main() { vWorld = (modelMatrix * vec4(position, 1.0)).xyz; vN = normalMatrix * normal; gl_Position = modelViewProjectionMatrix * vec4(position, 1.0); }";

/** The author chunk routes its sun-map taps through `a3dShadowPackedUv` (packed vsm clipmaps); undo that to compare. */
const unpackedTaps = (source: string) => source
  .replaceAll("a3dShadowPackedUv(uv + offset)", "uv + offset").replaceAll("a3dShadowPackedUv(uv + tap)", "uv + tap");

describe("material.custom sun-shadow receive", () => {
  it("receiveShadow: true includes a3d_shadow, compiles, and salts the cache key", () => {
    const withShadow = { glsl: { vertex: VERTEX, fragment: FRAGMENT }, receiveShadow: true };
    const material = createCustomShaderMaterial(withShadow);
    const fragment = material.sources.glsl!.fragment;
    expect(fragment).not.toContain("#include");
    expect(fragment).toContain("float a3dSunShadow(");
    expect(fragment).toContain("uniform sampler2D u_shadowMapTexture;");
    expect(fragment).toContain("uniform vec3 u_a3dSunDirection;");
    expect(material.compile(new MockRenderDevice()).ok).toBe(true);
    expect(customMaterialCacheKey(withShadow)).not.toBe(customMaterialCacheKey({ glsl: withShadow.glsl }));
    material.dispose();
  });

  it("an explicit #include <a3d_shadow> is not duplicated by receiveShadow", () => {
    const material = createCustomShaderMaterial({
      glsl: { vertex: VERTEX, fragment: `#include <a3d_shadow>\n${FRAGMENT}` },
      receiveShadow: true
    });
    expect(material.sources.glsl!.fragment.match(/float a3dSunShadow\(/g)).toHaveLength(1);
    expect(material.compile(new MockRenderDevice()).ok).toBe(true);
    material.dispose();
  });

  it("keeps the #version line first when the author wrote one", () => {
    const material = createCustomShaderMaterial({ glsl: { vertex: VERTEX, fragment: `#version 300 es\n${FRAGMENT}` }, receiveShadow: true });
    expect(material.sources.glsl!.fragment.trimStart().startsWith("#version 300 es")).toBe(true);
    expect(material.compile(new MockRenderDevice()).ok).toBe(true);
    material.dispose();
  });

  it("samples the shadow map exactly like the built-in lit programs (same slope, bias and PCF statements)", () => {
    const chunk = A3D_AUTHOR_GLSL_CHUNKS.find((c) => c.name === "a3d_shadow")!.source;
    const core = (src: string) => src.slice(src.indexOf("float slopeTangent"), src.indexOf("return mix(1.0, 1.0 - occlusion")).trim();
    // Identical apart from the packed vsm clipmap tap clamp (shadows/PackedSunMap.ts), which is a no-op on ordinary maps.
    expect(core(unpackedTaps(chunk))).toBe(core(SHADOW_FORWARD_FACTOR_GLSL));
    expect(chunk).toContain("texture(u_shadowMapTexture, a3dShadowPackedUv(uv + offset))");
    expect(chunk).toContain("worldPosition + receiverNormal * u_shadowMapNormalBias");
    expect(chunk).toContain("if (u_shadowMapEnabled < 0.5) return 1.0;");
  });
});

describe("6.0: contact hardening reaches every a3d_shadow receiver (F5)", () => {
  it("the GLSL chunk declares u_shadowPcss and takes the built-in programs' blocker search when it is set", () => {
    const chunk = A3D_AUTHOR_GLSL_CHUNKS.find((c) => c.name === "a3d_shadow")!.source;
    expect(chunk).toContain("uniform vec4 u_shadowPcss;");
    // Byte-identical PCSS functions to the generated program's shadow_contact_hardening chunk, apart from the packed
    // vsm clipmap tap clamp.
    expect(unpackedTaps(chunk)).toContain(SHADOW_PCSS_FACTOR_GLSL);
    expect(chunk).toContain("texture(u_shadowMapTexture, a3dShadowPackedUv(uv + tap))");
    expect(SHADOW_CONTACT_HARDENING_CHUNK_GLSL).toContain(SHADOW_PCSS_FACTOR_GLSL);
    const body = chunk.slice(chunk.indexOf("float a3dSunShadow("));
    expect(body).toContain("if (u_shadowPcss.x > 0.0) return a3dForwardShadowFactorPcss(worldPosition + receiverNormal * u_shadowMapNormalBias, receiverNormal);");
    // x = 0 (no contact hardening on the map) keeps the fixed PCF kernel below it.
    expect(body.indexOf("u_shadowPcss.x > 0.0")).toBeLessThan(body.indexOf("u_shadowPcfSampleCount"));
  });

  it("custom (receiveShadow), classic and shadow-catcher programs all declare it, so the forward pass binds it", () => {
    const custom = createCustomShaderMaterial({ glsl: { vertex: VERTEX, fragment: FRAGMENT }, receiveShadow: true });
    expect(custom.sources.glsl!.fragment).toContain("uniform vec4 u_shadowPcss;");
    expect(custom.compile(new MockRenderDevice()).ok).toBe(true);
    custom.dispose();
    const classic = material.lambert({ color: "#88aa66" }).custom!;
    const catcher = material.shadow({ opacity: 0.5 }).custom!;
    for (const spec of [classic, catcher]) {
      const built = createCustomShaderMaterial(spec);
      expect(built.sources.glsl!.fragment).toContain("uniform vec4 u_shadowPcss;");
      expect(built.sources.glsl!.fragment).toContain("a3dForwardShadowFactorPcss(");
      // Both WebGPU receivers must include the same renderer-owned shadow functions exactly once.
      expect(built.sources.wgsl!.fragment.split(A3D_SHADOW_WGSL.trim())).toHaveLength(2);
      expect(built.sources.wgsl!.fragment).toContain("aura.u_shadowPcss.x > 0.0");
      expect(compiledBindings(built).some((binding) => binding.name === "u_shadowPcss")).toBe(true);
      built.dispose();
    }
  });
});

describe("6.0: WGSL a3d_shadow author chunk (D)", () => {
  const WGSL_VERTEX = "/* @aura3d-bindings */\nstruct V { @builtin(position) p: vec4<f32>, @location(0) w: vec3<f32>, @location(1) n: vec3<f32> };\n@vertex fn vs_main(@location(0) a_position: vec3<f32>, @location(1) a_normal: vec3<f32>) -> V { var o: V; o.p = aura.u_modelViewProjection * vec4<f32>(a_position, 1.0); o.w = a_position; o.n = a_normal; return o; }";
  const wgslFragment = (prefix: string) => `/* @aura3d-bindings */\n${prefix}\n@fragment fn fs_main(@location(0) w: vec3<f32>, @location(1) n: vec3<f32>) -> @location(0) vec4<f32> { return vec4<f32>(vec3<f32>(a3dSunShadowAuto(w, n)), 1.0); }`;

  it("#include <a3d_shadow> in a WGSL stage expands the engine chunk once, and binds the shadow uniforms it reads", () => {
    const built = createCustomShaderMaterial({
      glsl: { vertex: VERTEX, fragment: FRAGMENT },
      wgsl: { vertex: WGSL_VERTEX, fragment: wgslFragment("#include <a3d_shadow>\n#include <a3d_shadow>") },
      receiveShadow: true
    });
    const fragment = built.sources.wgsl!.fragment;
    expect(fragment).not.toContain("#include");
    expect(fragment.match(/fn a3dSunShadow\(/g)).toHaveLength(1);
    expect(fragment).toContain(A3D_SHADOW_WGSL.trim());
    const names = new Set(compiledBindings(built).map((binding) => binding.name));
    for (const name of ["u_shadowMapEnabled", "u_shadowMapMatrix", "u_shadowPcfSamples", "u_shadowPcss", "u_a3dSunDirection"]) expect(names.has(name)).toBe(true);
    built.dispose();
  });

  it("the WGSL chunk keeps the GLSL fixed kernel and the contact-hardening path (v flipped for WebGPU)", () => {
    expect(A3D_AUTHOR_WGSL_CHUNKS.a3d_shadow).toBe(A3D_SHADOW_WGSL);
    expect(A3D_SHADOW_WGSL).toContain("vec2<f32>(uv.x, 1.0 - uv.y)");
    for (const piece of ["a3dShadowPlaneDepthGradient", "searchRadius", "occluderDistance / occluders", "u_shadowPcfSampleCount", "fn a3dSunShadowPx("]) {
      expect(A3D_SHADOW_WGSL).toContain(piece);
    }
  });

  it("the example twins' WGSL_A3D_SHADOW is now the include, not a hand copy", () => {
    expect(WGSL_A3D_SHADOW.trim()).toBe("#include <a3d_shadow>");
  });
});
