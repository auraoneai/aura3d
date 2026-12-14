import type { PostPassDescriptor } from "../contracts/post";
import type { Texture } from "../Texture";
import type { CharacterRgb } from "../materials/CharacterSurface";

/** Linear RGB scene buffers. Keep view-dependent terms outside this filter. */
export interface CharacterDiffusionInput {
  readonly width: number;
  readonly height: number;
  readonly diffuse: Float32Array;
  readonly specular: Float32Array;
  /** Positive view depth in metres. */
  readonly depthMeters: Float32Array;
  /** XYZ unit shading normals in a common frame. */
  readonly normals: Float32Array;
  /** Zero for sky, props and other unfiltered surfaces. */
  readonly skinId: Uint32Array;
  /** Magnification at one metre for perspective, or everywhere for orthographic. */
  readonly pixelsPerMeter: number;
  readonly orthographic?: boolean;
  readonly diffusionRadiusMm: CharacterRgb;
  readonly maxRadiusPx?: number;
}

export interface CharacterDiffusionResult {
  readonly linearRgb: Float32Array;
  readonly scratchBytes: number;
  readonly outputBytes: number;
  readonly skinPixels: number;
}

/**
 * Edge-aware, two-pass diffusion for linear frame planes. A contiguous support
 * stops a kernel from jumping over a foreground occluder to the same actor.
 * Use linear depths before presentation, never hardware depth or display RGB.
 */
export function diffuseCharacterFrame(frame: CharacterDiffusionInput): CharacterDiffusionResult {
  const { width, height, diffuse, specular, normals, depthMeters, skinId, pixelsPerMeter, diffusionRadiusMm } = frame;
  const count = width * height;
  const cap = frame.maxRadiusPx ?? 24;
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1 ||
      !Number.isInteger(cap) || cap < 1 || cap > 128 ||
      !Number.isFinite(pixelsPerMeter) || pixelsPerMeter <= 0 ||
      diffusionRadiusMm.length !== 3 || !diffusionRadiusMm.every(r => Number.isFinite(r) && r > 0) ||
      diffuse.length !== count * 3 || specular.length !== count * 3 || normals.length !== count * 3 ||
      depthMeters.length !== count || skinId.length !== count) {
    throw new RangeError("Invalid character diffusion dimensions, scale or guides");
  }
  let skinPixels = 0;
  for (let i = 0; i < count; i++) {
    if (!skinId[i]) continue;
    const n = 3 * i;
    const len = Math.hypot(normals[n]!, normals[n + 1]!, normals[n + 2]!);
    if (!Number.isFinite(depthMeters[i]) || depthMeters[i]! <= 0 || !Number.isFinite(len) || Math.abs(len - 1) > 0.01) {
      throw new RangeError(`Invalid character diffusion depth or normal at pixel ${i}`);
    }
    skinPixels++;
  }
  const result = new Float32Array(count * 3);
  const scratch = new Float32Array(skinPixels ? count * 3 : 0);
  function pass(source: Float32Array, output: Float32Array, vertical: boolean): void {
    const step = vertical ? width : 1;
    const span = vertical ? height : width;
    for (let i = 0; i < count; i++) {
      if (!skinId[i]) continue;
      const d = depthMeters[i]!;
      const coord = vertical ? Math.floor(i / width) : i % width;
      const pxPerMm = pixelsPerMeter * 0.001 / (frame.orthographic ? 1 : d);
      const center = 3 * i;
      for (let c = 0; c < 3; c++) {
        const mm = diffusionRadiusMm[c]!;
        const sigma = Math.max(0.0001, mm * pxPerMm);
        const radius = Math.min(cap, Math.ceil(3 * sigma));
        let sum = source[center + c]!, weights = 1;
        for (let sign = -1; sign <= 1; sign += 2) {
          for (let j = 1; j <= radius; j++) {
            const x = coord + j * sign;
            if (x < 0 || x >= span) break;
            const k = i + j * step * sign;
            if (skinId[k] !== skinId[i]) break;
            const dz = (depthMeters[k]! - d) * 1000 / mm;
            if (Math.abs(dz) > 3) break;
            const p = 3 * k;
            const nDot = normals[p]! * normals[center]! + normals[p + 1]! * normals[center + 1]! + normals[p + 2]! * normals[center + 2]!;
            if (nDot <= 0) break;
            const w = Math.exp(-0.5 * ((j / sigma) ** 2 + dz * dz)) * Math.min(1, nDot) ** 8;
            sum += source[p + c]! * w;
            weights += w;
          }
        }
        output[center + c] = sum / weights;
      }
    }
  }
  if (skinPixels) {
    pass(diffuse, scratch, false);
    pass(scratch, result, true);
  }
  for (let i = 0; i < result.length; i++) {
    result[i] = (skinId[Math.floor(i / 3)] ? result[i]! : diffuse[i]!) + specular[i]!;
  }
  return { linearRgb: result, scratchBytes: scratch.byteLength, outputBytes: result.byteLength, skinPixels };
}

/** Same-frame linear HDR MRT planes at the raster resolution. ID 0 excludes a pixel. */
export interface CharacterDiffusionPlanes {
  /** Diffuse RGB (without specular) and an exact integer skin ID in alpha, 0..2048. */
  readonly diffuseId: Texture;
  /** Unit XYZ normal and positive linear view depth in metres. */
  readonly normalDepth: Texture;
  readonly pixelsPerMeter: number;
  readonly orthographic?: boolean;
  readonly diffusionRadiusMm: CharacterRgb;
  readonly maxRadiusPx?: number;
}

function characterFilter(vertical: boolean): string {
  const input = vertical ? "u_horizontal" : "u_diffuseId";
  return /* glsl */ `
uniform sampler2D u_diffuseId;
uniform sampler2D u_normalDepth;
${vertical ? "uniform sampler2D u_horizontal;" : ""}
uniform vec3 u_radiusMm;
uniform float u_pixelScale;
uniform float u_ortho;
uniform float u_cap;
void main() {
  ivec2 sizePx = textureSize(u_color, 0);
  ivec2 p = ivec2(v_uv * vec2(sizePx));
  vec4 original = texelFetch(u_color, p, 0);
  vec4 skin = texelFetch(u_diffuseId, p, 0);
  vec4 guide = texelFetch(u_normalDepth, p, 0);
  if (skin.a <= 0.0 || guide.w <= 0.0) {
    outColor = original;
    return;
  }
  vec3 sigma = max(vec3(0.0001), u_radiusMm * (u_pixelScale / mix(guide.w, 1.0, u_ortho)));
  vec3 support = ceil(3.0 * sigma);
  float cap = min(u_cap, max(max(support.x, support.y), support.z));
  vec3 total = texelFetch(${input}, p, 0).rgb;
  vec3 weights = vec3(1.0);
  for (int side = -1; side <= 1; side += 2) {
    vec3 activeChannels = vec3(1.0);
    for (int j = 1; j <= 128; j++) {
      if (float(j) > cap) break;
      ivec2 q = p + ivec2(${vertical ? "0, side * j" : "side * j, 0"});
      if (q.x < 0 || q.x >= sizePx.x || q.y < 0 || q.y >= sizePx.y) break;
      if (texelFetch(u_diffuseId, q, 0).a != skin.a) break;
      vec4 tap = texelFetch(u_normalDepth, q, 0);
      float cosine = dot(guide.xyz, tap.xyz);
      if (cosine <= 0.0 || tap.w <= 0.0) break;
      vec3 dz = vec3((tap.w - guide.w) * 1000.0) / u_radiusMm;
      activeChannels *= step(abs(dz), vec3(3.0)) * step(vec3(float(j)), support);
      if (dot(activeChannels, vec3(1.0)) == 0.0) break;
      vec3 dx = vec3(float(j)) / sigma;
      vec3 w = activeChannels * exp(-0.5 * (dx * dx + dz * dz)) * pow(min(1.0, cosine), 8.0);
      total += texelFetch(${input}, q, 0).rgb * w;
      weights += w;
    }
  }
  outColor = vec4(${vertical ? "original.rgb - skin.rgb + " : ""}total / weights, original.a);
}`;
}

/**
 * Append to pipeline.customPasses ahead of temporal filtering. Borrowed guide
 * textures must be refreshed by the caller for each view. Saving the horizontal
 * pass without swapping keeps the unblurred specular and alpha in u_color.
 */
export function createCharacterDiffusionPasses(planes: CharacterDiffusionPlanes): readonly PostPassDescriptor[] {
  const { diffuseId, normalDepth, pixelsPerMeter, diffusionRadiusMm, maxRadiusPx = 24 } = planes;
  if (diffuseId === normalDepth || diffuseId.width !== normalDepth.width || diffuseId.height !== normalDepth.height ||
      [diffuseId, normalDepth].some(t => t.disposed || t.dimension !== "2d" || t.format !== "rgba16f" || t.colorSpace !== "linear") ||
      !Number.isFinite(pixelsPerMeter) || pixelsPerMeter <= 0 || !Number.isInteger(maxRadiusPx) || maxRadiusPx < 1 || maxRadiusPx > 128 ||
      diffusionRadiusMm.length !== 3 || !diffusionRadiusMm.every(v => Number.isFinite(v) && v > 0)) {
    throw new RangeError("Character diffusion needs distinct matching linear RGBA16F guides, positive radii and valid scale");
  }
  const key = "prd03.characterDiffuseX";
  const shared: Omit<PostPassDescriptor, "id" | "fragment"> = {
    owner: "prd03", flag: "A3D_QR_POST", insertAt: "before-taa", space: "linear-hdr", inputs: ["color"], gpuOnly: true,
    enabled: frame => frame.width === diffuseId.width && frame.height === diffuseId.height && !diffuseId.disposed && !normalDepth.disposed,
    textures: () => ({ u_diffuseId: diffuseId, u_normalDepth: normalDepth }),
    uniforms: () => ({ u_radiusMm: diffusionRadiusMm, u_pixelScale: pixelsPerMeter * 0.001, u_ortho: planes.orthographic ? 1 : 0, u_cap: maxRadiusPx })
  };
  return [
    { ...shared, id: key, fragment: { glsl: characterFilter(false) }, saveAs: key, swap: false },
    { ...shared, id: "prd03.characterDiffuseY", fragment: { glsl: characterFilter(true) }, reads: { u_horizontal: key } }
  ];
}
