/**
 * WP-10 Living Worlds — Runtime glTF AnimationClip → Vertex Animation Texture (VAT)
 * baker (RGBA16F / RGBA32F), dual WGSL + GLSL ES 3.00 1-draw-call instanced crowd
 * shader with per-instance clip & phase blending (`idle` / `cheer` / `wave`), and
 * animated hemi-octahedral impostor far-LOD for 10k–100k stadium spectators.
 *
 * Zero external asset downloads, zero top-level side effects, zero Three.js.
 */
import type { PortableShaderBinding, ShaderSources } from "../../RenderDevice.js";
import { ZERO_TO_ONE_PROJECTION_WGSL, rasterClipDepthWgsl } from "../../webgpu/ProjectionClip.js";

// ------------------------------------------------------------ Shared Math --

const TAU = Math.PI * 2;
const CROWD_MAX_CLIPS = 8;

export const CROWD_MAX_COUNT = 100_000;

export type CrowdVec3 = readonly [number, number, number];
export type CrowdRgb = readonly [number, number, number];
export type VatTextureFormat = "rgba16f" | "rgba32f";
export type CrowdRenderMode = "vat" | "octahedral-impostor" | "hybrid";
export type CrowdStandardClipName = "idle" | "cheer" | "wave" | "clap" | "jump";

export const CROWD_STANDARD_CLIPS: readonly CrowdStandardClipName[] = [
  "idle",
  "cheer",
  "wave",
  "clap",
  "jump"
] as const;

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function mulberry32(seed: number): () => number {
  let s = (seed | 0) ^ 0x6d2b79f5;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ===========================================================================
// 1. IEEE-754 HALF-FLOAT (BINARY16) ENCODER / DECODER FOR RGBA16F VAT
// ===========================================================================

const f32ViewBuf = new Float32Array(1);
const u32ViewBuf = new Uint32Array(f32ViewBuf.buffer);

/**
 * Encode a 32-bit float into an IEEE-754 binary16 (half-float) 16-bit unsigned integer
 * with round-to-nearest-even rounding and subnormal/infinity clamping.
 */
export function float32ToFloat16(value: number): number {
  if (!Number.isFinite(value)) {
    if (Number.isNaN(value)) return 0x7e00;
    return value < 0 ? 0xfc00 : 0x7c00;
  }
  f32ViewBuf[0] = value;
  const bits = u32ViewBuf[0]!;
  const sign = (bits >>> 16) & 0x8000;
  const exp = (bits >>> 23) & 0xff;
  const mant = bits & 0x7fffff;

  if (exp === 0) return sign;
  if (exp === 255) return sign | 0x7c00 | (mant !== 0 ? 0x0200 : 0);

  const unbiased = exp - 127;
  if (unbiased > 15) {
    // Saturate to max finite half (65504) to prevent GPU NaN/Inf artifacts in VATs.
    return sign | 0x7bff;
  }
  if (unbiased < -14) {
    // Subnormal half range [-24 .. -15].
    const shift = -14 - unbiased;
    if (shift > 10) return sign;
    const fullMant = 0x800000 | mant;
    const sub = fullMant >>> (shift + 13);
    const roundBit = (fullMant >>> (shift + 12)) & 1;
    return sign | (sub + roundBit);
  }

  const halfExp = (unbiased + 15) << 10;
  const halfMant = mant >>> 13;
  const roundBit = (mant >>> 12) & 1;
  const sticky = (mant & 0xfff) !== 0 ? 1 : 0;
  const rounded = halfMant + (roundBit & (sticky | (halfMant & 1)));
  return sign | (halfExp + rounded);
}

/** Decode an IEEE-754 binary16 (half-float) 16-bit unsigned integer back to JS number. */
export function float16ToFloat32(half: number): number {
  const h = half & 0xffff;
  const sign = (h & 0x8000) !== 0 ? -1 : 1;
  const exp = (h >>> 10) & 0x1f;
  const mant = h & 0x03ff;

  if (exp === 0) {
    if (mant === 0) return sign * 0;
    return sign * (mant / 1024) * 2 ** -14;
  }
  if (exp === 31) {
    return mant === 0 ? sign * Infinity : NaN;
  }
  return sign * (1 + mant / 1024) * 2 ** (exp - 15);
}

// ===========================================================================
// 2. RUNTIME glTF AnimationClip → VERTEX ANIMATION TEXTURE (VAT) BAKER
// ===========================================================================

export interface VatMorphTarget {
  readonly name?: string;
  readonly positionDeltas: Float32Array;
  readonly normalDeltas?: Float32Array;
}

export interface VatMeshInput {
  /** Base bind-pose vertex positions (`3 * vertexCount`). */
  readonly positions: Float32Array;
  /** Optional bind-pose unit normals (`3 * vertexCount`). Auto-computed if omitted. */
  readonly normals?: Float32Array;
  /** Optional UV coordinates (`2 * vertexCount`). */
  readonly uvs?: Float32Array;
  /** Optional triangle indices. */
  readonly indices?: Uint16Array | Uint32Array;
  /** Optional skin joint indices (`4 * vertexCount`) for LBS evaluation during baking. */
  readonly skinIndices?: Uint8Array | Uint16Array | Float32Array;
  /** Optional skin joint weights (`4 * vertexCount`) for LBS evaluation during baking. */
  readonly skinWeights?: Float32Array;
  /** Optional morph target delta sets. */
  readonly morphTargets?: readonly VatMorphTarget[];
}

export interface VatClipTrack {
  /** Track property path: `"translation" | "rotation" | "scale" | "weights"` or dot-path e.g. `"root.position"`. */
  readonly property: string;
  readonly times: readonly number[] | Float32Array;
  readonly values: readonly number[] | Float32Array;
  readonly stride?: number;
}

/**
 * Runtime glTF / Aura3D `AnimationClip`-compatible descriptor consumed by `bakeVertexAnimationTexture`.
 */
export interface VatAnimationClipInput {
  readonly name: string;
  readonly duration: number;
  readonly loop?: boolean;
  /** Optional glTF/Aura3D keyframe tracks (translation, rotation quaternion, scale, morph weights). */
  readonly tracks?: readonly VatClipTrack[];
  /** Optional per-frame column-major 4×4 skinning joint matrices `(timeSec) => Float32Array(jointCount * 16)`. */
  readonly sampleJointMatrices?: (timeSeconds: number) => Float32Array;
  /** Optional direct vertex deformation sampler for custom procedural/morph/skeleton clips. */
  readonly sampleVertex?: (
    vertexIndex: number,
    timeSeconds: number,
    bindPosition: CrowdVec3,
    bindNormal: CrowdVec3,
    outPos: [number, number, number],
    outNorm: [number, number, number]
  ) => void;
}

export interface VatBakeOptions {
  /** Sample frame rate in frames per second (default `30`). */
  readonly fps?: number;
  /** Packed texture channel format: `"rgba16f"` (default) or `"rgba32f"`. */
  readonly format?: VatTextureFormat;
  /** Maximum VAT texture width in texels (default `4096`). */
  readonly maxTextureWidth?: number;
}

export interface VatClipRange {
  readonly name: string;
  readonly index: number;
  readonly startFrame: number;
  readonly frameCount: number;
  readonly duration: number;
  readonly fps: number;
  readonly loop: boolean;
}

export interface BakedVatAtlas {
  readonly format: VatTextureFormat;
  readonly vertexCount: number;
  readonly width: number;
  readonly height: number;
  readonly vertexRowsPerFrame: number;
  readonly totalFrames: number;
  readonly fps: number;
  readonly clips: readonly VatClipRange[];
  /** Packed `[startFrame, frameCount, duration, loop]` × `8` (`Float32Array(32)`) for GPU `u_clipRanges`. */
  readonly clipRangesUniform: Float32Array;
  /** RGBA16F (`Uint16Array`) or RGBA32F (`Float32Array`) position texture (`width * height * 4`). */
  readonly positionData: Uint16Array | Float32Array;
  /** RGBA16F (`Uint16Array`) or RGBA32F (`Float32Array`) normal texture (`width * height * 4`). */
  readonly normalData: Uint16Array | Float32Array;
  readonly boundsMin: CrowdVec3;
  readonly boundsMax: CrowdVec3;
}

export interface VatVertexSample {
  readonly position: CrowdVec3;
  readonly normal: CrowdVec3;
}

function normalize3(x: number, y: number, z: number): [number, number, number] {
  const len = Math.hypot(x, y, z);
  if (len < 1e-8) return [0, 1, 0];
  return [x / len, y / len, z / len];
}

function computeDefaultNormals(positions: Float32Array, indices?: Uint16Array | Uint32Array): Float32Array {
  const vertexCount = positions.length / 3;
  const out = new Float32Array(positions.length);
  if (indices && indices.length >= 3) {
    for (let i = 0; i < indices.length; i += 3) {
      const a = indices[i]! * 3;
      const b = indices[i + 1]! * 3;
      const c = indices[i + 2]! * 3;
      const abx = positions[b]! - positions[a]!;
      const aby = positions[b + 1]! - positions[a + 1]!;
      const abz = positions[b + 2]! - positions[a + 2]!;
      const acx = positions[c]! - positions[a]!;
      const acy = positions[c + 1]! - positions[a + 1]!;
      const acz = positions[c + 2]! - positions[a + 2]!;
      const nx = aby * acz - abz * acy;
      const ny = abz * acx - abx * acz;
      const nz = abx * acy - aby * acx;
      out[a] = out[a]! + nx; out[a + 1] = out[a + 1]! + ny; out[a + 2] = out[a + 2]! + nz;
      out[b] = out[b]! + nx; out[b + 1] = out[b + 1]! + ny; out[b + 2] = out[b + 2]! + nz;
      out[c] = out[c]! + nx; out[c + 1] = out[c + 1]! + ny; out[c + 2] = out[c + 2]! + nz;
    }
  }
  for (let v = 0; v < vertexCount; v += 1) {
    const v3 = v * 3;
    const [nx, ny, nz] = normalize3(out[v3]!, out[v3 + 1]!, out[v3 + 2]!);
    out[v3] = nx;
    out[v3 + 1] = ny;
    out[v3 + 2] = nz;
  }
  return out;
}

function sampleTrackLinear(track: VatClipTrack, timeSec: number, defaultStride: number): number[] {
  const times = track.times;
  const values = track.values;
  const n = times.length;
  const stride = track.stride ?? (n > 0 ? Math.max(1, Math.round(values.length / n)) : defaultStride);
  const out = new Array<number>(stride).fill(0);
  if (n === 0 || values.length < stride) return out;
  if (n === 1 || timeSec <= times[0]!) {
    for (let k = 0; k < stride; k += 1) out[k] = values[k]!;
    return out;
  }
  if (timeSec >= times[n - 1]!) {
    const base = (n - 1) * stride;
    for (let k = 0; k < stride; k += 1) out[k] = values[base + k]!;
    return out;
  }
  let lo = 0;
  let hi = n - 1;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >>> 1;
    if (times[mid]! <= timeSec) lo = mid;
    else hi = mid;
  }
  const t0 = times[lo]!;
  const t1 = times[hi]!;
  const alpha = t1 > t0 ? clamp((timeSec - t0) / (t1 - t0), 0, 1) : 0;
  const b0 = lo * stride;
  const b1 = hi * stride;
  for (let k = 0; k < stride; k += 1) {
    const v0 = values[b0 + k]!;
    const v1 = values[b1 + k]!;
    out[k] = v0 + (v1 - v0) * alpha;
  }
  return out;
}

function applyQuaternionVec3(q: readonly number[], v: readonly [number, number, number]): [number, number, number] {
  const qLen = Math.hypot(q[0] ?? 0, q[1] ?? 0, q[2] ?? 0, q[3] ?? 1);
  const qx = qLen > 1e-8 ? (q[0] ?? 0) / qLen : 0;
  const qy = qLen > 1e-8 ? (q[1] ?? 0) / qLen : 0;
  const qz = qLen > 1e-8 ? (q[2] ?? 0) / qLen : 0;
  const qw = qLen > 1e-8 ? (q[3] ?? 1) / qLen : 1;

  const ix = qw * v[0] + qy * v[2] - qz * v[1];
  const iy = qw * v[1] + qz * v[0] - qx * v[2];
  const iz = qw * v[2] + qx * v[1] - qy * v[0];
  const iw = -qx * v[0] - qy * v[1] - qz * v[2];

  return [
    ix * qw + iw * -qx + iy * -qz - iz * -qy,
    iy * qw + iw * -qy + iz * -qx - ix * -qz,
    iz * qw + iw * -qz + ix * -qy - iy * -qx
  ];
}

function evaluateLbsVertex(
  bx: number, by: number, bz: number,
  bnx: number, bny: number, bnz: number,
  skinIndices: Uint8Array | Uint16Array | Float32Array,
  skinWeights: Float32Array,
  vIdx: number,
  jointMats: Float32Array
): { readonly pos: [number, number, number]; readonly norm: [number, number, number] } {
  const base4 = vIdx * 4;
  let px = 0, py = 0, pz = 0;
  let nx = 0, ny = 0, nz = 0;
  let totalW = 0;
  const jointCount = Math.floor(jointMats.length / 16);

  for (let k = 0; k < 4; k += 1) {
    const w = skinWeights[base4 + k]!;
    if (w <= 1e-6) continue;
    const j = clamp(Math.floor(skinIndices[base4 + k]!), 0, Math.max(0, jointCount - 1));
    const m = j * 16;
    // Column-major 4×4 matrix transform.
    px += w * (jointMats[m]! * bx + jointMats[m + 4]! * by + jointMats[m + 8]! * bz + jointMats[m + 12]!);
    py += w * (jointMats[m + 1]! * bx + jointMats[m + 5]! * by + jointMats[m + 9]! * bz + jointMats[m + 13]!);
    pz += w * (jointMats[m + 2]! * bx + jointMats[m + 6]! * by + jointMats[m + 10]! * bz + jointMats[m + 14]!);

    nx += w * (jointMats[m]! * bnx + jointMats[m + 4]! * bny + jointMats[m + 8]! * bnz);
    ny += w * (jointMats[m + 1]! * bnx + jointMats[m + 5]! * bny + jointMats[m + 9]! * bnz);
    nz += w * (jointMats[m + 2]! * bnx + jointMats[m + 6]! * bny + jointMats[m + 10]! * bnz);
    totalW += w;
  }

  if (totalW <= 1e-6) {
    return { pos: [bx, by, bz], norm: normalize3(bnx, bny, bnz) };
  }
  const invW = 1 / totalW;
  return {
    pos: [px * invW, py * invW, pz * invW],
    norm: normalize3(nx, ny, nz)
  };
}

/**
 * Bake one or more runtime glTF / Aura3D `AnimationClip` descriptors for a mesh
 * into packed RGBA16F (`Uint16Array`) or RGBA32F (`Float32Array`) Vertex Animation
 * Textures (positions + normals) for 1-draw-call instanced crowds.
 */
export function bakeVertexAnimationTexture(
  mesh: VatMeshInput,
  clips: readonly VatAnimationClipInput[],
  options: VatBakeOptions = {}
): BakedVatAtlas {
  if (!mesh || !(mesh.positions instanceof Float32Array) || mesh.positions.length === 0 || mesh.positions.length % 3 !== 0) {
    throw new RangeError("bakeVertexAnimationTexture: mesh.positions must be a non-empty Float32Array with length divisible by 3");
  }
  if (!Array.isArray(clips) || clips.length === 0) {
    throw new RangeError("bakeVertexAnimationTexture: clips must be a non-empty array");
  }
  if (clips.length > CROWD_MAX_CLIPS) {
    throw new RangeError(`bakeVertexAnimationTexture: supports at most ${CROWD_MAX_CLIPS} clips per VAT atlas`);
  }
  const fps = options.fps ?? 30;
  if (!Number.isFinite(fps) || fps <= 0 || fps > 240) {
    throw new RangeError("bakeVertexAnimationTexture: fps must be in (0, 240]");
  }
  const format: VatTextureFormat = options.format ?? "rgba16f";
  if (format !== "rgba16f" && format !== "rgba32f") {
    throw new RangeError(`bakeVertexAnimationTexture: unsupported format "${String(format)}"`);
  }
  const maxTextureWidth = options.maxTextureWidth ?? 4096;
  if (!Number.isInteger(maxTextureWidth) || maxTextureWidth < 1 || maxTextureWidth > 16384) {
    throw new RangeError("bakeVertexAnimationTexture: maxTextureWidth must be an integer in [1, 16384]");
  }

  const vertexCount = mesh.positions.length / 3;
  const baseNormals = mesh.normals && mesh.normals.length === mesh.positions.length
    ? mesh.normals
    : computeDefaultNormals(mesh.positions, mesh.indices);

  const width = Math.min(vertexCount, maxTextureWidth);
  const vertexRowsPerFrame = Math.ceil(vertexCount / width);

  const clipRanges: VatClipRange[] = [];
  let totalFrames = 0;
  for (let c = 0; c < clips.length; c += 1) {
    const clip = clips[c]!;
    if (!clip || typeof clip.name !== "string" || clip.name.trim().length === 0) {
      throw new RangeError(`bakeVertexAnimationTexture: clip[${c}] must have a non-empty name`);
    }
    if (!Number.isFinite(clip.duration) || clip.duration <= 0) {
      throw new RangeError(`bakeVertexAnimationTexture: clip "${clip.name}" duration must be a positive finite number`);
    }
    const frameCount = Math.max(2, Math.round(clip.duration * fps) + 1);
    clipRanges.push({
      name: clip.name,
      index: c,
      startFrame: totalFrames,
      frameCount,
      duration: clip.duration,
      fps,
      loop: clip.loop ?? true
    });
    totalFrames += frameCount;
  }

  const height = totalFrames * vertexRowsPerFrame;
  const texelCount = width * height * 4;
  const positionData: Uint16Array | Float32Array = format === "rgba16f"
    ? new Uint16Array(texelCount)
    : new Float32Array(texelCount);
  const normalData: Uint16Array | Float32Array = format === "rgba16f"
    ? new Uint16Array(texelCount)
    : new Float32Array(texelCount);

  const writeRgba = (
    target: Uint16Array | Float32Array,
    texelOffset: number,
    r: number, g: number, b: number, a: number
  ): void => {
    if (target instanceof Uint16Array) {
      target[texelOffset] = float32ToFloat16(r);
      target[texelOffset + 1] = float32ToFloat16(g);
      target[texelOffset + 2] = float32ToFloat16(b);
      target[texelOffset + 3] = float32ToFloat16(a);
    } else {
      target[texelOffset] = r;
      target[texelOffset + 1] = g;
      target[texelOffset + 2] = b;
      target[texelOffset + 3] = a;
    }
  };

  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  const outPos: [number, number, number] = [0, 0, 0];
  const outNorm: [number, number, number] = [0, 1, 0];

  for (let c = 0; c < clips.length; c += 1) {
    const clip = clips[c]!;
    const range = clipRanges[c]!;
    const tracks: readonly VatClipTrack[] = clip.tracks ?? [];
    const translationTrack = tracks.find((t) => t.property === "translation" || t.property.endsWith(".position"));
    const rotationTrack = tracks.find((t) => t.property === "rotation" || t.property.endsWith(".quaternion"));
    const scaleTrack = tracks.find((t) => t.property === "scale" || t.property.endsWith(".scale"));
    const weightsTrack = tracks.find((t) => t.property === "weights" || t.property.endsWith(".morphTargetInfluences"));

    for (let f = 0; f < range.frameCount; f += 1) {
      const frac = range.frameCount > 1 ? f / (range.frameCount - 1) : 0;
      const timeSec = frac * clip.duration;
      const globalFrame = range.startFrame + f;

      const tr = translationTrack ? sampleTrackLinear(translationTrack, timeSec, 3) : null;
      const rot = rotationTrack ? sampleTrackLinear(rotationTrack, timeSec, 4) : null;
      const sc = scaleTrack ? sampleTrackLinear(scaleTrack, timeSec, 3) : null;
      const morphW = weightsTrack ? sampleTrackLinear(weightsTrack, timeSec, mesh.morphTargets?.length ?? 1) : null;
      const jointMats = clip.sampleJointMatrices ? clip.sampleJointMatrices(timeSec) : null;

      for (let v = 0; v < vertexCount; v += 1) {
        const v3 = v * 3;
        let px = mesh.positions[v3]!;
        let py = mesh.positions[v3 + 1]!;
        let pz = mesh.positions[v3 + 2]!;
        let nx = baseNormals[v3]!;
        let ny = baseNormals[v3 + 1]!;
        let nz = baseNormals[v3 + 2]!;

        // 1. Morph targets.
        if (mesh.morphTargets && morphW) {
          for (let m = 0; m < mesh.morphTargets.length; m += 1) {
            const w = morphW[m] ?? 0;
            if (Math.abs(w) <= 1e-6) continue;
            const mt = mesh.morphTargets[m]!;
            px += mt.positionDeltas[v3]! * w;
            py += mt.positionDeltas[v3 + 1]! * w;
            pz += mt.positionDeltas[v3 + 2]! * w;
            if (mt.normalDeltas) {
              nx += mt.normalDeltas[v3]! * w;
              ny += mt.normalDeltas[v3 + 1]! * w;
              nz += mt.normalDeltas[v3 + 2]! * w;
            }
          }
        }

        // 2. Linear Blend Skinning (if joint matrices + skinning attributes provided).
        if (jointMats && mesh.skinIndices && mesh.skinWeights) {
          const skinned = evaluateLbsVertex(px, py, pz, nx, ny, nz, mesh.skinIndices, mesh.skinWeights, v, jointMats);
          px = skinned.pos[0]; py = skinned.pos[1]; pz = skinned.pos[2];
          nx = skinned.norm[0]; ny = skinned.norm[1]; nz = skinned.norm[2];
        }

        // 3. Direct vertex sampler hook (custom or procedural clip deformation).
        if (clip.sampleVertex) {
          outPos[0] = px; outPos[1] = py; outPos[2] = pz;
          outNorm[0] = nx; outNorm[1] = ny; outNorm[2] = nz;
          clip.sampleVertex(v, timeSec, [px, py, pz], [nx, ny, nz], outPos, outNorm);
          px = outPos[0]; py = outPos[1]; pz = outPos[2];
          nx = outNorm[0]; ny = outNorm[1]; nz = outNorm[2];
        }

        // 4. Node TRS keyframe tracks.
        if (sc) {
          px *= sc[0] ?? 1;
          py *= sc[1] ?? 1;
          pz *= sc[2] ?? 1;
        }
        if (rot) {
          const rp = applyQuaternionVec3(rot, [px, py, pz]);
          const rn = applyQuaternionVec3(rot, [nx, ny, nz]);
          px = rp[0]; py = rp[1]; pz = rp[2];
          nx = rn[0]; ny = rn[1]; nz = rn[2];
        }
        if (tr) {
          px += tr[0] ?? 0;
          py += tr[1] ?? 0;
          pz += tr[2] ?? 0;
        }

        const [unx, uny, unz] = normalize3(nx, ny, nz);

        if (px < minX) minX = px;
        if (py < minY) minY = py;
        if (pz < minZ) minZ = pz;
        if (px > maxX) maxX = px;
        if (py > maxY) maxY = py;
        if (pz > maxZ) maxZ = pz;

        const vx = v % width;
        const vy = Math.floor(v / width);
        const row = globalFrame * vertexRowsPerFrame + vy;
        const offset = (row * width + vx) * 4;
        writeRgba(positionData, offset, px, py, pz, 1.0);
        writeRgba(normalData, offset, unx, uny, unz, 1.0);
      }
    }
  }

  const clipRangesUniform = new Float32Array(CROWD_MAX_CLIPS * 4);
  for (let i = 0; i < clipRanges.length; i += 1) {
    const r = clipRanges[i]!;
    clipRangesUniform[i * 4] = r.startFrame;
    clipRangesUniform[i * 4 + 1] = r.frameCount;
    clipRangesUniform[i * 4 + 2] = r.duration;
    clipRangesUniform[i * 4 + 3] = r.loop ? 1.0 : 0.0;
  }

  return {
    format,
    vertexCount,
    width,
    height,
    vertexRowsPerFrame,
    totalFrames,
    fps,
    clips: clipRanges,
    clipRangesUniform,
    positionData,
    normalData,
    boundsMin: [minX, minY, minZ],
    boundsMax: [maxX, maxY, maxZ]
  };
}

function resolveClipRange(atlas: BakedVatAtlas, clipNameOrIndex: string | number): VatClipRange {
  if (typeof clipNameOrIndex === "number") {
    if (!Number.isInteger(clipNameOrIndex) || clipNameOrIndex < 0 || clipNameOrIndex >= atlas.clips.length) {
      throw new RangeError(`unpackVatVertexFrame: clip index ${clipNameOrIndex} out of range`);
    }
    return atlas.clips[clipNameOrIndex]!;
  }
  const found = atlas.clips.find((c) => c.name === clipNameOrIndex);
  if (!found) {
    throw new RangeError(`unpackVatVertexFrame: unknown clip "${clipNameOrIndex}"`);
  }
  return found;
}

function readVatChannel(data: Uint16Array | Float32Array, idx: number): number {
  return data instanceof Uint16Array ? float16ToFloat32(data[idx]!) : data[idx]!;
}

/**
 * Unpack an exact baked `(position, normal)` sample from a VAT atlas at `(clip, vertexIndex, localFrame)`.
 */
export function unpackVatVertexFrame(
  atlas: BakedVatAtlas,
  clipNameOrIndex: string | number,
  vertexIndex: number,
  localFrame: number
): VatVertexSample {
  const clip = resolveClipRange(atlas, clipNameOrIndex);
  if (!Number.isInteger(vertexIndex) || vertexIndex < 0 || vertexIndex >= atlas.vertexCount) {
    throw new RangeError(`unpackVatVertexFrame: vertexIndex ${vertexIndex} out of range [0, ${atlas.vertexCount - 1}]`);
  }
  if (!Number.isInteger(localFrame) || localFrame < 0 || localFrame >= clip.frameCount) {
    throw new RangeError(`unpackVatVertexFrame: localFrame ${localFrame} out of range [0, ${clip.frameCount - 1}]`);
  }
  const globalFrame = clip.startFrame + localFrame;
  const vx = vertexIndex % atlas.width;
  const vy = Math.floor(vertexIndex / atlas.width);
  const row = globalFrame * atlas.vertexRowsPerFrame + vy;
  const offset = (row * atlas.width + vx) * 4;

  const px = readVatChannel(atlas.positionData, offset);
  const py = readVatChannel(atlas.positionData, offset + 1);
  const pz = readVatChannel(atlas.positionData, offset + 2);
  const nx = readVatChannel(atlas.normalData, offset);
  const ny = readVatChannel(atlas.normalData, offset + 1);
  const nz = readVatChannel(atlas.normalData, offset + 2);

  return {
    position: [px, py, pz],
    normal: normalize3(nx, ny, nz)
  };
}

/**
 * Sample a VAT atlas at arbitrary time `timeSeconds` with linear inter-frame interpolation.
 */
export function sampleVatVertexAtTime(
  atlas: BakedVatAtlas,
  clipNameOrIndex: string | number,
  vertexIndex: number,
  timeSeconds: number
): VatVertexSample {
  const clip = resolveClipRange(atlas, clipNameOrIndex);
  const wrapped = clip.loop
    ? ((timeSeconds % clip.duration) + clip.duration) % clip.duration
    : clamp(timeSeconds, 0, clip.duration);
  const fExact = (wrapped / clip.duration) * (clip.frameCount - 1);
  const f0 = Math.floor(fExact);
  const f1 = Math.min(clip.frameCount - 1, f0 + 1);
  const alpha = fExact - f0;

  const s0 = unpackVatVertexFrame(atlas, clip.index, vertexIndex, f0);
  if (f0 === f1 || alpha <= 1e-6) return s0;
  const s1 = unpackVatVertexFrame(atlas, clip.index, vertexIndex, f1);

  return {
    position: [
      s0.position[0] + (s1.position[0] - s0.position[0]) * alpha,
      s0.position[1] + (s1.position[1] - s0.position[1]) * alpha,
      s0.position[2] + (s1.position[2] - s0.position[2]) * alpha
    ],
    normal: normalize3(
      s0.normal[0] + (s1.normal[0] - s0.normal[0]) * alpha,
      s0.normal[1] + (s1.normal[1] - s0.normal[1]) * alpha,
      s0.normal[2] + (s1.normal[2] - s0.normal[2]) * alpha
    )
  };
}

// ---------------------------------- Procedural Spectator Mesh & Clips -----

export interface SpectatorProxyMesh extends VatMeshInput {
  readonly normals: Float32Array;
  readonly uvs: Float32Array;
  readonly indices: Uint16Array;
  readonly vertexIds: Float32Array;
  readonly vertexCount: number;
  readonly triangleCount: number;
}

/**
 * Generates a compact articulated humanoid spectator mesh (torso, head, left/right
 * arms, legs — 48 vertices) with zero GLB downloads for stadium crowds.
 */
export function createSpectatorProxyMesh(): SpectatorProxyMesh {
  const pos: number[] = [];
  const norm: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];

  const pushBox = (
    cx: number, cy: number, cz: number,
    hx: number, hy: number, hz: number,
    uOffset: number
  ): void => {
    const base = pos.length / 3;
    const corners: readonly [number, number, number][] = [
      [-1, -1, -1], [1, -1, -1], [1, 1, -1], [-1, 1, -1],
      [-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, 1, 1]
    ];
    for (let i = 0; i < corners.length; i += 1) {
      const c = corners[i]!;
      pos.push(cx + c[0] * hx, cy + c[1] * hy, cz + c[2] * hz);
      const [nx, ny, nz] = normalize3(c[0], c[1], c[2]);
      norm.push(nx, ny, nz);
      uv.push(uOffset + (c[0] > 0 ? 0.2 : 0), c[1] > 0 ? 1 : 0);
    }
    const faces = [
      0, 2, 1, 0, 3, 2, // back
      4, 5, 6, 4, 6, 7, // front
      0, 1, 5, 0, 5, 4, // bottom
      3, 7, 6, 3, 6, 2, // top
      0, 4, 7, 0, 7, 3, // left
      1, 2, 6, 1, 6, 5  // right
    ];
    for (const f of faces) idx.push(base + f);
  };

  // Lower body / seated-or-standing legs.
  pushBox(0, 0.38, 0, 0.19, 0.38, 0.14, 0.0);
  // Torso (jersey tint region).
  pushBox(0, 1.05, 0, 0.22, 0.30, 0.13, 0.25);
  // Head.
  pushBox(0, 1.54, 0, 0.12, 0.14, 0.12, 0.5);
  // Left arm.
  pushBox(-0.31, 1.06, 0.02, 0.07, 0.26, 0.07, 0.75);
  // Right arm.
  pushBox(0.31, 1.06, 0.02, 0.07, 0.26, 0.07, 0.75);

  const vertexCount = pos.length / 3;
  const vertexIds = new Float32Array(vertexCount);
  for (let i = 0; i < vertexCount; i += 1) vertexIds[i] = i;

  return {
    positions: Float32Array.from(pos),
    normals: Float32Array.from(norm),
    uvs: Float32Array.from(uv),
    indices: Uint16Array.from(idx),
    vertexIds,
    vertexCount,
    triangleCount: idx.length / 3
  };
}

/**
 * Synthesizes articulated `idle`, `cheer`, `wave`, `clap`, and `jump` VAT clips
 * for any upright humanoid mesh (arm raises, torso bounce, wave sway).
 */
export function createStandardCrowdClips(
  clipNames: readonly string[] = ["idle", "cheer", "wave"]
): readonly VatAnimationClipInput[] {
  if (!Array.isArray(clipNames) || clipNames.length === 0) {
    throw new RangeError("createStandardCrowdClips: clipNames must be non-empty");
  }
  return clipNames.map((name): VatAnimationClipInput => {
    const key = name.toLowerCase();
    const duration = key === "idle" ? 2.0 : key === "wave" ? 1.5 : key === "jump" ? 0.9 : 1.2;
    return {
      name,
      duration,
      loop: true,
      sampleVertex(_v, timeSec, bindPos, bindNorm, outPos, outNorm) {
        const phase = (timeSec / duration) * TAU;
        let x = bindPos[0];
        let y = bindPos[1];
        let z = bindPos[2];
        const isArm = Math.abs(bindPos[0]) > 0.23 && bindPos[1] > 0.75;
        const isUpper = bindPos[1] > 0.75;

        if (key === "idle") {
          const breathe = Math.sin(phase) * 0.025;
          const sway = Math.sin(phase * 0.5) * 0.03 * clamp(bindPos[1] / 1.6, 0, 1);
          x += sway;
          y += isUpper ? breathe : 0;
        } else if (key === "cheer") {
          const bounce = Math.abs(Math.sin(phase)) * 0.14;
          y += bounce;
          if (isArm) {
            const lift = 0.42 + 0.16 * Math.sin(phase * 2.0);
            y += lift;
            x += (bindPos[0] > 0 ? 0.08 : -0.08);
          }
        } else if (key === "wave") {
          // Mexican-wave stand-up + double-arm skyward sweep.
          const rise = Math.pow(0.5 - 0.5 * Math.cos(phase), 1.4);
          y += rise * 0.34;
          if (isArm) {
            y += rise * 0.56;
            z += Math.sin(phase) * 0.12;
          }
        } else if (key === "clap") {
          const clapCycle = Math.abs(Math.sin(phase * 2.0));
          if (isArm) {
            x *= 1.0 - clapCycle * 0.55;
            z += 0.18;
            y += 0.12;
          }
        } else {
          // Jump or custom energetic clip.
          const hop = Math.max(0, Math.sin(phase)) * 0.38;
          y += hop;
          if (isArm) y += hop * 0.75;
        }

        outPos[0] = x;
        outPos[1] = y;
        outPos[2] = z;
        outNorm[0] = bindNorm[0];
        outNorm[1] = bindNorm[1];
        outNorm[2] = bindNorm[2];
      }
    };
  });
}

// ===========================================================================
// 3. DUAL WGSL + GLSL ES 3.00 1-DRAW-CALL INSTANCED VAT CROWD SHADER
// ===========================================================================

const CROWD_VAT_BINDINGS: readonly PortableShaderBinding[] = [
  { name: "u_viewProjection", kind: "mat4" },
  { name: "u_cameraPosition", kind: "vec3" },
  { name: "u_sunDirection", kind: "vec3" },
  { name: "u_sunColor", kind: "vec3" },
  { name: "u_skyColor", kind: "vec3" },
  { name: "u_time", kind: "float" },
  { name: "u_vatLayout", kind: "vec4" }, // [texWidth, texHeight, vertexRowsPerFrame, fps]
  { name: "u_clipRanges", kind: "vec4", arrayLength: CROWD_MAX_CLIPS }, // [startFrame, frameCount, duration, loop]
  { name: "u_vatPositions", kind: "texture2d" },
  { name: "u_vatNormals", kind: "texture2d" }
];

const CROWD_VAT_VERT_GLSL = /* glsl */ `#version 300 es
precision highp float;
// wp10.crowd-vat — dual WebGL2 + WebGPU 1-draw-call instanced VAT crowd vertex shader.

layout(location = 0) in vec3 a_position;
layout(location = 1) in vec3 a_normal;
layout(location = 2) in vec2 a_uv;
layout(location = 3) in float a_vertexId;
layout(location = 4) in vec4 a_instancePosYaw;    // xyz = seat pos, w = yaw rad
layout(location = 5) in vec4 a_instanceAnim;      // x = clipA, y = clipB, z = blendWeight, w = phaseOffset
layout(location = 6) in vec4 a_instanceTintScale; // rgb = jersey tint, w = scale

uniform mat4 u_viewProjection;
uniform float u_time;
uniform vec4 u_vatLayout;
uniform vec4 u_clipRanges[8];
uniform sampler2D u_vatPositions;
uniform sampler2D u_vatNormals;

out vec3 v_worldPos;
out vec3 v_normal;
out vec3 v_tint;
out vec2 v_uv;

vec2 a3dVatUv(float vertexId, float globalFrame) {
  float w = max(u_vatLayout.x, 1.0);
  float h = max(u_vatLayout.y, 1.0);
  float rowsPerFrame = max(u_vatLayout.z, 1.0);
  float vx = mod(vertexId, w);
  float vy = floor(vertexId / w);
  float row = globalFrame * rowsPerFrame + vy;
  return vec2((vx + 0.5) / w, (row + 0.5) / h);
}

void a3dSampleVatClip(float vertexId, vec4 range, float phaseOffset, out vec3 posOut, out vec3 normOut) {
  float startF = range.x;
  float countF = max(range.y, 2.0);
  float dur = max(range.z, 0.001);
  float loopFlag = range.w;
  float localTime = u_time + phaseOffset;
  float tNorm = loopFlag > 0.5 ? fract(localTime / dur) : clamp(localTime / dur, 0.0, 1.0);
  float fExact = tNorm * (countF - 1.0);
  float f0 = floor(fExact);
  float f1 = min(countF - 1.0, f0 + 1.0);
  float frac = fExact - f0;

  vec2 uv0 = a3dVatUv(vertexId, startF + f0);
  vec2 uv1 = a3dVatUv(vertexId, startF + f1);
  vec3 p0 = textureLod(u_vatPositions, uv0, 0.0).xyz;
  vec3 p1 = textureLod(u_vatPositions, uv1, 0.0).xyz;
  vec3 n0 = textureLod(u_vatNormals, uv0, 0.0).xyz;
  vec3 n1 = textureLod(u_vatNormals, uv1, 0.0).xyz;

  posOut = mix(p0, p1, frac);
  normOut = normalize(mix(n0, n1, frac) + vec3(0.0, 1e-5, 0.0));
}

void main() {
  int idxA = clamp(int(floor(a_instanceAnim.x + 0.5)), 0, 7);
  int idxB = clamp(int(floor(a_instanceAnim.y + 0.5)), 0, 7);
  float blendW = clamp(a_instanceAnim.z, 0.0, 1.0);
  float phase = a_instanceAnim.w;

  vec3 posA; vec3 normA;
  vec3 posB; vec3 normB;
  a3dSampleVatClip(a_vertexId, u_clipRanges[idxA], phase, posA, normA);
  a3dSampleVatClip(a_vertexId, u_clipRanges[idxB], phase, posB, normB);

  vec3 localPos = mix(posA, posB, blendW) * a_instanceTintScale.w;
  vec3 localNorm = normalize(mix(normA, normB, blendW) + vec3(0.0, 1e-5, 0.0));

  float yaw = a_instancePosYaw.w;
  float c = cos(yaw);
  float s = sin(yaw);
  vec3 rotPos = vec3(localPos.x * c + localPos.z * s, localPos.y, -localPos.x * s + localPos.z * c);
  vec3 rotNorm = normalize(vec3(localNorm.x * c + localNorm.z * s, localNorm.y, -localNorm.x * s + localNorm.z * c));

  vec3 worldPos = a_instancePosYaw.xyz + rotPos;
  v_worldPos = worldPos;
  v_normal = rotNorm;
  v_tint = a_instanceTintScale.rgb;
  v_uv = a_uv;
  gl_Position = u_viewProjection * vec4(worldPos, 1.0);
}
`;

const CROWD_VAT_FRAG_GLSL = /* glsl */ `#version 300 es
precision highp float;
// wp10.crowd-vat — dual WebGL2 + WebGPU 1-draw-call instanced VAT crowd fragment shader.

in vec3 v_worldPos;
in vec3 v_normal;
in vec3 v_tint;
in vec2 v_uv;

uniform vec3 u_cameraPosition;
uniform vec3 u_sunDirection;
uniform vec3 u_sunColor;
uniform vec3 u_skyColor;

out vec4 o_color;

void main() {
  vec3 N = normalize(v_normal);
  vec3 V = normalize(u_cameraPosition - v_worldPos);
  vec3 L = normalize(u_sunDirection);

  float ndl = clamp((dot(N, L) + 0.15) / 1.15, 0.0, 1.0);
  float rim = pow(1.0 - clamp(dot(N, V), 0.0, 1.0), 3.0);
  vec3 hemi = mix(v_tint * 0.25, u_skyColor * 0.45, clamp(N.y * 0.5 + 0.5, 0.0, 1.0));
  vec3 albedo = mix(vec3(0.24, 0.26, 0.30), v_tint, smoothstep(0.18, 0.32, v_uv.x));
  vec3 color = albedo * (hemi + u_sunColor * ndl) + u_sunColor * (rim * 0.14);
  o_color = vec4(color, 1.0);
}
`;

const CROWD_VAT_VARYINGS_WGSL = /* wgsl */ `
struct CrowdVatVarying {
  @builtin(position) position: vec4<f32>,
  @location(0) worldPos: vec3<f32>,
  @location(1) normal: vec3<f32>,
  @location(2) tint: vec3<f32>,
  @location(3) uv: vec2<f32>,
};`;

const CROWD_VAT_VERT_WGSL = /* wgsl */ `
// wp10.crowd-vat — dual WebGL2 + WebGPU 1-draw-call instanced VAT crowd vertex shader.
/* @aura3d-bindings */
${ZERO_TO_ONE_PROJECTION_WGSL}
${CROWD_VAT_VARYINGS_WGSL}

struct VatPoseSample {
  pos: vec3<f32>,
  norm: vec3<f32>,
};

fn a3dVatUv(vertexId: f32, globalFrame: f32) -> vec2<f32> {
  let w = max(aura.u_vatLayout.x, 1.0);
  let h = max(aura.u_vatLayout.y, 1.0);
  let rowsPerFrame = max(aura.u_vatLayout.z, 1.0);
  let vx = vertexId - floor(vertexId / w) * w;
  let vy = floor(vertexId / w);
  let row = globalFrame * rowsPerFrame + vy;
  return vec2<f32>((vx + 0.5) / w, (row + 0.5) / h);
}

fn a3dSampleVatClip(vertexId: f32, range: vec4<f32>, phaseOffset: f32) -> VatPoseSample {
  let startF = range.x;
  let countF = max(range.y, 2.0);
  let dur = max(range.z, 0.001);
  let localTime = aura.u_time + phaseOffset;
  let tNorm = select(clamp(localTime / dur, 0.0, 1.0), fract(localTime / dur), range.w > 0.5);
  let fExact = tNorm * (countF - 1.0);
  let f0 = floor(fExact);
  let f1 = min(countF - 1.0, f0 + 1.0);
  let frac = fExact - f0;

  let uv0 = a3dVatUv(vertexId, startF + f0);
  let uv1 = a3dVatUv(vertexId, startF + f1);
  let p0 = textureSampleLevel(u_vatPositionsTexture, u_vatPositionsSampler, uv0, 0.0).xyz;
  let p1 = textureSampleLevel(u_vatPositionsTexture, u_vatPositionsSampler, uv1, 0.0).xyz;
  let n0 = textureSampleLevel(u_vatNormalsTexture, u_vatNormalsSampler, uv0, 0.0).xyz;
  let n1 = textureSampleLevel(u_vatNormalsTexture, u_vatNormalsSampler, uv1, 0.0).xyz;

  return VatPoseSample(
    mix(p0, p1, frac),
    normalize(mix(n0, n1, frac) + vec3<f32>(0.0, 1e-5, 0.0))
  );
}

@vertex fn vs_main(
  @location(0) a_position: vec3<f32>,
  @location(1) a_normal: vec3<f32>,
  @location(2) a_uv: vec2<f32>,
  @location(3) a_vertexId: f32,
  @location(4) a_instancePosYaw: vec4<f32>,
  @location(5) a_instanceAnim: vec4<f32>,
  @location(6) a_instanceTintScale: vec4<f32>
) -> CrowdVatVarying {
  var out: CrowdVatVarying;
  let idxA = u32(clamp(floor(a_instanceAnim.x + 0.5), 0.0, 7.0));
  let idxB = u32(clamp(floor(a_instanceAnim.y + 0.5), 0.0, 7.0));
  let blendW = clamp(a_instanceAnim.z, 0.0, 1.0);
  let phase = a_instanceAnim.w;

  let sA = a3dSampleVatClip(a_vertexId, aura.u_clipRanges[idxA], phase);
  let sB = a3dSampleVatClip(a_vertexId, aura.u_clipRanges[idxB], phase);

  let localPos = mix(sA.pos, sB.pos, blendW) * a_instanceTintScale.w + a_position * 0.0;
  let localNorm = normalize(mix(sA.norm, sB.norm, blendW) + a_normal * 0.0 + vec3<f32>(0.0, 1e-5, 0.0));

  let yaw = a_instancePosYaw.w;
  let c = cos(yaw);
  let s = sin(yaw);
  let rotPos = vec3<f32>(localPos.x * c + localPos.z * s, localPos.y, -localPos.x * s + localPos.z * c);
  let rotNorm = normalize(vec3<f32>(localNorm.x * c + localNorm.z * s, localNorm.y, -localNorm.x * s + localNorm.z * c));

  let worldPos = a_instancePosYaw.xyz + rotPos;
  out.worldPos = worldPos;
  out.normal = rotNorm;
  out.tint = a_instanceTintScale.rgb;
  out.uv = a_uv;
  let clip = aura.u_viewProjection * vec4<f32>(worldPos, 1.0);
  out.position = vec4<f32>(clip.xy, ${rasterClipDepthWgsl("clip")}, clip.w);
  return out;
}
`;

const CROWD_VAT_FRAG_WGSL = /* wgsl */ `
// wp10.crowd-vat — dual WebGL2 + WebGPU 1-draw-call instanced VAT crowd fragment shader.
/* @aura3d-bindings */
${CROWD_VAT_VARYINGS_WGSL}

@fragment fn fs_main(in: CrowdVatVarying) -> @location(0) vec4<f32> {
  let N = normalize(in.normal);
  let V = normalize(aura.u_cameraPosition - in.worldPos);
  let L = normalize(aura.u_sunDirection);

  let ndl = clamp((dot(N, L) + 0.15) / 1.15, 0.0, 1.0);
  let rim = pow(1.0 - clamp(dot(N, V), 0.0, 1.0), 3.0);
  let hemi = mix(in.tint * 0.25, aura.u_skyColor * 0.45, clamp(N.y * 0.5 + 0.5, 0.0, 1.0));
  let albedo = mix(vec3<f32>(0.24, 0.26, 0.30), in.tint, smoothstep(0.18, 0.32, in.uv.x));
  let color = albedo * (hemi + aura.u_sunColor * ndl) + aura.u_sunColor * (rim * 0.14);
  return vec4<f32>(color, 1.0);
}
`;

export function createCrowdVatShaderSources(label = "wp10-crowd-vat"): ShaderSources {
  return {
    label,
    marker: "wp10.crowd-vat",
    vertex: CROWD_VAT_VERT_GLSL,
    fragment: CROWD_VAT_FRAG_GLSL,
    webgpu: {
      vertex: CROWD_VAT_VERT_WGSL,
      fragment: CROWD_VAT_FRAG_WGSL
    },
    portableBindings: CROWD_VAT_BINDINGS
  };
}

// ===========================================================================
// 4. ANIMATED OCTAHEDRAL IMPOSTOR FAR-LOD (10k–100k STADIUM SPECTATORS)
// ===========================================================================

export interface AnimatedCrowdImpostorOptions {
  /** Grid dimension per side (`6` = 36 views or `8` = 64 views, default `6`). */
  readonly viewGridDim?: 6 | 8;
  /** Number of quantized pose frames baked per clip (default `4`). */
  readonly poseFramesPerClip?: number;
  /** Tile pixel resolution per view cell (default `16`). */
  readonly tileResolution?: number;
}

export interface BakedAnimatedCrowdImpostorAtlas {
  readonly viewGridDim: number;
  readonly poseFramesPerClip: number;
  readonly clipCount: number;
  readonly totalPoseLayers: number;
  readonly tileResolution: number;
  readonly atlasWidth: number;
  readonly atlasHeight: number;
  readonly boundingRadius: number;
  /** RGBA8 albedo + alpha atlas across `[viewGridDim × viewGridDim]` tiles × `totalPoseLayers` vertical strips. */
  readonly albedoAtlas: Uint8Array;
  /** RGBA8 normal XY + linear depth B + coverage A atlas matching `albedoAtlas`. */
  readonly normalDepthAtlas: Uint8Array;
}

function decodeHemiOctDirection(u: number, v: number): CrowdVec3 {
  const ox = u * 2 - 1;
  const oz = v * 2 - 1;
  const px = (ox + oz) * 0.5;
  const pz = (ox - oz) * 0.5;
  const py = Math.max(0, 1 - Math.abs(px) - Math.abs(pz));
  return normalize3(px, py, pz);
}

/**
 * Deterministically bake an animated hemi-octahedral impostor atlas from a baked
 * VAT atlas for 10k–100k distant stadium spectators.
 */
export function bakeAnimatedCrowdImpostorAtlas(
  mesh: VatMeshInput,
  vatAtlas: BakedVatAtlas,
  options: AnimatedCrowdImpostorOptions = {}
): BakedAnimatedCrowdImpostorAtlas {
  const viewGridDim = options.viewGridDim ?? 6;
  if (viewGridDim !== 6 && viewGridDim !== 8) {
    throw new RangeError("bakeAnimatedCrowdImpostorAtlas: viewGridDim must be 6 or 8");
  }
  const poseFramesPerClip = options.poseFramesPerClip ?? 4;
  if (!Number.isInteger(poseFramesPerClip) || poseFramesPerClip < 1 || poseFramesPerClip > 16) {
    throw new RangeError("bakeAnimatedCrowdImpostorAtlas: poseFramesPerClip must be an integer in [1, 16]");
  }
  const tileResolution = options.tileResolution ?? 16;
  if (!Number.isInteger(tileResolution) || tileResolution < 4 || tileResolution > 128) {
    throw new RangeError("bakeAnimatedCrowdImpostorAtlas: tileResolution must be an integer in [4, 128]");
  }

  const clipCount = vatAtlas.clips.length;
  const totalPoseLayers = clipCount * poseFramesPerClip;
  const atlasWidth = viewGridDim * tileResolution;
  const atlasHeight = viewGridDim * tileResolution * totalPoseLayers;
  const albedoAtlas = new Uint8Array(atlasWidth * atlasHeight * 4);
  const normalDepthAtlas = new Uint8Array(atlasWidth * atlasHeight * 4);

  const cx = 0.5 * (vatAtlas.boundsMin[0] + vatAtlas.boundsMax[0]);
  const cy = 0.5 * (vatAtlas.boundsMin[1] + vatAtlas.boundsMax[1]);
  const cz = 0.5 * (vatAtlas.boundsMin[2] + vatAtlas.boundsMax[2]);
  const boundingRadius = Math.max(
    0.25,
    0.5 * Math.hypot(
      vatAtlas.boundsMax[0] - vatAtlas.boundsMin[0],
      vatAtlas.boundsMax[1] - vatAtlas.boundsMin[1],
      vatAtlas.boundsMax[2] - vatAtlas.boundsMin[2]
    ) * 1.15
  );

  const indices = mesh.indices;
  const vertexCount = vatAtlas.vertexCount;
  const depthBuf = new Float32Array(tileResolution * tileResolution);

  // Reusable per-pose vertex positions & normals.
  const posePos = new Float32Array(vertexCount * 3);
  const poseNorm = new Float32Array(vertexCount * 3);

  let layerIdx = 0;
  for (let c = 0; c < clipCount; c += 1) {
    const clip = vatAtlas.clips[c]!;
    for (let pf = 0; pf < poseFramesPerClip; pf += 1) {
      const localFrame = Math.min(
        clip.frameCount - 1,
        Math.round((pf / Math.max(1, poseFramesPerClip - 1)) * (clip.frameCount - 1))
      );
      for (let v = 0; v < vertexCount; v += 1) {
        const s = unpackVatVertexFrame(vatAtlas, c, v, localFrame);
        posePos[v * 3] = s.position[0] - cx;
        posePos[v * 3 + 1] = s.position[1] - cy;
        posePos[v * 3 + 2] = s.position[2] - cz;
        poseNorm[v * 3] = s.normal[0];
        poseNorm[v * 3 + 1] = s.normal[1];
        poseNorm[v * 3 + 2] = s.normal[2];
      }

      for (let vj = 0; vj < viewGridDim; vj += 1) {
        for (let vi = 0; vi < viewGridDim; vi += 1) {
          const u = (vi + 0.5) / viewGridDim;
          const v = (vj + 0.5) / viewGridDim;
          const viewDir = decodeHemiOctDirection(u, v);
          const upRef: CrowdVec3 = Math.abs(viewDir[1]) < 0.96 ? [0, 1, 0] : [1, 0, 0];
          const rx = upRef[1] * viewDir[2] - upRef[2] * viewDir[1];
          const ry = upRef[2] * viewDir[0] - upRef[0] * viewDir[2];
          const rz = upRef[0] * viewDir[1] - upRef[1] * viewDir[0];
          const [rightX, rightY, rightZ] = normalize3(rx, ry, rz);
          const upX = viewDir[1] * rightZ - viewDir[2] * rightY;
          const upY = viewDir[2] * rightX - viewDir[0] * rightZ;
          const upZ = viewDir[0] * rightY - viewDir[1] * rightX;

          depthBuf.fill(Infinity);
          const tileBaseX = vi * tileResolution;
          const tileBaseY = (layerIdx * viewGridDim + vj) * tileResolution;

          const splatPixel = (px: number, py: number, depth01: number, n0: number, n1: number, shade: number): void => {
            if (px < 0 || px >= tileResolution || py < 0 || py >= tileResolution) return;
            const dIdx = py * tileResolution + px;
            if (depth01 >= depthBuf[dIdx]!) return;
            depthBuf[dIdx] = depth01;
            const atlasIdx = ((tileBaseY + py) * atlasWidth + (tileBaseX + px)) * 4;
            const gray = Math.round(clamp(shade, 0.25, 1.0) * 255);
            albedoAtlas[atlasIdx] = gray;
            albedoAtlas[atlasIdx + 1] = gray;
            albedoAtlas[atlasIdx + 2] = gray;
            albedoAtlas[atlasIdx + 3] = 255;

            normalDepthAtlas[atlasIdx] = Math.round(clamp(n0 * 0.5 + 0.5, 0, 1) * 255);
            normalDepthAtlas[atlasIdx + 1] = Math.round(clamp(n1 * 0.5 + 0.5, 0, 1) * 255);
            normalDepthAtlas[atlasIdx + 2] = Math.round(clamp(depth01, 0, 1) * 255);
            normalDepthAtlas[atlasIdx + 3] = 255;
          };

          const triCount = indices ? Math.floor(indices.length / 3) : Math.floor(vertexCount / 3);
          for (let t = 0; t < triCount; t += 1) {
            const i0 = indices ? indices[t * 3]! : t * 3;
            const i1 = indices ? indices[t * 3 + 1]! : t * 3 + 1;
            const i2 = indices ? indices[t * 3 + 2]! : t * 3 + 2;

            const proj = (viIdx: number): [number, number, number, number, number] => {
              const p3 = viIdx * 3;
              const px = posePos[p3]!;
              const py = posePos[p3 + 1]!;
              const pz = posePos[p3 + 2]!;
              const sx = ((px * rightX + py * rightY + pz * rightZ) / boundingRadius * 0.5 + 0.5) * (tileResolution - 1);
              const sy = ((px * upX + py * upY + pz * upZ) / boundingRadius * 0.5 + 0.5) * (tileResolution - 1);
              const depth = 0.5 - (px * viewDir[0] + py * viewDir[1] + pz * viewDir[2]) / (2 * boundingRadius);
              const nx = poseNorm[p3]! * rightX + poseNorm[p3 + 1]! * rightY + poseNorm[p3 + 2]! * rightZ;
              const ny = poseNorm[p3]! * upX + poseNorm[p3 + 1]! * upY + poseNorm[p3 + 2]! * upZ;
              return [sx, sy, clamp(depth, 0, 1), nx, ny];
            };

            const [x0, y0, d0, nx0, ny0] = proj(i0);
            const [x1, y1, d1, nx1, ny1] = proj(i1);
            const [x2, y2, d2, nx2, ny2] = proj(i2);

            const minPx = Math.max(0, Math.floor(Math.min(x0, x1, x2)));
            const maxPx = Math.min(tileResolution - 1, Math.ceil(Math.max(x0, x1, x2)));
            const minPy = Math.max(0, Math.floor(Math.min(y0, y1, y2)));
            const maxPy = Math.min(tileResolution - 1, Math.ceil(Math.max(y0, y1, y2)));
            const denom = (y1 - y2) * (x0 - x2) + (x2 - x1) * (y0 - y2);
            if (Math.abs(denom) < 1e-6) continue;
            const invDenom = 1 / denom;

            for (let py = minPy; py <= maxPy; py += 1) {
              for (let px = minPx; px <= maxPx; px += 1) {
                const w0 = ((y1 - y2) * (px - x2) + (x2 - x1) * (py - y2)) * invDenom;
                const w1 = ((y2 - y0) * (px - x2) + (x0 - x2) * (py - y2)) * invDenom;
                const w2 = 1 - w0 - w1;
                if (w0 < -0.02 || w1 < -0.02 || w2 < -0.02) continue;
                const depth = w0 * d0 + w1 * d1 + w2 * d2;
                const n0 = w0 * nx0 + w1 * nx1 + w2 * nx2;
                const n1 = w0 * ny0 + w1 * ny1 + w2 * ny2;
                splatPixel(px, py, depth, n0, n1, 0.85);
              }
            }
          }
        }
      }
      layerIdx += 1;
    }
  }

  return {
    viewGridDim,
    poseFramesPerClip,
    clipCount,
    totalPoseLayers,
    tileResolution,
    atlasWidth,
    atlasHeight,
    boundingRadius,
    albedoAtlas,
    normalDepthAtlas
  };
}

const CROWD_IMPOSTOR_BINDINGS: readonly PortableShaderBinding[] = [
  { name: "u_viewProjection", kind: "mat4" },
  { name: "u_cameraPosition", kind: "vec3" },
  { name: "u_sunDirection", kind: "vec3" },
  { name: "u_sunColor", kind: "vec3" },
  { name: "u_skyColor", kind: "vec3" },
  { name: "u_time", kind: "float" },
  { name: "u_impostorLayout", kind: "vec4" }, // [viewGridDim, poseFramesPerClip, totalPoseLayers, boundingRadius]
  { name: "u_lodFadeParams", kind: "vec4" },  // [impostorStartDist, crossfadeWidth, cullDist, alphaCutoff]
  { name: "u_impostorAlbedo", kind: "texture2d" },
  { name: "u_impostorNormalDepth", kind: "texture2d" }
];

const CROWD_IMPOSTOR_VERT_GLSL = /* glsl */ `#version 300 es
precision highp float;
// wp10.crowd-impostor — dual WebGL2 + WebGPU 1-draw-call animated octahedral impostor far-LOD (10k-100k crowd).

layout(location = 0) in vec2 a_quad;              // [-1..1] x [-1..1]
layout(location = 1) in vec4 a_instancePosYaw;    // xyz = center, w = yaw
layout(location = 2) in vec4 a_instanceAnim;      // x = clipIdx, y = speed, z = excitement, w = phaseOffset
layout(location = 3) in vec4 a_instanceTintScale; // rgb = tint, w = scale

uniform mat4 u_viewProjection;
uniform vec3 u_cameraPosition;
uniform float u_time;
uniform vec4 u_impostorLayout;
uniform vec4 u_lodFadeParams;

out vec2 v_localUv;
out vec2 v_octUv;
out float v_poseLayer;
out float v_fade;
out vec3 v_tint;

vec2 a3dHemiOctEncode(vec3 d) {
  vec3 v = normalize(vec3(d.x, max(d.y, 0.0), d.z));
  float l1 = abs(v.x) + abs(v.y) + abs(v.z);
  vec2 p = v.xz / max(l1, 1e-6);
  return vec2(p.x + p.y, p.x - p.y) * 0.5 + 0.5;
}

void main() {
  vec3 center = a_instancePosYaw.xyz + vec3(0.0, u_impostorLayout.w * a_instanceTintScale.w * 0.72, 0.0);
  vec3 toCam = u_cameraPosition - center;
  float dist = length(toCam);
  vec3 horiz = vec3(toCam.x, 0.0, toCam.z);
  vec3 fwd = dot(horiz, horiz) > 1e-8 ? normalize(horiz) : vec3(0.0, 0.0, 1.0);
  vec3 right = normalize(cross(vec3(0.0, 1.0, 0.0), fwd));
  vec3 up = cross(fwd, right);

  float yaw = a_instancePosYaw.w;
  float c = cos(-yaw);
  float s = sin(-yaw);
  vec3 viewObj = vec3(toCam.x * c + toCam.z * s, toCam.y, -toCam.x * s + toCam.z * c);

  float radius = u_impostorLayout.w * a_instanceTintScale.w;
  vec3 worldPos = center + right * (a_quad.x * radius) + up * (a_quad.y * radius);

  float framesPerClip = max(u_impostorLayout.y, 1.0);
  float clipIdx = floor(a_instanceAnim.x + 0.5);
  float animF = floor(fract((u_time * max(a_instanceAnim.y, 0.25) + a_instanceAnim.w) * 0.5) * framesPerClip);
  v_poseLayer = clamp(clipIdx * framesPerClip + animF, 0.0, max(u_impostorLayout.z - 1.0, 0.0));

  float enterFade = smoothstep(u_lodFadeParams.x, u_lodFadeParams.x + max(u_lodFadeParams.y, 1.0), dist);
  float exitFade = 1.0 - smoothstep(u_lodFadeParams.z * 0.9, u_lodFadeParams.z, dist);
  v_fade = enterFade * exitFade;
  v_octUv = a3dHemiOctEncode(viewObj);
  v_localUv = a_quad * 0.5 + 0.5;
  v_tint = a_instanceTintScale.rgb;
  gl_Position = u_viewProjection * vec4(worldPos, 1.0);
}
`;

const CROWD_IMPOSTOR_FRAG_GLSL = /* glsl */ `#version 300 es
precision highp float;
// wp10.crowd-impostor — animated octahedral impostor fragment shader with Bayer crossfade & dynamic sun relighting.

in vec2 v_localUv;
in vec2 v_octUv;
in float v_poseLayer;
in float v_fade;
in vec3 v_tint;

uniform vec3 u_sunDirection;
uniform vec3 u_sunColor;
uniform vec3 u_skyColor;
uniform vec4 u_impostorLayout;
uniform vec4 u_lodFadeParams;
uniform sampler2D u_impostorAlbedo;
uniform sampler2D u_impostorNormalDepth;

out vec4 o_color;

float a3dCrowdBayer4(vec2 fc) {
  ivec2 p = ivec2(fc) & 3;
  const mat4 b = mat4(
     0.0,  8.0,  2.0, 10.0,
    12.0,  4.0, 14.0,  6.0,
     3.0, 11.0,  1.0,  9.0,
    15.0,  7.0, 13.0,  5.0
  );
  return (b[p.x][p.y] + 0.5) / 16.0;
}

void main() {
  if (a3dCrowdBayer4(gl_FragCoord.xy) > v_fade) discard;
  float g = max(u_impostorLayout.x, 1.0);
  float totalLayers = max(u_impostorLayout.z, 1.0);
  vec2 cell = clamp(floor(v_octUv * g), vec2(0.0), vec2(g - 1.0));
  vec2 tileUv = clamp(v_localUv, vec2(0.001), vec2(0.999));
  float atlasU = (cell.x + tileUv.x) / g;
  float atlasV = ((v_poseLayer * g + cell.y) + tileUv.y) / (g * totalLayers);
  vec2 uv = vec2(atlasU, atlasV);

  vec4 alb = texture(u_impostorAlbedo, uv);
  if (alb.a < u_lodFadeParams.w) discard;
  vec4 nd = texture(u_impostorNormalDepth, uv);
  vec2 nxy = nd.xy * 2.0 - 1.0;
  vec3 N = normalize(vec3(nxy, sqrt(max(1.0 - dot(nxy, nxy), 0.01))));
  vec3 L = normalize(u_sunDirection);
  float ndl = clamp((dot(N, L) + 0.25) / 1.25, 0.0, 1.0);
  vec3 hemi = mix(v_tint * 0.28, u_skyColor * 0.45, clamp(N.y * 0.5 + 0.5, 0.0, 1.0));
  o_color = vec4(alb.rgb * v_tint * (hemi + u_sunColor * ndl), 1.0);
}
`;

const CROWD_IMPOSTOR_VARYINGS_WGSL = /* wgsl */ `
struct CrowdImpostorVarying {
  @builtin(position) position: vec4<f32>,
  @location(0) localUv: vec2<f32>,
  @location(1) octUv: vec2<f32>,
  @location(2) poseLayer: f32,
  @location(3) fade: f32,
  @location(4) tint: vec3<f32>,
};`;

const CROWD_IMPOSTOR_VERT_WGSL = /* wgsl */ `
// wp10.crowd-impostor — dual WebGL2 + WebGPU 1-draw-call animated octahedral impostor far-LOD.
/* @aura3d-bindings */
${ZERO_TO_ONE_PROJECTION_WGSL}
${CROWD_IMPOSTOR_VARYINGS_WGSL}

fn a3dHemiOctEncode(d: vec3<f32>) -> vec2<f32> {
  let v = normalize(vec3<f32>(d.x, max(d.y, 0.0), d.z));
  let l1 = abs(v.x) + abs(v.y) + abs(v.z);
  let p = v.xz / max(l1, 1e-6);
  return vec2<f32>(p.x + p.y, p.x - p.y) * 0.5 + vec2<f32>(0.5);
}

@vertex fn vs_main(
  @location(0) a_quad: vec2<f32>,
  @location(1) a_instancePosYaw: vec4<f32>,
  @location(2) a_instanceAnim: vec4<f32>,
  @location(3) a_instanceTintScale: vec4<f32>
) -> CrowdImpostorVarying {
  var out: CrowdImpostorVarying;
  let center = a_instancePosYaw.xyz + vec3<f32>(0.0, aura.u_impostorLayout.w * a_instanceTintScale.w * 0.72, 0.0);
  let toCam = aura.u_cameraPosition - center;
  let dist = length(toCam);
  let horiz = vec3<f32>(toCam.x, 0.0, toCam.z);
  let fwd = select(vec3<f32>(0.0, 0.0, 1.0), normalize(horiz), dot(horiz, horiz) > 1e-8);
  let right = normalize(cross(vec3<f32>(0.0, 1.0, 0.0), fwd));
  let up = cross(fwd, right);

  let yaw = a_instancePosYaw.w;
  let c = cos(-yaw);
  let s = sin(-yaw);
  let viewObj = vec3<f32>(toCam.x * c + toCam.z * s, toCam.y, -toCam.x * s + toCam.z * c);

  let radius = aura.u_impostorLayout.w * a_instanceTintScale.w;
  let worldPos = center + right * (a_quad.x * radius) + up * (a_quad.y * radius);

  let framesPerClip = max(aura.u_impostorLayout.y, 1.0);
  let clipIdx = floor(a_instanceAnim.x + 0.5);
  let animF = floor(fract((aura.u_time * max(a_instanceAnim.y, 0.25) + a_instanceAnim.w) * 0.5) * framesPerClip);

  let enterFade = smoothstep(aura.u_lodFadeParams.x, aura.u_lodFadeParams.x + max(aura.u_lodFadeParams.y, 1.0), dist);
  let exitFade = 1.0 - smoothstep(aura.u_lodFadeParams.z * 0.9, aura.u_lodFadeParams.z, dist);

  out.poseLayer = clamp(clipIdx * framesPerClip + animF, 0.0, max(aura.u_impostorLayout.z - 1.0, 0.0));
  out.fade = enterFade * exitFade;
  out.octUv = a3dHemiOctEncode(viewObj);
  out.localUv = a_quad * 0.5 + vec2<f32>(0.5);
  out.tint = a_instanceTintScale.rgb;
  let clip = aura.u_viewProjection * vec4<f32>(worldPos, 1.0);
  out.position = vec4<f32>(clip.xy, ${rasterClipDepthWgsl("clip")}, clip.w);
  return out;
}
`;

const CROWD_IMPOSTOR_FRAG_WGSL = /* wgsl */ `
// wp10.crowd-impostor — animated octahedral impostor fragment shader.
/* @aura3d-bindings */
${CROWD_IMPOSTOR_VARYINGS_WGSL}

fn a3dCrowdBayer4(fc: vec2<f32>) -> f32 {
  let x = u32(fc.x) & 3u;
  let y = u32(fc.y) & 3u;
  let bayer = array<f32, 16>(
     0.0,  8.0,  2.0, 10.0,
    12.0,  4.0, 14.0,  6.0,
     3.0, 11.0,  1.0,  9.0,
    15.0,  7.0, 13.0,  5.0
  );
  return (bayer[y * 4u + x] + 0.5) / 16.0;
}

@fragment fn fs_main(in: CrowdImpostorVarying) -> @location(0) vec4<f32> {
  if (a3dCrowdBayer4(in.position.xy) > in.fade) { discard; }
  let g = max(aura.u_impostorLayout.x, 1.0);
  let totalLayers = max(aura.u_impostorLayout.z, 1.0);
  let cell = clamp(floor(in.octUv * g), vec2<f32>(0.0), vec2<f32>(g - 1.0));
  let tileUv = clamp(in.localUv, vec2<f32>(0.001), vec2<f32>(0.999));
  let uv = vec2<f32>((cell.x + tileUv.x) / g, ((in.poseLayer * g + cell.y) + tileUv.y) / (g * totalLayers));

  let alb = textureSampleLevel(u_impostorAlbedoTexture, u_impostorAlbedoSampler, uv, 0.0);
  if (alb.a < aura.u_lodFadeParams.w) { discard; }
  let nd = textureSampleLevel(u_impostorNormalDepthTexture, u_impostorNormalDepthSampler, uv, 0.0);
  let nxy = nd.xy * 2.0 - vec2<f32>(1.0);
  let N = normalize(vec3<f32>(nxy, sqrt(max(1.0 - dot(nxy, nxy), 0.01))));
  let L = normalize(aura.u_sunDirection);
  let ndl = clamp((dot(N, L) + 0.25) / 1.25, 0.0, 1.0);
  let hemi = mix(in.tint * 0.28, aura.u_skyColor * 0.45, clamp(N.y * 0.5 + 0.5, 0.0, 1.0));
  return vec4<f32>(alb.rgb * in.tint * (hemi + aura.u_sunColor * ndl), 1.0);
}
`;

export function createCrowdImpostorShaderSources(label = "wp10-crowd-impostor"): ShaderSources {
  return {
    label,
    marker: "wp10.crowd-impostor",
    vertex: CROWD_IMPOSTOR_VERT_GLSL,
    fragment: CROWD_IMPOSTOR_FRAG_GLSL,
    webgpu: {
      vertex: CROWD_IMPOSTOR_VERT_WGSL,
      fragment: CROWD_IMPOSTOR_FRAG_WGSL
    },
    portableBindings: CROWD_IMPOSTOR_BINDINGS
  };
}

// ===========================================================================
// 5. STADIUM SEAT GENERATOR & GPU CROWD CONTROLLER (10k–100k SPECTATORS)
// ===========================================================================

export interface StadiumSeatingOptions {
  readonly count: number;
  readonly innerRadius?: number;
  readonly rowSpacing?: number;
  readonly rowRise?: number;
  readonly seatSpacing?: number;
  readonly center?: CrowdVec3;
}

/**
 * Generates deterministic tiered elliptical stadium seating facing the arena center.
 */
export function generateStadiumSeats(options: StadiumSeatingOptions): {
  readonly positions: Float32Array;
  readonly yaws: Float32Array;
} {
  const count = options.count;
  if (!Number.isInteger(count) || count < 1 || count > CROWD_MAX_COUNT) {
    throw new RangeError(`generateStadiumSeats: count must be an integer in [1, ${CROWD_MAX_COUNT}]`);
  }
  const innerRadius = options.innerRadius ?? 22;
  const rowSpacing = options.rowSpacing ?? 1.05;
  const rowRise = options.rowRise ?? 0.52;
  const seatSpacing = options.seatSpacing ?? 0.68;
  const center = options.center ?? [0, 0, 0];
  if (innerRadius <= 0 || rowSpacing <= 0 || seatSpacing <= 0) {
    throw new RangeError("generateStadiumSeats: innerRadius, rowSpacing, and seatSpacing must be positive");
  }

  const positions = new Float32Array(count * 3);
  const yaws = new Float32Array(count);

  let placed = 0;
  let row = 0;
  while (placed < count) {
    const r = innerRadius + row * rowSpacing;
    const circumference = TAU * r;
    const seatsInRow = Math.max(8, Math.floor(circumference / seatSpacing));
    const y = center[1] + row * rowRise;
    for (let s = 0; s < seatsInRow && placed < count; s += 1) {
      const ang = (s / seatsInRow) * TAU;
      const x = center[0] + Math.cos(ang) * r * 1.18;
      const z = center[2] + Math.sin(ang) * r;
      positions[placed * 3] = x;
      positions[placed * 3 + 1] = y;
      positions[placed * 3 + 2] = z;
      // Face toward arena center.
      yaws[placed] = Math.atan2(center[0] - x, center[2] - z);
      placed += 1;
    }
    row += 1;
  }

  return { positions, yaws };
}

export interface GpuCrowdControllerOptions {
  readonly count?: number;
  readonly seats?: readonly CrowdVec3[];
  readonly clips?: readonly string[];
  readonly lodImpostorDistance?: number;
  readonly cullDistance?: number;
  readonly mode?: CrowdRenderMode;
  readonly excitement?: number;
  readonly seed?: number;
}

export interface CrowdLodClassification {
  readonly vatIndices: Uint32Array;
  readonly impostorIndices: Uint32Array;
  readonly culledCount: number;
  readonly vatCount: number;
  readonly impostorCount: number;
}

/**
 * Manages 10k–100k instanced stadium spectators with per-instance clip/phase
 * blending (`idle` ↔ `cheer` ↔ `wave`), travelling stadium Mexican-wave pulses,
 * and automatic VAT ↔ Animated Octahedral Impostor LOD partitioning.
 */
export class GpuCrowdController {
  readonly count: number;
  readonly clips: readonly string[];
  readonly mode: CrowdRenderMode;
  readonly lodImpostorDistance: number;
  readonly cullDistance: number;
  readonly seed: number;

  readonly positions: Float32Array;
  readonly yaws: Float32Array;
  readonly clipA: Uint8Array;
  readonly clipB: Uint8Array;
  readonly blendWeights: Float32Array;
  readonly phaseOffsets: Float32Array;
  readonly tints: Float32Array;
  readonly scales: Float32Array;

  private excitementLevel: number;
  private waveActive = false;
  private waveAngleRad = 0;
  private waveSpeedRad = 1.4;
  private waveWidthRad = 0.7;
  private simTime = 0;

  constructor(options: GpuCrowdControllerOptions = {}) {
    const mode: CrowdRenderMode = options.mode ?? "hybrid";
    if (mode !== "vat" && mode !== "octahedral-impostor" && mode !== "hybrid") {
      throw new RangeError(`GpuCrowdController: unsupported mode "${String(mode)}"`);
    }
    const count = options.seats ? options.seats.length : (options.count ?? 2000);
    if (!Number.isInteger(count) || count < 1 || count > CROWD_MAX_COUNT) {
      throw new RangeError(`GpuCrowdController: count must be an integer in [1, ${CROWD_MAX_COUNT}]`);
    }
    const lodImpostorDistance = options.lodImpostorDistance ?? 42;
    if (!Number.isFinite(lodImpostorDistance) || lodImpostorDistance <= 0) {
      throw new RangeError("GpuCrowdController: lodImpostorDistance must be a positive finite number");
    }
    const cullDistance = options.cullDistance ?? Math.max(250, lodImpostorDistance * 6);
    if (!Number.isFinite(cullDistance) || cullDistance < lodImpostorDistance) {
      throw new RangeError("GpuCrowdController: cullDistance must be >= lodImpostorDistance");
    }
    const clips = options.clips && options.clips.length > 0 ? options.clips : ["idle", "cheer", "wave"];
    const excitement = options.excitement ?? 0.35;
    if (!Number.isFinite(excitement) || excitement < 0 || excitement > 1) {
      throw new RangeError("GpuCrowdController: excitement must be in [0, 1]");
    }

    this.count = count;
    this.clips = clips;
    this.mode = mode;
    this.lodImpostorDistance = lodImpostorDistance;
    this.cullDistance = cullDistance;
    this.excitementLevel = excitement;
    this.seed = Number.isFinite(options.seed) ? Math.floor(options.seed!) : 64010;

    if (options.seats) {
      this.positions = new Float32Array(count * 3);
      this.yaws = new Float32Array(count);
      for (let i = 0; i < count; i += 1) {
        const s = options.seats[i]!;
        this.positions[i * 3] = s[0];
        this.positions[i * 3 + 1] = s[1];
        this.positions[i * 3 + 2] = s[2];
        this.yaws[i] = Math.atan2(-s[0], -s[2]);
      }
    } else {
      const seating = generateStadiumSeats({ count });
      this.positions = seating.positions;
      this.yaws = seating.yaws;
    }

    this.clipA = new Uint8Array(count);
    this.clipB = new Uint8Array(count);
    this.blendWeights = new Float32Array(count);
    this.phaseOffsets = new Float32Array(count);
    this.tints = new Float32Array(count * 3);
    this.scales = new Float32Array(count);

    const rng = mulberry32(this.seed);
    const palette: readonly CrowdRgb[] = [
      [0.86, 0.18, 0.22],
      [0.16, 0.42, 0.86],
      [0.94, 0.86, 0.22],
      [0.92, 0.94, 0.96],
      [0.18, 0.66, 0.36],
      [0.88, 0.48, 0.14],
      [0.24, 0.26, 0.32]
    ];
    const cheerIdx = Math.max(0, clips.indexOf("cheer"));

    for (let i = 0; i < count; i += 1) {
      this.clipA[i] = 0;
      this.clipB[i] = cheerIdx;
      this.blendWeights[i] = clamp(excitement * (0.65 + 0.7 * rng()), 0, 1);
      this.phaseOffsets[i] = rng() * 6.0;
      this.scales[i] = 0.9 + rng() * 0.2;
      const col = palette[Math.floor(rng() * palette.length)]!;
      const shift = 0.88 + rng() * 0.24;
      this.tints[i * 3] = clamp(col[0] * shift, 0, 1);
      this.tints[i * 3 + 1] = clamp(col[1] * shift, 0, 1);
      this.tints[i * 3 + 2] = clamp(col[2] * shift, 0, 1);
    }
  }

  get time(): number {
    return this.simTime;
  }

  get excitement(): number {
    return this.excitementLevel;
  }

  setExcitement(level: number): void {
    if (!Number.isFinite(level) || level < 0 || level > 1) {
      throw new RangeError("GpuCrowdController.setExcitement: level must be in [0, 1]");
    }
    this.excitementLevel = level;
  }

  triggerStadiumWave(startAngleRad = 0, angularSpeedRad = 1.6, widthRad = 0.75): void {
    if (!Number.isFinite(startAngleRad) || !Number.isFinite(angularSpeedRad) || !Number.isFinite(widthRad) || widthRad <= 0) {
      throw new RangeError("GpuCrowdController.triggerStadiumWave: invalid wave parameters");
    }
    this.waveActive = true;
    this.waveAngleRad = startAngleRad;
    this.waveSpeedRad = angularSpeedRad;
    this.waveWidthRad = widthRad;
  }

  stopStadiumWave(): void {
    this.waveActive = false;
  }

  step(dt: number): void {
    if (!Number.isFinite(dt) || dt < 0) {
      throw new RangeError("GpuCrowdController.step: dt must be non-negative and finite");
    }
    this.simTime += dt;
    if (this.waveActive) {
      this.waveAngleRad = (this.waveAngleRad + this.waveSpeedRad * dt) % TAU;
    }

    const cheerIdx = Math.max(0, this.clips.indexOf("cheer"));
    const waveIdx = Math.max(0, this.clips.indexOf("wave"));

    for (let i = 0; i < this.count; i += 1) {
      if (this.waveActive && waveIdx > 0) {
        const px = this.positions[i * 3]!;
        const pz = this.positions[i * 3 + 2]!;
        const seatAng = Math.atan2(pz, px);
        let diff = ((seatAng - this.waveAngleRad + Math.PI * 3) % TAU) - Math.PI;
        diff = Math.abs(diff);
        if (diff < this.waveWidthRad) {
          const w = 0.5 + 0.5 * Math.cos((diff / this.waveWidthRad) * Math.PI);
          this.clipA[i] = cheerIdx;
          this.clipB[i] = waveIdx;
          this.blendWeights[i] = clamp(w, 0, 1);
          continue;
        }
      }
      this.clipA[i] = 0;
      this.clipB[i] = cheerIdx;
      const target = clamp(this.excitementLevel + 0.15 * Math.sin(this.simTime * 1.4 + this.phaseOffsets[i]!), 0, 1);
      this.blendWeights[i] = this.blendWeights[i]! + (target - this.blendWeights[i]!) * Math.min(1, dt * 4.0);
    }
  }

  classifyLod(cameraPosition: CrowdVec3): CrowdLodClassification {
    const cx = cameraPosition[0];
    const cy = cameraPosition[1];
    const cz = cameraPosition[2];
    const impSq = this.lodImpostorDistance * this.lodImpostorDistance;
    const cullSq = this.cullDistance * this.cullDistance;

    const vat: number[] = [];
    const imp: number[] = [];
    let culled = 0;

    for (let i = 0; i < this.count; i += 1) {
      const dx = this.positions[i * 3]! - cx;
      const dy = this.positions[i * 3 + 1]! - cy;
      const dz = this.positions[i * 3 + 2]! - cz;
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 > cullSq) {
        culled += 1;
        continue;
      }
      if (this.mode === "vat") {
        vat.push(i);
      } else if (this.mode === "octahedral-impostor") {
        imp.push(i);
      } else if (d2 <= impSq) {
        vat.push(i);
      } else {
        imp.push(i);
      }
    }

    return {
      vatIndices: Uint32Array.from(vat),
      impostorIndices: Uint32Array.from(imp),
      culledCount: culled,
      vatCount: vat.length,
      impostorCount: imp.length
    };
  }

  /**
   * Pack `[posX, posY, posZ, yaw, clipA, clipB, blendWeight, phaseOffset, r, g, b, scale]`
   * (12 floats per spectator) for 1-draw-call instanced VAT or Impostor rendering.
   */
  packInstanceBuffer(indices?: Uint32Array): Float32Array {
    const n = indices ? indices.length : this.count;
    const out = new Float32Array(n * 12);
    for (let k = 0; k < n; k += 1) {
      const i = indices ? indices[k]! : k;
      const o = k * 12;
      out[o] = this.positions[i * 3]!;
      out[o + 1] = this.positions[i * 3 + 1]!;
      out[o + 2] = this.positions[i * 3 + 2]!;
      out[o + 3] = this.yaws[i]!;
      out[o + 4] = this.clipA[i]!;
      out[o + 5] = this.clipB[i]!;
      out[o + 6] = this.blendWeights[i]!;
      out[o + 7] = this.phaseOffsets[i]!;
      out[o + 8] = this.tints[i * 3]!;
      out[o + 9] = this.tints[i * 3 + 1]!;
      out[o + 10] = this.tints[i * 3 + 2]!;
      out[o + 11] = this.scales[i]!;
    }
    return out;
  }
}
