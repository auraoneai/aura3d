import { describe, it, expect } from "vitest";
import { portThreeModule } from "../../../packages/aura3d-cli/src/migrate-three/portModule.js";
import { emitPort, ports } from "../../../packages/aura3d-cli/src/migrate-three/ports.post.js";
import { translatePostFragmentToWgsl } from "../../../packages/rendering/src/post/PostGlslToWgsl.js";

describe("r187 post descriptor migrations", () => {
  it.each([
    ["TexturePass", "load(), 0.8"], ["TexturePass", "tex, bad()"], ["TexturePass", "tex, 1.3"],
    ["DotScreenPass", "new THREE.Vector2(x(), 3),0,1"], ["DotScreenPass", "pt, Math.PI, 1"],
    ["FilmPass", "0.7, true, 0.3"], ["FilmPass", "1e999, false"], ["BloomPass", "1, 25, 1"],
    ["BloomPass", "1, -3, 0"], ["BloomPass", "1, 7, 1, 5"], ["LensflareElement", "tex, 0, 1"],
    ["LensflareElement", "tex, 1, 0, color"], ["SavePass", "target"], ["ClearMaskPass", "createMask()"],
    ["LUTPass", "{ lut: img, intensity: 1, intensity: 0 }"], ["LUTPass", "{ ...options }"],
    ["LUTPass", "{ lut: volume(), intensity: 0 }"], ["LUTPass", "{ lut: img, garbage: 4 }"],
    ["ShaderPass", "customShader"], ["AfterimagePass", "0.5"]
  ])("leaves unsupported %s(%s) intact", (name, args) => {
    expect(emitPort(name, args)).toBeNull();
  });

  it.each([
    ["FilmPass", "0.5, true", 1], ["TexturePass", "img, 0.5", 1], ["LUTPass", "{lut}", 1],
    ["DotScreenPass", "new THREE.Vector2(.3, 0.5), 0.5, 1", 1], ["BloomPass", "1, 7, 1", 3]
  ] as const)("lowers every emitted %s shader through the production WGSL translator", (name, args, count) => {
    const code = emitPort(name, args);
    expect(code).toBeTruthy();
    const sources = [...code!.matchAll(/glsl: ("(?:[^"\\]|\\.)*")/g)];
    expect(sources).toHaveLength(count);
    for (const match of sources) {
      const result = translatePostFragmentToWgsl(JSON.parse(match[1]!) as string);
      expect(result.wgsl).toContain("fn fs_main");
    }
  });

  it("keeps inline shader math and numeric data, rejecting unrepresentable vertex and input state", () => {
    const spec = {
      vertexShader: "varying vec2 vUv; void main(){vUv=uv;gl_Position=vec4(position,1.0);}",
      fragmentShader: "varying vec2 vUv; uniform sampler2D tDiffuse; uniform vec2 halves; void main(){gl_FragColor=texture2D(tDiffuse,vUv)*vec4(halves,0.0,1.0);}",
      uniforms: { tDiffuse: { value: null }, halves: { value: [-1, 0.4] } }
    };
    const raw = JSON.stringify(spec);
    const code = emitPort("ShaderPass", raw)!;
    expect(code).toContain("texture(u_color,v_uv)*vec4(halves,0.0,1.0)");
    expect(code).toContain('"halves":[-1,0.4]');
    const glsl = JSON.parse(/glsl: ("(?:[^"\\]|\\.)*")/.exec(code)![1]!);
    expect(translatePostFragmentToWgsl(glsl).wgsl).toContain("fn fs_main");
    for (const bad of [
      raw.replace("vUv=uv", "vUv=uv*2.0"),
      raw.replace("uniform vec2", "uniform vec3"),
      raw.replace("tDiffuse,vUv", "other,vUv"),
      raw.replace("null", "getTexture()"),
      raw.replace("vUv; uniform", "vUv; #include <custom> uniform"),
      raw.replace("[-1,0.4]", "[gain(),1]"),
      raw.slice(0, -1) + ',"defines":{"DEBUG":1}}'
    ]) expect(emitPort("ShaderPass", bad)).toBeNull();
  });

  it("distinguishes the copy and marker from a composer or render target", () => {
    expect(emitPort("ClearMaskPass", "")).toBe("effects.clearMask()");
    expect(emitPort("SavePass", "")).toContain('as: "SavePass.rt"');
    expect(ports).not.toHaveProperty("EffectComposer");
  });

  it("migrates renamed imports, preserves frame-space values and leaves repeat conversions unchanged", () => {
    const source = [
      'import { DotScreenPass as Ink } from "three/addons/postprocessing/DotScreenPass.js";',
      'import { FilmPass } from "three/addons/postprocessing/FilmPass.js";',
      'export const ink = new Ink(center, -0.25, 0.0);',
      'export const grain = new FilmPass(0.25, true);'
    ].join("\n");
    const result = portThreeModule(source);
    expect(result.rewrittenConstructs).toBe(2);
    expect(result.code).toContain('import { effects } from "@aura3d/engine"');
    expect(result.code).toContain("u_origin: [center.x, center.y], u_radians: -0.25, u_frequency: 0");
    expect(result.code).toContain("u_gain: 0.25, u_mono: 1");
    expect(portThreeModule(result.code).code).toBe(result.code);
  });

  it.each([
    "const p = new FilmPass(); p.uniforms.intensity.value = 0.1;",
    "const p = new FilmPass(); composer.addPass(p);",
    "export const a = new SavePass(); export const b = new SavePass();",
    "const p = new FilmPass(0.25); const q = new SavePass(myTarget);"
  ])("preserves complete source for stateful or incompatible code %s", (body) => {
    const source = 'import { FilmPass } from "three/addons/postprocessing/FilmPass.js";\n' +
      'import { SavePass } from "three/addons/postprocessing/SavePass.js";\n' + body;
    const result = portThreeModule(source);
    expect(result.rewrittenConstructs).toBe(0);
    expect(result.code).toBe(source);
    expect(result.rows.some((row) => row.mapping !== "exact")).toBe(true);
  });
});
