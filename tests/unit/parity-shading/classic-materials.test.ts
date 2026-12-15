/**
 * three.js r187 parity, step 8: `material.basic`, `material.lambert`, `material.phong`, the gradient-map form of
 * `material.toon`, their texture slots and the shader hook. Each lowers to a `material.custom` spec with paired GLSL and
 * WGSL stages; a slot that is not set adds no uniform and no shader code.
 */
import { describe, expect, it } from "vitest";
import { material } from "../../../packages/engine/src/agent-api/nodes/material";
import { createCustomShaderMaterial } from "../../../packages/engine/src/agent-api/compiler/customMaterial";
import { parseAuraColor } from "../../../packages/engine/src/contracts/sceneGraph";
import { MockRenderDevice } from "../../../packages/rendering/src";
import type { AuraCustomMaterialSpec } from "../../../packages/engine/src/agent-api/nodes/types";
import { checkWgslDepthTwin, checkWgslTwin } from "../apps/wgslTwinChecks";

const tex = (id: string) => ({ kind: "aura-asset-ref", type: "texture", id, url: `/${id}.png` }) as never;
const handle = (id: string) => ({ kind: "aura-texture-ref", id }) as never;
const custom = (spec: { readonly custom?: AuraCustomMaterialSpec }): AuraCustomMaterialSpec => spec.custom!;
const uniformNames = (spec: AuraCustomMaterialSpec): string[] => Object.keys(spec.uniforms ?? {}).sort();
const value = (spec: AuraCustomMaterialSpec, name: string): unknown => (spec.uniforms![name] as { readonly value: unknown }).value;

const everySlot = {
  map: tex("map"), alphaMap: tex("alpha"), alphaTest: 0.5, aoMap: tex("ao"), lightMap: tex("light"),
  specularMap: tex("spec"), envMap: tex("env"), displacementMap: tex("height"), vertexColors: true
};

describe("parity: classic shading models", () => {
  it("are on the material namespace and return custom specs with fog, shadow casting and a WGSL pair", () => {
    for (const build of [material.basic, material.lambert, material.phong]) {
      const spec = build({ color: "#ff8844" });
      expect(spec.kind).toBe("custom");
      expect(spec.custom?.fog).toBe(true);
      expect(spec.custom?.castShadow).toBe(true);
      expect(spec.custom?.wgsl?.vertex).toContain("@vertex fn vs_main");
      expect(spec.custom?.wgsl?.fragment).toContain("@fragment fn fs_main");
    }
  });

  it("a material without slots declares only its colour and opacity and samples nothing", () => {
    const basic = custom(material.basic({ color: "#ff8844" }));
    expect(uniformNames(basic)).toEqual(["clColor", "clOpacity"]);
    const [r, g, b] = parseAuraColor("#ff8844");
    expect(value(basic, "clColor")).toEqual([r, g, b]);
    expect(basic.glsl.fragment).not.toContain("texture(");
    expect(basic.glsl.fragment).not.toContain("discard");
    expect(basic.glsl.vertex).not.toContain("a_uv1");
    expect(basic.glsl.vertex).not.toContain("normal");
    expect(basic.wgsl!.fragment).not.toContain("textureSample");
    expect(basic.transparent).toBeUndefined();
    // Both backends bind an identity matrix on a plain mesh.
    expect(basic.wgsl!.vertex).toContain("a_instanceMatrix");
    expect(basic.glsl.vertex).toContain("instanceMatrix");
  });

  it("each texture slot adds its sampler, its scalar and its shader term", () => {
    const spec = custom(material.basic({ ...everySlot, aoMapIntensity: 0.4, lightMapIntensity: 2, displacementScale: 0.5, displacementBias: -0.1, reflectivity: 0.3 }));
    expect(uniformNames(spec)).toEqual([
      "clAlphaMap", "clAlphaTest", "clAoMap", "clAoMapIntensity", "clColor", "clDisplacementBias", "clDisplacementMap",
      "clDisplacementScale", "clEnvIntensity", "clEnvMap", "clEnvRotation", "clLightMap", "clLightMapIntensity", "clMap", "clOpacity", "clReflectivity", "clSpecularMap"
    ]);
    expect(value(spec, "clAoMapIntensity")).toBe(0.4);
    expect(value(spec, "clLightMapIntensity")).toBe(2);
    expect(value(spec, "clDisplacementScale")).toBe(0.5);
    expect(value(spec, "clDisplacementBias")).toBe(-0.1);
    const fragment = spec.glsl.fragment;
    expect(fragment).toContain("diffuseColor *= clMapTexel;");
    expect(fragment).toContain("diffuseColor.a *= clAlphaTexel.g;");
    expect(fragment).toContain("if (diffuseColor.a < u_clAlphaTest) discard;");
    expect(fragment).toContain("mix(1.0, clAoTexel.r, u_clAoMapIntensity)");
    expect(fragment).toContain("clLightTexel.rgb * u_clLightMapIntensity");
    expect(fragment).toContain("diffuseColor *= vClColor;");
    expect(spec.glsl.vertex).toContain("textureLod(u_clDisplacementMap, uv, 0.0).r * u_clDisplacementScale + u_clDisplacementBias");
    expect(spec.wgsl!.vertex).toContain("textureSampleLevel(u_clDisplacementMapTexture, u_clDisplacementMapSampler, a_uv, 0.0).r * aura.u_clDisplacementScale + aura.u_clDisplacementBias");
    expect(spec.wgsl!.fragment).toContain("if (diffuseColor.a < aura.u_clAlphaTest) { discard; }");
  });

  it("the light map reads the second UV set by default and texCoords moves any slot", () => {
    const second = custom(material.basic({ lightMap: tex("light") }));
    expect(second.glsl.vertex).toContain("layout(location = 7) in vec2 a_uv1;");
    expect(second.glsl.fragment).toContain("texture(u_clLightMap, uv1)");
    expect(second.wgsl!.vertex).toContain("@location(7) a_uv1: vec2<f32>");
    expect(second.wgsl!.fragment).toContain("textureSample(u_clLightMapTexture, u_clLightMapSampler, uv1)");
    const first = custom(material.basic({ lightMap: tex("light"), texCoords: { lightMap: 0 } }));
    expect(first.glsl.vertex).not.toContain("a_uv1");
    expect(first.glsl.fragment).toContain("texture(u_clLightMap, uv0)");
    const moved = custom(material.basic({ map: tex("map"), texCoords: { map: 1 } }));
    expect(moved.glsl.fragment).toContain("texture(u_clMap, uv1)");
    expect(() => material.basic({ map: tex("map"), texCoords: { map: 2 as never } })).toThrow(/texCoords.map must be 0 or 1/);
  });

  it("colour assets upload as sRGB so the sampler decodes before filtering; data slots and handles are left alone", () => {
    const spec = custom(material.lambert({ map: tex("map"), emissiveMap: tex("em"), lightMap: tex("l"), envMap: tex("env"), aoMap: tex("ao"), alphaMap: tex("a"), normalMap: tex("n"), displacementMap: tex("d") }));
    const colorSpace = (name: string): unknown => (spec.uniforms![name] as { readonly colorSpace?: string }).colorSpace;
    expect(["clMap", "clEmissiveMap", "clLightMap", "clEnvMap"].map(colorSpace)).toEqual(["srgb", "srgb", "srgb", "srgb"]);
    expect(["clAoMap", "clAlphaMap", "clNormalMap", "clDisplacementMap"].map(colorSpace)).toEqual([undefined, undefined, undefined, undefined]);
    // A handle carries its own colour space.
    expect((custom(material.basic({ map: handle("map") })).uniforms!.clMap as { readonly colorSpace?: string }).colorSpace).toBeUndefined();
    // No decode in the shader: decoding after the sampler has filtered would blend texels in gamma space.
    expect(spec.glsl.fragment).not.toContain("pow((");
    expect(spec.wgsl!.fragment).not.toContain("0.04045");
  });

  it("material.custom accepts colorSpace on a texture uniform and rejects other values", () => {
    expect(() => material.custom({ glsl: { fragment: "out vec4 o; void main() { o = texture(albedo, vec2(0.5)); }" }, uniforms: { albedo: { type: "texture2d", value: tex("a"), colorSpace: "srgb" } } })).not.toThrow();
    expect(() => material.custom({ glsl: { fragment: "out vec4 o; void main() { o = texture(albedo, vec2(0.5)); }" }, uniforms: { albedo: { type: "texture2d", value: tex("a"), colorSpace: "p3" as never } } }))
      .toThrow(/colorSpace must be "srgb" or "linear"/);
  });

  it("environment map: combine mode, reflectivity and refraction ratio", () => {
    const fragment = (options: Parameters<typeof material.basic>[0]): string => custom(material.basic({ envMap: tex("env"), ...options })).glsl.fragment;
    expect(fragment({})).toContain("outgoingLight = mix(outgoingLight, outgoingLight * clEnv, clEnvWeight);");
    expect(fragment({ combine: "mix" })).toContain("outgoingLight = mix(outgoingLight, clEnv, clEnvWeight);");
    expect(fragment({ combine: "add" })).toContain("outgoingLight += clEnv * clEnvWeight;");
    expect(fragment({})).toContain("reflect(-V, N)");
    const refracted = custom(material.basic({ envMap: tex("env"), envMapMode: "refraction", refractionRatio: 0.9 }));
    expect(refracted.glsl.fragment).toContain("refract(-V, N, u_clRefractionRatio)");
    expect(value(refracted, "clRefractionRatio")).toBe(0.9);
    expect(() => material.basic({ combine: "screen" as never })).toThrow(/combine must be multiply, mix or add/);
  });

  it("opacity below one or transparent blends; alphaTest alone stays opaque", () => {
    expect(custom(material.basic({ opacity: 0.5 })).transparent).toBe(true);
    expect(custom(material.basic({ transparent: true })).glsl.fragment).toContain("outColor = vec4(outgoingLight, diffuseColor.a);");
    const cutout = custom(material.basic({ alphaMap: tex("a"), alphaTest: 0.5 }));
    expect(cutout.transparent).toBeUndefined();
    expect(cutout.glsl.fragment).toContain("outColor = vec4(outgoingLight, 1.0);");
  });

  it("Lambert is diffuse only; Phong adds a specular colour and a clamped shininess", () => {
    const lambert = custom(material.lambert({ color: "#ffffff" }));
    expect(uniformNames(lambert)).toEqual(["clColor", "clOpacity"]);
    expect(lambert.glsl.fragment).toContain("clDirectDiffuse += radiance * nDotL;");
    expect(lambert.glsl.fragment).not.toContain("u_clShininess");
    expect(lambert.glsl.fragment).toContain("a3dEnvDiffuse(N)");
    const phong = custom(material.phong({ specular: "#ff0000", shininess: 80 }));
    expect(value(phong, "clShininess")).toBe(80);
    expect(value(phong, "clSpecular")).toEqual([...parseAuraColor("#ff0000")].slice(0, 3));
    expect(phong.glsl.fragment).toContain("pow(max(dot(N, H), 0.0), u_clShininess)");
    expect(phong.wgsl!.fragment).toContain("aura.u_clShininess");
    expect(value(custom(material.phong()), "clShininess")).toBe(30);
    expect(value(custom(material.phong({ shininess: 1e9 })), "clShininess")).toBe(2048);
    expect(value(custom(material.phong({ shininess: 0 })), "clShininess")).toBe(1);
    expect(() => material.phong({ shininess: Number.NaN })).toThrow(/shininess must be a finite number/);
  });

  it("lit models take emissive, an emissive map and a normal map; basic ignores them", () => {
    const lit = custom(material.lambert({ emissive: "#102030", emissiveIntensity: 2, emissiveMap: tex("em"), normalMap: tex("n"), normalScale: 0.5 }));
    expect(value(lit, "clEmissiveIntensity")).toBe(2);
    expect(value(lit, "clNormalScale")).toBe(0.5);
    expect(lit.glsl.fragment).toContain("outgoingLight += u_clEmissive * u_clEmissiveIntensity * clEmissiveTexel.rgb;");
    expect(lit.glsl.fragment).toContain("clMapN.xy *= u_clNormalScale;");
    // Only the map set: the emissive colour defaults to white.
    expect(value(custom(material.lambert({ emissiveMap: tex("em") })), "clEmissive")).toEqual([1, 1, 1]);
    const basic = custom(material.basic({ emissive: "#ffffff", normalMap: tex("n") } as never));
    expect(uniformNames(basic)).toEqual(["clColor", "clOpacity"]);
  });

  it("rotates WebGPU contact-hardening taps at the same fragment coordinates as PBR and graph receivers", () => {
    for (const spec of [material.lambert(), material.phong(), material.toon({ gradientMap: handle("ramp") })]) {
      const fragment = custom(spec).wgsl!.fragment;
      expect(fragment).toContain("@builtin(position) fragCoord: vec4<f32>");
      expect(fragment).toContain("attenuation * a3dSunShadowPx(worldPosition, N, L, fragCoord.xy)");
    }
  });

  it("uses packed point and spot decay in classic and legacy visual materials", () => {
    for (const spec of [material.lambert(), material.phong(), material.toon({ gradientMap: handle("ramp") })]) {
      const shader = custom(spec);
      expect(shader.glsl.fragment).toContain("float decay = u_lightData[base + 4].x;");
      expect(shader.wgsl!.fragment).toContain("let decay = aura.u_lightData[base + 4u].x;");
      expect(shader.glsl.fragment).toContain("rangeFalloff * rangeFalloff / max(distancePower, 1.0)");
      expect(shader.wgsl!.fragment).toContain("rangeFalloff * rangeFalloff / max(distancePower, 1.0)");
    }
    for (const spec of [material.strata(), material.caustics()]) {
      const fragment = custom(spec).wgsl!.fragment;
      expect(fragment).toContain("let decay = areaRight.x;");
      expect(fragment).toContain("pow(max(distanceToLight, 0.0001), decay)");
      expect(fragment).toContain("rangeFalloff / max(distancePower, 1.0)");
    }
  });

  it("normalMapType object reads object-space normals through the normal matrix, without a tangent frame", () => {
    const spec = custom(material.lambert({ normalMap: handle("n"), normalMapType: "object" }));
    expect(uniformNames(spec)).toEqual(["clColor", "clNormalMap", "clOpacity"]);
    expect(spec.glsl.fragment).toContain("vec3 clObjectN = normalMatrix * (clNormalTexel.xyz * 2.0 - 1.0);");
    expect(spec.glsl.fragment).not.toContain("clDp2Perp");
    expect(spec.wgsl!.fragment).toContain("aura.u_normalMatrix * vec4<f32>(clNormalTexel.xyz * 2.0 - vec3<f32>(1.0), 0.0)");
    expect(custom(material.lambert({ normalMap: handle("n") })).glsl.fragment).toContain("clDp2Perp");
    expect(() => material.lambert({ normalMapType: "world" as never })).toThrow(/normalMapType must be tangent or object/);
  });

  it("a bump map tilts the shading normal by the height gradient on the lit models", () => {
    const spec = custom(material.lambert({ bumpMap: handle("height"), bumpScale: 0.5 }));
    expect(uniformNames(spec)).toEqual(["clBumpMap", "clBumpScale", "clColor", "clOpacity"]);
    expect(value(spec, "clBumpScale")).toBe(0.5);
    expect(spec.glsl.fragment).toContain("float clBumpDx = dFdx(clBumpTexel.r) * u_clBumpScale;");
    expect(spec.glsl.fragment).toContain("N = normalize(N - (clBumpX * clBumpDx + clBumpY * clBumpDy) / clBumpDet);");
    expect(spec.wgsl!.fragment).toContain("let clBumpDx = dpdx(clBumpTexel.r) * aura.u_clBumpScale;");
    expect(value(custom(material.phong({ bumpMap: handle("height") })), "clBumpScale")).toBe(1);
    expect(custom(material.lambert({ color: "#ffffff" })).glsl.fragment).not.toContain("clBump");
    expect(uniformNames(custom(material.basic({ bumpMap: handle("height") } as never)))).toEqual(["clColor", "clOpacity"]);
    expect(custom(material.toon({ bumpMap: handle("height") })).glsl.fragment).toContain("clBumpDet");
  });

  it("public option names are aliases of the built-in uniforms, for handle.setUniform", () => {
    const spec = custom(material.phong({ aoMap: tex("ao") }));
    expect(spec.uniformAliases).toMatchObject({ color: "clColor", opacity: "clOpacity", shininess: "clShininess", specular: "clSpecular", aoMapIntensity: "clAoMapIntensity" });
  });

  it("rejects malformed options", () => {
    expect(() => material.basic({ map: "bricks.png" as never })).toThrow(/map must be a texture handle or a typed texture asset/);
    expect(() => material.basic({ opacity: Number.POSITIVE_INFINITY })).toThrow(/opacity must be a finite number/);
    expect(() => material.basic({ side: "both" as never })).toThrow(/side must be front, back, or double/);
    expect(() => material.basic(null as never)).toThrow(/options must be an object/);
  });
});

describe("parity: toon gradient map", () => {
  it("options without a texture slot retain the banded uniform names", () => {
    const spec = custom(material.toon({ color: "#3366ff", steps: 4, shadowColor: "#101830" }));
    expect(uniformNames(spec)).toEqual(["toonColor", "toonShadowColor", "toonSteps"]);
    expect(spec.glsl.fragment).toContain("clToonBand(dot(N, L) * 0.5 + 0.5, u_toonSteps)");
    expect(spec.glsl.vertex).toContain("instanceMatrix");
  });

  it("scalar options the banded form ignored do not switch forms on their own", () => {
    const spec = custom(material.toon({ color: "#3366ff", side: "double", opacity: 0.5, emissive: "#ff0000", fog: false } as never));
    expect(uniformNames(spec)).toEqual(["toonColor", "toonShadowColor", "toonSteps"]);
    expect(spec.transparent).toBeUndefined();
    // With a slot they apply.
    const textured = custom(material.toon({ map: tex("m"), side: "double", opacity: 0.5 }));
    expect(textured.side).toBe("double");
    expect(textured.transparent).toBe(true);
  });

  it("a gradient map is read per light with nearest filtering by default, or the texture's sampler when linear", () => {
    const nearest = custom(material.toon({ color: "#ffffff", gradientMap: handle("ramp") }));
    expect(uniformNames(nearest)).toEqual(["clColor", "clGradientMap", "clOpacity"]);
    expect(nearest.glsl.fragment).toContain("texelFetch(u_clGradientMap");
    expect(nearest.glsl.fragment).toContain("dot(N, L) * 0.5 + 0.5");
    expect(nearest.wgsl!.fragment).toContain("textureLoad(u_clGradientMapTexture");
    const linear = custom(material.toon({ gradientMap: handle("ramp"), gradientMapFilter: "linear" }));
    expect(linear.glsl.fragment).toContain("textureLod(u_clGradientMap, vec2(dot(N, L) * 0.5 + 0.5, 0.5), 0.0)");
    expect(linear.glsl.fragment).not.toContain("texelFetch");
    expect(() => material.toon({ gradientMap: handle("ramp"), gradientMapFilter: "cubic" as never })).toThrow(/gradientMapFilter must be nearest or linear/);
  });

  it("a colour map without a gradient map bands by steps, and takes the other slots and rim", () => {
    const spec = custom(material.toon({ map: tex("map"), steps: 12, normalMap: tex("n"), emissive: "#110000", rim: { color: "#ffcc88", power: 40 } }));
    expect(value(spec, "clToonSteps")).toBe(8);
    expect(value(spec, "clRimPower")).toBe(16);
    expect(spec.glsl.fragment).toContain("clToonBand(dot(N, L) * 0.5 + 0.5, u_clToonSteps)");
    expect(spec.glsl.fragment).toContain("a3dRim(N, V, u_clRimColor, u_clRimPower, u_clRimIntensity)");
  });

  it("refuses to mix the banded options with the textured form", () => {
    expect(() => material.toon({ gradientMap: handle("ramp"), shadowColor: "#000000" } as never)).toThrow(/ramp and shadowColor belong to the banded form/);
  });
});

describe("parity: shader hook", () => {
  it("inserts code before, after or in place of a named chunk", () => {
    const after = custom(material.basic({ shader: { glsl: { fragment: { color: "diffuseColor.rgb *= 0.5;" } }, wgsl: { fragment: { color: "diffuseColor = diffuseColor * 0.5;" } } } }));
    const lines = after.glsl.fragment.split("\n");
    expect(lines.indexOf("diffuseColor.rgb *= 0.5;")).toBe(lines.indexOf("  vec4 diffuseColor = vec4(u_clColor, u_clOpacity);") + 1);
    expect(after.wgsl!.fragment).toContain("diffuseColor = diffuseColor * 0.5;");
    const replaced = custom(material.lambert({ shader: {
      glsl: { fragment: { lighting: { before: "float k = 2.0;", replace: "vec3 outgoingLight = vec3(k);", after: "outgoingLight *= 0.5;" } } },
      wgsl: { fragment: { lighting: { replace: "var outgoingLight = vec3<f32>(1.0);" } } }
    } }));
    expect(replaced.glsl.fragment).toContain("float k = 2.0;\nvec3 outgoingLight = vec3(k);\noutgoingLight *= 0.5;");
    expect(replaced.glsl.fragment).not.toContain("clDirectDiffuse");
    expect(replaced.wgsl!.fragment).not.toContain("clDirectDiffuse");
  });

  it("carries app uniforms, vertex chunks and declarations into both languages", () => {
    const spec = custom(material.basic({ shader: {
      uniforms: { wave: { type: "f32", value: 0.25 } },
      glsl: { vertex: { declarations: "float lift(float x) { return x * 2.0; }", position: "transformed.y += lift(wave);" } },
      wgsl: { vertex: { declarations: "fn lift(x: f32) -> f32 { return x * 2.0; }", position: "transformed.y = transformed.y + lift(aura.u_wave);" } }
    } }));
    expect(uniformNames(spec)).toEqual(["clColor", "clOpacity", "wave"]);
    expect(spec.glsl.vertex).toContain("float lift(float x) { return x * 2.0; }");
    expect(spec.glsl.vertex).toContain("transformed.y += lift(wave);");
    expect(spec.wgsl!.vertex).toContain("transformed.y = transformed.y + lift(aura.u_wave);");
    // A hook may read uv0 without a map.
    expect(spec.glsl.vertex).toContain("vClUv = uv;");
  });

  it("a GLSL-only hook drops the WGSL pair so the two backends never draw different surfaces", () => {
    const spec = custom(material.basic({ shader: { glsl: { fragment: { color: "diffuseColor.rgb *= 0.5;" } } } }));
    expect(spec.wgsl).toBeUndefined();
  });

  it("rejects unknown chunks, wrong types and uniforms that collide with the material's own", () => {
    expect(() => material.basic({ shader: { glsl: { fragment: { colour: "x" } as never } } })).toThrow(/has no chunk "colour" \(chunks: declarations, color, alpha, normal, lighting, emissive, output\)/);
    expect(() => material.basic({ shader: { glsl: { vertex: { position: 3 as never } } } })).toThrow(/must be a string or \{ before, replace, after \} strings/);
    expect(() => material.basic({ shader: { uniforms: { clColor: "vec3" } } })).toThrow(/collides with a built-in uniform/);
    expect(() => material.basic({ shader: { uniforms: { color: "vec3" } } })).toThrow(/collides with a built-in uniform/);
  });
});

describe("parity: classic programs compile and their WGSL twins match the GLSL reflection", () => {
  const cases: readonly (readonly [string, AuraCustomMaterialSpec])[] = [
    ["basic-plain", custom(material.basic())],
    ["basic-every-slot", custom(material.basic(everySlot))],
    ["basic-uv-sets", custom(material.basic({ map: tex("m"), lightMap: tex("l"), aoMap: tex("ao"), texCoords: { aoMap: 1 } }))],
    ["lambert-plain", custom(material.lambert({ color: "#ff0000" }))],
    ["lambert-every-slot", custom(material.lambert({ ...everySlot, emissiveMap: tex("em"), normalMap: tex("n"), bumpMap: tex("b") }))],
    ["lambert-object-normals", custom(material.lambert({ normalMap: tex("n"), normalMapType: "object", side: "double" }))],
    ["phong-bump", custom(material.phong({ bumpMap: tex("b"), bumpScale: 2, texCoords: { bumpMap: 1 } }))],
    ["phong-plain", custom(material.phong({ shininess: 80 }))],
    ["phong-every-slot", custom(material.phong({ ...everySlot, emissive: "#110000", normalMap: tex("n"), combine: "mix", envMapMode: "refraction" }))],
    ["toon-gradient", custom(material.toon({ gradientMap: tex("g") }))],
    ["toon-gradient-linear", custom(material.toon({ gradientMap: tex("g"), gradientMapFilter: "linear", map: tex("m"), rim: { color: "#ffffff" } }))],
    ["toon-steps-map", custom(material.toon({ map: tex("m"), steps: 4 }))],
    ["hooked", custom(material.phong({ shader: {
      uniforms: { tint: { type: "vec3", value: [1, 0, 0] } },
      glsl: { fragment: { color: "diffuseColor.rgb *= tint;" }, vertex: { position: "transformed.x += tint.x;" } },
      wgsl: { fragment: { color: "diffuseColor = vec4<f32>(diffuseColor.rgb * aura.u_tint, diffuseColor.a);" }, vertex: { position: "transformed.x = transformed.x + aura.u_tint.x;" } }
    } }))]
  ];

  it.each(cases)("%s", (name, spec) => {
    const instance = createCustomShaderMaterial(spec, name);
    try {
      expect(instance.compile(new MockRenderDevice()).ok).toBe(true);
      // Typed assets load after mount; only that notice is expected here.
      expect(instance.customDiagnostics.filter((line) => !line.includes("CUSTOM_TEXTURE_UNBOUND"))).toEqual([]);
      expect(instance.customDepthShaderKey).toBeDefined();
    } finally {
      instance.dispose();
    }
    checkWgslTwin(name, spec, true);
    checkWgslDepthTwin(name, spec);
  });
});
