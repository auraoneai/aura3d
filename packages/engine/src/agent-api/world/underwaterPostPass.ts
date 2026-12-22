/**
 * `effects.underwater` optical post pass for the engine post chain (WebGL2 and WebGPU from one GLSL source; the
 * WebGPU chain draws the WGSL the post translator generates from it).
 *
 * The pass runs at the linear-HDR `before-tonemap` anchor with colour + linear depth inputs. Per pixel it
 * reconstructs the world point from the view-space depth and the camera basis, then applies (only where the pixel is
 * submerged): Beer-Lambert RGB absorption by view distance toward an in-scatter colour, chromatic seabed caustics,
 * the wave-broken Snell's window with total internal reflection outside the critical cone, view-ray volumetric
 * sunbeams, the split-waterline meniscus band when the waterline crosses the lens, and the dive-entry lens shock.
 *
 * `u_uwActive` is 0 whenever the camera is above the water and clear of the waterline: the pass then copies its
 * input unchanged, so the node is safe to leave in a scene the camera only sometimes dives into. The per-frame
 * values come from {@link createUnderwaterPostDriver}.
 */

import type { AuraCustomPostPass } from "../../contracts/post.js";
import { postEffectBuilders } from "../nodes/effects.post.js";
import type { AuraVec3 } from "../nodes/types.js";
import type { AuraPostDriver, AuraPostDriverFrame, AuraPostDriverUniforms } from "../post/postDriver.js";

/** GLSL body of the underwater post pass (custom-pass prelude supplies u_color, u_depthLinear, u_time, v_uv, outColor). */
export const UNDERWATER_POST_PASS_GLSL = /* glsl */ `
uniform float u_uwActive;
uniform vec3 u_uwCamPos;
uniform vec3 u_uwCamForward;
uniform vec3 u_uwCamRight;
uniform vec3 u_uwCamUp;
uniform vec4 u_uwProj;
uniform vec3 u_uwSunDir;
uniform vec3 u_uwSunColor;
uniform vec3 u_uwSkyZenith;
uniform vec3 u_uwSkyHorizon;
uniform vec3 u_uwAbsorption;
uniform vec3 u_uwScatter;
uniform vec4 u_uwWaterline;
uniform vec4 u_uwFlags;
uniform vec4 u_uwCaustic;
uniform vec4 u_uwShock;

vec3 uwWaveNormal(vec2 xz, float t) {
  float dx = 0.09 * cos(xz.x * 1.15 + xz.y * 0.65 + t * 1.8) - 0.06 * sin(xz.x * 2.4 - xz.y * 1.9 - t * 2.3);
  float dz = 0.08 * cos(xz.y * 1.3 - xz.x * 0.55 - t * 1.5) + 0.05 * sin(xz.x * 2.1 + xz.y * 2.6 + t * 2.7);
  return normalize(vec3(-dx, 1.0, -dz));
}

float uwCausticPattern(vec2 p, float t) {
  float a = cos(p.x * 2.1 + p.y * 1.45 + t * 1.35);
  float b = cos(-p.x * 1.7 + p.y * 2.35 - t * 1.12);
  float c = cos((p.x + p.y) * 3.4 - t * 1.85);
  float d = cos((p.x - p.y) * 2.9 + t * 1.62);
  float curv = 0.34 * a + 0.31 * b + 0.21 * c + 0.14 * d;
  float focus = 1.0 / max(0.28, 1.0 - 0.62 * curv);
  return pow(max(0.0, focus - 0.72), 1.65);
}

float uwCausticChannel(vec3 worldPos, float depth, vec3 sunDir, float ior, float t) {
  float sinAir = sqrt(max(0.0, 1.0 - sunDir.y * sunDir.y));
  float sinW = sinAir / ior;
  float cosW = sqrt(max(0.05, 1.0 - sinW * sinW));
  vec2 s = (worldPos.xz + (sunDir.xz / ior) * (depth / cosW)) / 2.4;
  return uwCausticPattern(s, t);
}

vec3 uwCaustics(vec3 worldPos, float waterH, vec3 sunDir, float t, float dispersion) {
  float depth = waterH - worldPos.y;
  if (depth <= 0.0 || sunDir.y <= 0.02) {
    return vec3(0.0);
  }
  float fade = exp(-depth * 0.14) * smoothstep(0.0, 0.25, depth) * sunDir.y;
  float r = uwCausticChannel(worldPos, depth, sunDir, 1.333 - 0.002 * dispersion, t);
  float g = uwCausticChannel(worldPos, depth, sunDir, 1.333, t);
  float b = uwCausticChannel(worldPos, depth, sunDir, 1.333 + 0.005 * dispersion, t);
  return vec3(r, g, b) * fade;
}

void main() {
  if (u_uwActive < 0.5) {
    outColor = texture(u_color, v_uv);
    return;
  }
  float waterH = u_uwWaterline.x;
  float submersion = clamp(u_uwWaterline.y, 0.0, 1.0);
  float lineY = u_uwWaterline.z;
  float meniscusWidth = max(u_uwWaterline.w, 0.004);
  bool splitOn = u_uwFlags.y > 0.5 && submersion > 0.01 && submersion < 0.99;

  float centeredU = v_uv.x - 0.5;
  float ripple = splitOn ? (0.0045 * sin(centeredU * 14.0 + u_time * 2.8) + 0.0022 * cos(centeredU * 27.0 - u_time * 4.1)) : 0.0;
  float distToLine = v_uv.y - (lineY + ripple);
  float halfBand = meniscusWidth * 0.5;
  float submergedMask = splitOn ? (1.0 - smoothstep(-halfBand, halfBand, distToLine)) : step(0.5, submersion);
  float meniscusBand = splitOn ? exp(-pow(distToLine / max(halfBand, 0.0001), 2.0) * 1.45) : 0.0;

  vec2 uv = v_uv;
  if (splitOn) {
    uv.y = clamp(uv.y - sign(distToLine) * meniscusBand * meniscusWidth * 0.65, 0.0, 1.0);
  }

  vec2 radial = uv - vec2(0.5);
  float radialDist = length(radial);
  vec2 waveOff = vec2(sin(uv.y * 36.0 + u_time * 1.8), cos(uv.x * 32.0 - u_time * 1.5)) * 0.0028 * submergedMask;
  float chroma = u_uwShock.z * radialDist * submergedMask;
  vec2 rUv = clamp(uv + waveOff + radial * chroma, vec2(0.0), vec2(1.0));
  vec2 gUv = clamp(uv + waveOff, vec2(0.0), vec2(1.0));
  vec2 bUv = clamp(uv + waveOff - radial * chroma, vec2(0.0), vec2(1.0));
  vec4 base = texture(u_color, gUv);
  vec3 sceneCol = vec3(texture(u_color, rUv).r, base.g, texture(u_color, bUv).b);

  float far = max(u_uwProj.w, 1.0);
  float viewZ = texture(u_depthLinear, gUv).r;
  if (!(viewZ > 0.0) || viewZ > far) {
    viewZ = far;
  }
  vec2 ndc = uv * 2.0 - vec2(1.0);
  vec3 ray = u_uwCamForward + u_uwCamRight * (ndc.x * u_uwProj.x) + u_uwCamUp * (ndc.y * u_uwProj.y);
  vec3 rayDir = normalize(ray);
  vec3 worldPos = u_uwCamPos + ray * viewZ;
  float viewDist = viewZ * length(ray);
  vec3 sunDir = normalize(u_uwSunDir);

  float turbidity = clamp(u_uwCaustic.z, 0.0, 1.0);
  float clarity = max(u_uwCaustic.w, 0.15);
  vec3 effAbs = (max(u_uwAbsorption, vec3(0.0)) + vec3(0.45, 0.85, 1.1) * turbidity) / clarity;
  vec3 transmittance = exp(-effAbs * min(viewDist, 400.0));

  // Caustics refocus the sunlight a surface reflects, so they scale the lit colour: a dark or distant surface stays dark.
  vec3 underwaterCol = sceneCol * (vec3(1.0) + uwCaustics(worldPos, waterH, sunDir, u_time, u_uwCaustic.x) * u_uwSunColor * u_uwFlags.w * 0.85);
  vec3 deepScatter = u_uwScatter * (0.28 + 0.72 * max(sunDir.y, 0.05));
  underwaterCol = underwaterCol * transmittance + deepScatter * (vec3(1.0) - transmittance);

  if (u_uwFlags.x > 0.5 && rayDir.y > 0.01 && u_uwCamPos.y < waterH) {
    float tSurf = (waterH - u_uwCamPos.y) / max(rayDir.y, 0.01);
    if (tSurf > 0.0 && tSurf < viewDist) {
      vec3 hitPos = u_uwCamPos + rayDir * tSurf;
      vec3 wNorm = uwWaveNormal(hitPos.xz, u_time);
      float cosI = clamp(dot(rayDir, wNorm), 0.0, 1.0);
      float sinT2 = 1.776889 * max(0.0, 1.0 - cosI * cosI);
      vec3 surfTrans = exp(-effAbs * min(tSurf, 400.0));
      if (sinT2 < 1.0) {
        float cosT = sqrt(max(0.0, 1.0 - sinT2));
        float rs = (1.333 * cosI - cosT) / max(0.0001, 1.333 * cosI + cosT);
        float rp = (1.333 * cosT - cosI) / max(0.0001, 1.333 * cosT + cosI);
        float fresnel = clamp(0.5 * (rs * rs + rp * rp), 0.0, 1.0);
        vec3 skyGrad = mix(u_uwSkyHorizon, u_uwSkyZenith, clamp(cosT, 0.0, 1.0));
        float sunDisc = pow(max(dot(rayDir, sunDir), 0.0), 48.0);
        vec3 snellSky = (skyGrad + u_uwSunColor * sunDisc * 1.8) * (1.0 - fresnel);
        vec3 tirMirror = deepScatter * 1.15 * fresnel;
        underwaterCol = mix(deepScatter, snellSky + tirMirror, surfTrans);
      } else {
        underwaterCol = mix(underwaterCol, deepScatter * 0.88, surfTrans * 0.72);
      }
    }
  }

  float godRayStrength = max(u_uwFlags.z, 0.0);
  if (godRayStrength > 0.001 && sunDir.y > 0.02) {
    float marchDist = min(viewDist, max(u_uwCaustic.y, 4.0));
    float stepLen = marchDist / 12.0;
    float cosTheta = clamp(dot(rayDir, sunDir), -1.0, 1.0);
    float phase = 0.5775 / (12.56637 * pow(max(0.05, 1.4225 - 1.3 * cosTheta), 1.5));
    // Single scattering: each step adds the light its own water scatters (1 - exp(-extinction * step)), so a long clear
    // view ray converges to the scatter colour instead of growing with the march distance.
    vec3 stepScatter = vec3(1.0) - exp(-effAbs * stepLen);
    vec3 shafts = vec3(0.0);
    for (int i = 0; i < 12; i++) {
      float s = (float(i) + 0.5) * stepLen;
      vec3 sp = u_uwCamPos + rayDir * s;
      if (sp.y < waterH) {
        float d = waterH - sp.y;
        vec3 att = exp(-effAbs * (s + d / max(sunDir.y, 0.15)));
        vec2 cUv = (sp.xz + sunDir.xz * (d / max(sunDir.y, 0.15))) / 3.2;
        shafts += att * stepScatter * uwCausticPattern(cUv, u_time);
      }
    }
    underwaterCol += shafts * u_uwScatter * u_uwSunColor * godRayStrength * (0.35 + 1.45 * phase);
  }

  float contrastDip = clamp(u_uwShock.x, 0.0, 0.55);
  float radialBloom = max(u_uwShock.y, 0.0);
  float bubbleBurst = clamp(u_uwShock.w, 0.0, 1.0);
  if (contrastDip > 0.001 || radialBloom > 0.001 || bubbleBurst > 0.001) {
    vec3 luma = vec3(dot(underwaterCol, vec3(0.2126, 0.7152, 0.0722)));
    underwaterCol = mix(underwaterCol, luma * 0.78 + deepScatter * 0.22, contrastDip);
    float bloomMask = exp(-radialDist * 2.6) * radialBloom;
    underwaterCol += (u_uwSunColor * 0.35 + u_uwScatter * 0.65) * bloomMask * 0.45;
    float bubbleRing = smoothstep(0.18, 0.46, radialDist) * (1.0 - smoothstep(0.46, 0.74, radialDist));
    float sparkle = pow(0.5 + 0.5 * sin(uv.x * 90.0 + u_time * 9.0) * cos(uv.y * 84.0 - u_time * 11.0), 4.0);
    underwaterCol += vec3(0.82, 0.95, 1.0) * bubbleRing * sparkle * bubbleBurst * 0.65;
  }

  vec3 finalCol = mix(sceneCol, underwaterCol, submergedMask);
  finalCol = mix(finalCol, mix(u_uwSkyHorizon, vec3(0.88, 0.98, 1.0), 0.55), meniscusBand * 0.55);
  outColor = vec4(finalCol, base.a);
}
`;

/** Optical parameters of the pass (from the resolved `effects.underwater` spec plus the lighting options). */
export interface UnderwaterPostParams {
  readonly absorption: AuraVec3;
  readonly scatterColor: AuraVec3;
  readonly sunDirection: AuraVec3;
  readonly sunColor: AuraVec3;
  readonly skyZenithColor: AuraVec3;
  readonly skyHorizonColor: AuraVec3;
  readonly causticStrength: number;
  readonly causticDispersion: number;
  readonly volumetricPlaneDepth: number;
  readonly godRays: number;
  readonly snellsWindow: boolean;
  readonly splitLens: boolean;
  readonly turbidity: number;
  readonly clarity: number;
  readonly meniscusThicknessUv: number;
}

/** The pass's uniforms with the pass inactive (identity copy). */
export function underwaterIdleUniforms(params: UnderwaterPostParams): Record<string, number | readonly number[]> {
  return {
    u_uwActive: 0,
    u_uwCamPos: [0, 0, 0],
    u_uwCamForward: [0, 0, -1],
    u_uwCamRight: [1, 0, 0],
    u_uwCamUp: [0, 1, 0],
    u_uwProj: [0.7, 0.41, 0.1, 1000],
    u_uwSunDir: [...params.sunDirection],
    u_uwSunColor: [...params.sunColor],
    u_uwSkyZenith: [...params.skyZenithColor],
    u_uwSkyHorizon: [...params.skyHorizonColor],
    u_uwAbsorption: [...params.absorption],
    u_uwScatter: [...params.scatterColor],
    u_uwWaterline: [0, 0, -1, params.meniscusThicknessUv],
    u_uwFlags: [params.snellsWindow ? 1 : 0, params.splitLens ? 1 : 0, params.godRays, params.causticStrength],
    u_uwCaustic: [params.causticDispersion, params.volumetricPlaneDepth, params.turbidity, params.clarity],
    u_uwShock: [0, 0, 0, 0]
  };
}

/** Build the auto-mounted post pass (linear HDR, before tone mapping; reads colour + linear depth). */
export function createUnderwaterPostPass(name: string, params: UnderwaterPostParams): AuraCustomPostPass {
  return postEffectBuilders.shaderPass({
    name,
    order: "before-tonemap",
    glsl: UNDERWATER_POST_PASS_GLSL,
    uniforms: underwaterIdleUniforms(params),
    inputs: ["color", "depth"]
  });
}

/** What the driver needs from the effect handle. */
export interface UnderwaterDriverSource {
  sampleWaterHeight(x: number, z: number, timeSeconds?: number): number;
  evaluateMeniscus(cameraY: number, x: number, z: number, timeSeconds?: number): {
    readonly submersionFraction: number;
    readonly waterlineScreenY: number;
    readonly isSplitLens: boolean;
    readonly meniscusBandWidth: number;
  };
  stepDiveShock(cameraPosition: AuraVec3, dtSeconds: number, verticalVelocityMps?: number, timeSeconds?: number): {
    readonly contrastDip: number;
    readonly radialBloomGlow: number;
    readonly chromaticSplit: number;
    readonly bubbleBurstIntensity: number;
  };
}

/** Lens-scale band above the water within which the pass stays active (the meniscus straddles the lens). */
const STRADDLE_EPSILON = 1e-3;

/**
 * Per-frame driver: samples the water height under the camera, the split-waterline meniscus and the dive-entry shock,
 * and writes camera basis + optics into the pass. Above water (submersion 0, no shock) it returns `u_uwActive = 0`.
 */
export function createUnderwaterPostDriver(passName: string, source: UnderwaterDriverSource, params: UnderwaterPostParams): AuraPostDriver & {
  /** Last uniforms written (tests and diagnostics). */
  readonly last: Readonly<Record<string, number | readonly number[]>> | null;
} {
  let lastY: number | null = null;
  let last: Record<string, number | readonly number[]> | null = null;
  return {
    get last() { return last; },
    update(frame: AuraPostDriverFrame): AuraPostDriverUniforms {
      const camera = frame.camera;
      if (!camera) {
        last = { u_uwActive: 0 };
        return { [passName]: last };
      }
      const [x, y, z] = camera.position;
      const time = Number.isFinite(frame.time) ? frame.time : 0;
      const dt = Number.isFinite(frame.dt) && frame.dt > 0 ? frame.dt : 0;
      const velocityY = lastY !== null && dt > 0 ? (y - lastY) / dt : 0;
      lastY = y;
      const waterH = source.sampleWaterHeight(x, z, time);
      const meniscus = source.evaluateMeniscus(y, x, z, time);
      const shock = source.stepDiveShock([x, y, z], dt, Math.min(-1.2, velocityY), time);
      const shocked = shock.contrastDip > 0 || shock.radialBloomGlow > 0 || shock.bubbleBurstIntensity > 0;
      const active = meniscus.submersionFraction > STRADDLE_EPSILON || shocked;
      if (!active) {
        last = { u_uwActive: 0, u_uwShock: [0, 0, 0, 0] };
        return { [passName]: last };
      }
      const f = normalize(camera.forward);
      const right = normalize(cross(f, camera.up));
      const up = cross(right, f);
      const tanY = Math.tan((Math.max(1, Math.min(179, camera.fovDeg)) * Math.PI) / 360);
      const aspect = frame.aspect !== undefined && frame.aspect > 0 ? frame.aspect : 16 / 9;
      last = {
        u_uwActive: 1,
        u_uwCamPos: [x, y, z],
        u_uwCamForward: f,
        u_uwCamRight: right,
        u_uwCamUp: up,
        u_uwProj: [tanY * aspect, tanY, camera.near, camera.far],
        u_uwWaterline: [waterH, meniscus.submersionFraction, meniscus.waterlineScreenY, meniscus.meniscusBandWidth],
        u_uwFlags: [params.snellsWindow ? 1 : 0, params.splitLens ? 1 : 0, params.godRays, params.causticStrength],
        u_uwShock: [shock.contrastDip, shock.radialBloomGlow, shock.chromaticSplit, shock.bubbleBurstIntensity]
      };
      return { [passName]: last };
    }
  };
}

function normalize(v: readonly number[]): [number, number, number] {
  const l = Math.hypot(v[0]!, v[1]!, v[2]!) || 1;
  return [v[0]! / l, v[1]! / l, v[2]! / l];
}

function cross(a: readonly number[], b: readonly number[]): [number, number, number] {
  const c: [number, number, number] = [a[1]! * b[2]! - a[2]! * b[1]!, a[2]! * b[0]! - a[0]! * b[2]!, a[0]! * b[1]! - a[1]! * b[0]!];
  const l = Math.hypot(c[0], c[1], c[2]);
  return l > 1e-8 ? [c[0] / l, c[1] / l, c[2] / l] : [1, 0, 0];
}
