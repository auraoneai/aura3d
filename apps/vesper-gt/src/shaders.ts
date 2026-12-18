import { material, texture, type AuraMaterialSpec, type AuraTextureRef } from "@aura3d/engine";

// Paired GLSL ES 3.00 + WebGPU WGSL seamless automotive studio cyclorama shader.
// Transitions smoothly from a satin-gloss SSR-guided epoxy floor (with optional rain-wet
// showroom puddles & micro-ripples) into a velvety matte dark-graphite gallery sweep wall
// with zero specular hotspot glare behind the coupe roofline.

const CYCLORAMA_VERTEX_GLSL = /* glsl */ `
out vec3 vWorldPos;
out vec3 vWorldNormal;
void main() {
  vec4 world = modelMatrix * vec4(position, 1.0);
  vWorldPos = world.xyz;
  vWorldNormal = normalize(normalMatrix * normal);
  gl_Position = projectionMatrix * viewMatrix * world;
}
`;

const CYCLORAMA_VERTEX_WGSL = /* wgsl */ `/* @aura3d-bindings */
override a3dZeroToOneProjection: bool = false;
fn a3dRasterPosition(clip: vec4<f32>) -> vec4<f32> {
  return vec4<f32>(clip.xy, select(clip.z * 0.5 + clip.w * 0.5, clip.z, a3dZeroToOneProjection), clip.w);
}
struct CycloOut {
  @builtin(position) position: vec4<f32>,
  @location(0) vWorldPos: vec3<f32>,
  @location(1) vWorldNormal: vec3<f32>,
};
@vertex fn vs_main(
  @location(0) a_position: vec3<f32>,
  @location(1) a_normal: vec3<f32>
) -> CycloOut {
  let world = aura.u_modelMatrix * vec4<f32>(a_position, 1.0);
  var out: CycloOut;
  out.vWorldPos = world.xyz;
  out.vWorldNormal = normalize((aura.u_normalMatrix * vec4<f32>(a_normal, 0.0)).xyz);
  out.position = a3dRasterPosition(aura.u_projectionMatrix * aura.u_viewMatrix * world);
  return out;
}
`;

const CYCLORAMA_FRAGMENT_GLSL = /* glsl */ `
#include <a3d_shadow>
#include <a3d_ssr>
in vec3 vWorldPos;
in vec3 vWorldNormal;
out vec4 outColor;

float cyHash21(vec2 p) {
  p = fract(p * vec2(127.1, 311.7));
  p += dot(p, p + 34.53);
  return fract(p.x * p.y);
}

vec2 cyHash22(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.xx + p3.yz) * p3.zy);
}

float cyNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(cyHash21(i), cyHash21(i + vec2(1.0, 0.0)), u.x),
    mix(cyHash21(i + vec2(0.0, 1.0)), cyHash21(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}

float cyFbm(vec2 p) {
  float s = 0.0;
  float a = 0.5;
  for (int i = 0; i < 4; i++) {
    s += a * cyNoise(p);
    p = p * 2.02 + vec2(11.7, 6.3);
    a *= 0.5;
  }
  return s;
}

vec2 cyRipples(vec2 xz, float t) {
  vec2 g = vec2(0.0);
  for (int layer = 0; layer < 2; layer++) {
    float fl = float(layer);
    vec2 p = xz * (2.6 + fl * 1.4) + vec2(fl * 13.1, fl * 7.7);
    vec2 cell = floor(p);
    vec2 f = fract(p);
    vec2 rnd = cyHash22(cell + fl * 19.3);
    float phase = fract(t * (0.58 + 0.22 * rnd.x) + rnd.y);
    vec2 d = f - (0.22 + 0.56 * rnd);
    float dist = length(d);
    float rad = phase * 0.44;
    float wave = sin((dist - rad) * 42.0) * exp(-abs(dist - rad) * 18.0);
    float fade = (1.0 - phase) * smoothstep(0.02, 0.08, phase) * smoothstep(0.46, 0.10, dist);
    g += (d / max(dist, 0.001)) * wave * fade * 0.16;
  }
  return g;
}

void main() {
  vec3 N = normalize(vWorldNormal);
  vec3 V = normalize(cameraPosition - vWorldPos);
  vec2 xz = vWorldPos.xz;
  float r = length(xz);

  // Seamless floor-to-cove-to-wall blend: 0 on flat epoxy floor, 1 on matte gallery backdrop.
  float wallMix = smoothstep(0.015, 0.92, vWorldPos.y);
  float floorMask = 1.0 - wallMix;

  // Silky, continuous gallery-grade dark graphite tonal sweep on the backdrop wall.
  // Soft low-horizon studio lift fading smoothly into deep obsidian above — zero oval hotspots.
  float hNorm = clamp((vWorldPos.y - 0.15) / 5.2, 0.0, 1.0);
  float horizonBell = exp(-pow((vWorldPos.y - 1.15) / 1.85, 2.0));
  vec3 wallGradient = mix(backdropHorizon, backdropTop, smoothstep(0.0, 1.0, pow(max(hNorm, 1e-5), 0.72)));
  wallGradient += (backdropHorizon - backdropTop) * (horizonBell * 0.26);

  // Subtle radial studio pool on the epoxy floor directly beneath the coupe.
  float carPool = exp(-dot(xz * vec2(0.36, 0.24), xz * vec2(0.36, 0.24)));
  float shadow = a3dSunShadowAuto(vWorldPos, N);
  float grain = (cyNoise(xz * 26.0) - 0.5) * 0.0014;

  // Rain-wet showroom floor mode (wetness = 0 in dry studio, ~0.88 in Rain-Wet Showroom).
  float wet = clamp(studioParams.x, 0.0, 1.0);
  float puddleField = cyFbm(xz * 0.55 + vec2(1.4, -2.1));
  float puddle = smoothstep(0.40, 0.62, puddleField) * wet * floorMask;
  float dampDarken = 1.0 - 0.42 * wet * floorMask * (0.55 + 0.45 * puddle);

  vec3 floorN = N;
  if (wet > 0.01 && floorMask > 0.01) {
    vec2 rip = cyRipples(xz, uTime) * puddle;
    float micro = (cyNoise(xz * 42.0) - 0.5) * 0.03 * (1.0 - puddle) * wet;
    floorN = normalize(N + vec3(rip.x + micro, 0.0, rip.y - micro));
  }

  // Floor diffuse + contact-hardening PCSS shadow grounding the four tires.
  vec3 floorAlbedo = max(floorColor + vec3(grain), vec3(0.002)) * dampDarken;
  vec3 floorLit = floorAlbedo * (0.58 + 0.92 * carPool * (0.28 + 0.72 * shadow)) * (0.24 + 0.76 * shadow);

  // Soft overhead strip softbox reflection cue across the satin/wet epoxy floor (never on the wall!).
  vec3 R = reflect(-V, floorN);
  float ndotv = clamp(dot(floorN, V), 0.0, 1.0);
  float f0 = mix(0.04, 0.055, puddle);
  float fresnel = f0 + (1.0 - f0) * pow(max(1.0 - ndotv, 1e-5), 5.0);
  // Subtle elongated overhead studio strip reflection aligned along coupe spine (Z).
  float stripX = exp(-pow(R.x * mix(2.4, 5.2, puddle), 2.0));
  float stripY = smoothstep(0.08, 0.45, R.y) * (1.0 - smoothstep(0.75, 0.98, R.y));
  float floorEdgeFade = 1.0 - smoothstep(3.4, 5.2, r);
  vec3 floorSpec = accentTint * stripX * stripY * fresnel * floorEdgeFade * mix(0.28, 0.95, wet) * (0.35 + 0.65 * shadow);

  vec3 floorFinal = floorLit + floorSpec;

  // Seamless gallery blend between epoxy floor and velvety matte cyclorama sweep.
  vec3 color = mix(floorFinal, wallGradient, wallMix);

  // 1/255 triangular dither prevents 8-bit banding on the silky dark-graphite sweep.
  float dither = (cyHash21(gl_FragCoord.xy) - 0.5) * (1.0 / 255.0);
  color = max(color + vec3(dither), vec3(0.0));

  // SSR guides: sharp reflections on the flat epoxy floor (mirror-sharp in rain-wet puddles),
  // smoothly fading to matte 0.96 roughness up the cove so the backdrop wall stays silky clean!
  float dryFloorRough = mix(0.15, 0.48, smoothstep(2.4, 5.0, r));
  float wetFloorRough = mix(0.11, 0.024, puddle);
  float floorRough = mix(dryFloorRough, wetFloorRough, wet);
  float ssrRough = mix(floorRough, 0.96, wallMix);
  vec3 ssrF0 = mix(vec3(mix(0.042, 0.082, puddle)), vec3(0.02), wallMix);
  a3dWriteSsrMaterial(floorN, vWorldPos, ssrRough, 0.04 * floorMask, ssrF0);

  outColor = vec4(color, 1.0);
}
`;

const CYCLORAMA_FRAGMENT_WGSL = /* wgsl */ `/* @aura3d-bindings */
#include <a3d_shadow>
#include <a3d_ssr>
struct CycloOut {
  @builtin(position) position: vec4<f32>,
  @location(0) vWorldPos: vec3<f32>,
  @location(1) vWorldNormal: vec3<f32>,
};

fn cyHash21(p0: vec2<f32>) -> f32 {
  var p = fract(p0 * vec2<f32>(127.1, 311.7));
  p = p + vec2<f32>(dot(p, p + vec2<f32>(34.53)));
  return fract(p.x * p.y);
}

fn cyHash22(p0: vec2<f32>) -> vec2<f32> {
  var p3 = fract(vec3<f32>(p0.x, p0.y, p0.x) * vec3<f32>(0.1031, 0.1030, 0.0973));
  p3 = p3 + vec3<f32>(dot(p3, p3.yzx + vec3<f32>(33.33)));
  return fract((p3.xx + p3.yz) * p3.zy);
}

fn cyNoise(p: vec2<f32>) -> f32 {
  let i = floor(p);
  let f = fract(p);
  let u = f * f * (vec2<f32>(3.0) - 2.0 * f);
  return mix(
    mix(cyHash21(i), cyHash21(i + vec2<f32>(1.0, 0.0)), u.x),
    mix(cyHash21(i + vec2<f32>(0.0, 1.0)), cyHash21(i + vec2<f32>(1.0, 1.0)), u.x),
    u.y
  );
}

fn cyFbm(p0: vec2<f32>) -> f32 {
  var p = p0;
  var s = 0.0;
  var a = 0.5;
  for (var i = 0; i < 4; i = i + 1) {
    s = s + a * cyNoise(p);
    p = p * 2.02 + vec2<f32>(11.7, 6.3);
    a = a * 0.5;
  }
  return s;
}

fn cyRipples(xz: vec2<f32>, t: f32) -> vec2<f32> {
  var g = vec2<f32>(0.0);
  for (var layer = 0; layer < 2; layer = layer + 1) {
    let fl = f32(layer);
    let p = xz * (2.6 + fl * 1.4) + vec2<f32>(fl * 13.1, fl * 7.7);
    let cell = floor(p);
    let f = fract(p);
    let rnd = cyHash22(cell + vec2<f32>(fl * 19.3));
    let phase = fract(t * (0.58 + 0.22 * rnd.x) + rnd.y);
    let d = f - (vec2<f32>(0.22) + 0.56 * rnd);
    let dist = length(d);
    let rad = phase * 0.44;
    let wave = sin((dist - rad) * 42.0) * exp(-abs(dist - rad) * 18.0);
    let fade = (1.0 - phase) * smoothstep(0.02, 0.08, phase) * smoothstep(0.46, 0.10, dist);
    g = g + (d / max(dist, 0.001)) * wave * fade * 0.16;
  }
  return g;
}

@fragment fn fs_main(input: CycloOut) -> @location(0) vec4<f32> {
  let N = normalize(input.vWorldNormal);
  let V = normalize(aura.u_cameraPosition - input.vWorldPos);
  let xz = input.vWorldPos.xz;
  let r = length(xz);

  let wallMix = smoothstep(0.015, 0.92, input.vWorldPos.y);
  let floorMask = 1.0 - wallMix;

  let hNorm = clamp((input.vWorldPos.y - 0.15) / 5.2, 0.0, 1.0);
  let bellArg = (input.vWorldPos.y - 1.15) / 1.85;
  let horizonBell = exp(-(bellArg * bellArg));
  var wallGradient = mix(aura.u_backdropHorizon, aura.u_backdropTop, smoothstep(0.0, 1.0, pow(max(hNorm, 1e-5), 0.72)));
  wallGradient = wallGradient + (aura.u_backdropHorizon - aura.u_backdropTop) * (horizonBell * 0.26);

  let poolVec = xz * vec2<f32>(0.36, 0.24);
  let carPool = exp(-dot(poolVec, poolVec));
  let shadow = a3dSunShadowPx(input.vWorldPos, N, aura.u_a3dSunDirection, input.position.xy);
  let grain = (cyNoise(xz * 26.0) - 0.5) * 0.0014;

  let wet = clamp(aura.u_studioParams.x, 0.0, 1.0);
  let puddleField = cyFbm(xz * 0.55 + vec2<f32>(1.4, -2.1));
  let puddle = smoothstep(0.40, 0.62, puddleField) * wet * floorMask;
  let dampDarken = 1.0 - 0.42 * wet * floorMask * (0.55 + 0.45 * puddle);

  var floorN = N;
  if (wet > 0.01 && floorMask > 0.01) {
    let rip = cyRipples(xz, aura.u_time) * puddle;
    let micro = (cyNoise(xz * 42.0) - 0.5) * 0.03 * (1.0 - puddle) * wet;
    floorN = normalize(N + vec3<f32>(rip.x + micro, 0.0, rip.y - micro));
  }

  let floorAlbedo = max(aura.u_floorColor + vec3<f32>(grain), vec3<f32>(0.002)) * dampDarken;
  let floorLit = floorAlbedo * (0.58 + 0.92 * carPool * (0.28 + 0.72 * shadow)) * (0.24 + 0.76 * shadow);

  let R = reflect(-V, floorN);
  let ndotv = clamp(dot(floorN, V), 0.0, 1.0);
  let f0 = mix(0.04, 0.055, puddle);
  let fresnel = f0 + (1.0 - f0) * pow(max(1.0 - ndotv, 1e-5), 5.0);
  let stripArg = R.x * mix(2.4, 5.2, puddle);
  let stripX = exp(-(stripArg * stripArg));
  let stripY = smoothstep(0.08, 0.45, R.y) * (1.0 - smoothstep(0.75, 0.98, R.y));
  let floorEdgeFade = 1.0 - smoothstep(3.4, 5.2, r);
  let floorSpec = aura.u_accentTint * stripX * stripY * fresnel * floorEdgeFade * mix(0.28, 0.95, wet) * (0.35 + 0.65 * shadow);

  let floorFinal = floorLit + floorSpec;
  var color = mix(floorFinal, wallGradient, wallMix);

  let dither = (cyHash21(input.position.xy) - 0.5) * (1.0 / 255.0);
  color = max(color + vec3<f32>(dither), vec3<f32>(0.0));

  let dryFloorRough = mix(0.15, 0.48, smoothstep(2.4, 5.0, r));
  let wetFloorRough = mix(0.11, 0.024, puddle);
  let floorRough = mix(dryFloorRough, wetFloorRough, wet);
  let ssrRough = mix(floorRough, 0.96, wallMix);
  let ssrF0 = mix(vec3<f32>(mix(0.042, 0.082, puddle)), vec3<f32>(0.02), wallMix);
  a3dWriteSsrMaterialPbr(floorN, input.vWorldPos, ssrRough, 0.04 * floorMask, ssrF0);

  return vec4<f32>(color, 1.0);
}
`;

export interface CycloramaMoodUniforms {
  readonly backdropTop: readonly [number, number, number];
  readonly backdropHorizon: readonly [number, number, number];
  readonly floorColor: readonly [number, number, number];
  readonly accentTint: readonly [number, number, number];
  readonly wetness: number;
}

export function createAutomotiveCycloramaMaterial(mood: CycloramaMoodUniforms): AuraMaterialSpec {
  return material.custom({
    glsl: { vertex: CYCLORAMA_VERTEX_GLSL, fragment: CYCLORAMA_FRAGMENT_GLSL },
    wgsl: { vertex: CYCLORAMA_VERTEX_WGSL, fragment: CYCLORAMA_FRAGMENT_WGSL },
    receiveShadow: true,
    uniforms: {
      backdropTop: { type: "vec3", value: [...mood.backdropTop] },
      backdropHorizon: { type: "vec3", value: [...mood.backdropHorizon] },
      floorColor: { type: "vec3", value: [...mood.floorColor] },
      accentTint: { type: "vec3", value: [...mood.accentTint] },
      studioParams: { type: "vec4", value: [mood.wetness, 0.0, 0.0, 0.0] }
    }
  });
}

function makeCarbonMap(
  size: number,
  colorSpace: "srgb" | "linear",
  paint: (ctx: CanvasRenderingContext2D, size: number) => void,
  fallbackRgba: readonly [number, number, number, number]
): AuraTextureRef {
  if (typeof document === "undefined") {
    const data = new Uint8Array(16 * 16 * 4);
    for (let i = 0; i < data.length; i += 4) {
      data[i] = fallbackRgba[0];
      data[i + 1] = fallbackRgba[1];
      data[i + 2] = fallbackRgba[2];
      data[i + 3] = fallbackRgba[3];
    }
    return texture.data({ data, width: 16, height: 16, colorSpace });
  }
  const c = document.createElement("canvas");
  c.width = size;
  c.height = size;
  const ctx = c.getContext("2d");
  if (ctx) paint(ctx, size);
  const t = texture.canvas({ canvas: c, colorSpace, flipY: false });
  t.wrapS = "repeat";
  t.wrapT = "repeat";
  return t;
}

/** Aura3D 6.4.1 AF-NTC Neural PBR woven 2x2 twill carbon composite material for trim & studio finish plinth. */
export function createCarbonNeuralPbrMaterial(): { readonly material: AuraMaterialSpec; readonly albedoTexture: AuraTextureRef } {
  const albedo = makeCarbonMap(128, "srgb", (ctx, s) => {
    ctx.fillStyle = "#171b22";
    ctx.fillRect(0, 0, s, s);
    const step = 8;
    for (let y = 0; y < s; y += step) {
      for (let x = 0; x < s; x += step) {
        const diag = ((x / step) + (y / step)) & 3;
        const bright = diag < 2;
        ctx.fillStyle = bright ? "#262d38" : "#12161c";
        ctx.fillRect(x, y, step - 1, step - 1);
      }
    }
  }, [28, 33, 42, 255]);

  const normal = makeCarbonMap(128, "linear", (ctx, s) => {
    ctx.fillStyle = "rgb(128,128,255)";
    ctx.fillRect(0, 0, s, s);
    const step = 8;
    for (let y = 0; y < s; y += step) {
      for (let x = 0; x < s; x += step) {
        const diag = ((x / step) + (y / step)) & 3;
        ctx.fillStyle = diag < 2 ? "rgb(142,134,250)" : "rgb(114,122,250)";
        ctx.fillRect(x, y, step - 1, step - 1);
      }
    }
  }, [128, 128, 255, 255]);

  const roughnessMap = makeCarbonMap(128, "linear", (ctx, s) => {
    ctx.fillStyle = "rgb(82,82,82)";
    ctx.fillRect(0, 0, s, s);
    const step = 8;
    for (let y = 0; y < s; y += step) {
      for (let x = 0; x < s; x += step) {
        const diag = ((x / step) + (y / step)) & 3;
        const v = diag < 2 ? 64 : 96;
        ctx.fillStyle = `rgb(${v},${v},${v})`;
        ctx.fillRect(x, y, step - 1, step - 1);
      }
    }
  }, [82, 82, 82, 255]);

  const neuralSpec = material.neuralPBR({
    asset: "vesper-carbon-twill.afntc",
    aniso: 8,
    scale: [4, 4],
    fallback: { texture: albedo, normal, roughnessMap }
  });

  return {
    albedoTexture: albedo,
    material: {
      ...material.pbr({
        color: "#2a313d",
        roughness: 0.34,
        metalness: 0.24,
        clearcoat: 0.65,
        clearcoatRoughness: 0.14,
        envMapIntensity: 0.72,
        texture: neuralSpec.texture,
        normal: neuralSpec.normal,
        roughnessMap: neuralSpec.roughnessMap,
        textureAnisotropy: neuralSpec.textureAnisotropy
      }),
      userData: neuralSpec.userData
    }
  };
}
