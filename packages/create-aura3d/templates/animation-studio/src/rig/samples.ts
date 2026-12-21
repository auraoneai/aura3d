/**
 * rig/samples.ts — pure types + codec for `rig-samples.json` (schema `aura3d.rig-samples/1.0`).
 *
 * `scripts/render-live.ts` writes this file next to `plate-manifest.json`: for every rendered
 * frame it records the WORLD position of every skeletal joint of every character (Float32 xyz per
 * bone, little-endian, base64) plus the contact target surfaces the document's `ContactSpec`s point
 * at (ground plane, prop boxes from `assets inspect` bounds, other characters' bones as capsules).
 * The rig-integrity and contact gates (`tools/animation-studio-rig-integrity-gate`,
 * `tools/animation-studio-contact-gate`) and contact Foley read only this file.
 *
 * Units: scene units are metres. Times are seconds on the episode clock.
 *
 * No `@aura3d/*` import, no Node-only API: the codec runs in the browser route and in Node.
 */
import type { ContactSpec } from "../episode-document.js";

export const RIG_SAMPLES_SCHEMA = "aura3d.rig-samples/1.0" as const;

export type RigVec3 = readonly [number, number, number];
export type RigQuat = readonly [number, number, number, number];

/** One rendered frame: world positions of every bone, `bones.length * 3` Float32 values, base64. */
export interface RigFrameSample {
  readonly t: number;
  readonly positions: string;
}

export interface RigCharacterSamples {
  readonly characterId: string;
  /** Skeletal joint names (union of the GLB's skins), in a fixed order for every frame. */
  readonly bones: readonly string[];
  /** Index into `bones` of each bone's nearest ancestor joint, or -1 for a skeleton root. */
  readonly parents: readonly number[];
  /** Bones tagged `stretch` in rig metadata (glTF node extras); excluded from the drift gate. */
  readonly stretchBones?: readonly string[];
  /**
   * Per bone (same order as `bones`), metres at render scale: vertical distance from the joint down
   * to the lowest bind-pose vertex it dominantly skins (sole depth under an ankle, half hand thickness
   * under a palm). The contact gate subtracts the effector's mean offset so the gap is skin → surface,
   * not joint → surface. Omitted when the rig exposes no skinned vertices.
   */
  readonly skinOffsetsM?: readonly number[];
  readonly frames: readonly RigFrameSample[];
}

/** Ground plane `y = height` with normal +Y. */
export interface GroundTargetSample {
  readonly t: number;
  readonly height: number;
}
/** World-axis-aligned box. */
export interface AabbTargetSample {
  readonly t: number;
  readonly min: RigVec3;
  readonly max: RigVec3;
}
/** Oriented box: `rotation` (unit quaternion xyzw) maps box-local axes to world. */
export interface ObbTargetSample {
  readonly t: number;
  readonly center: RigVec3;
  readonly halfExtents: RigVec3;
  readonly rotation: RigQuat;
}
/** Capsule around segment a→b with `radius`. */
export interface CapsuleTargetSample {
  readonly t: number;
  readonly a: RigVec3;
  readonly b: RigVec3;
  readonly radius: number;
}

interface ContactTargetBase {
  /** `ground`, `prop:<propId>`, `prop:<propId>#<surface>` or `character:<characterId>:<bone>` — see {@link contactTargetId}. */
  readonly id: string;
  /** Where the surface came from (e.g. `aura.assets.json boundsMetadata`, `rig-samples bone capsule`). */
  readonly source?: string;
}

/**
 * Contact target surface samples. Sample-and-hold: the sample used for frame time `t` is the latest
 * sample with `sample.t <= t` (a static prop or the ground needs one sample at the first frame).
 */
export type ContactTargetSamples =
  | (ContactTargetBase & { readonly kind: "ground"; readonly samples: readonly GroundTargetSample[] })
  | (ContactTargetBase & { readonly kind: "aabb"; readonly samples: readonly AabbTargetSample[] })
  | (ContactTargetBase & { readonly kind: "obb"; readonly samples: readonly ObbTargetSample[] })
  | (ContactTargetBase & { readonly kind: "capsule"; readonly samples: readonly CapsuleTargetSample[] });

export type ContactTargetKind = ContactTargetSamples["kind"];

/** A `ContactSpec` copied from the document with the character that owns it, so the file is self-contained. */
export interface DeclaredContact {
  readonly characterId: string;
  readonly shotId: string;
  readonly spec: ContactSpec;
}

export interface RigSamplesFile {
  readonly schema: typeof RIG_SAMPLES_SCHEMA;
  readonly fps: number;
  readonly frameCount: number;
  /** Always "m": scene units are metres. */
  readonly units: "m";
  /** Rendered `--range` in seconds when the render covered only part of the episode. */
  readonly range?: readonly [number, number];
  readonly characters: readonly RigCharacterSamples[];
  readonly contactTargets: readonly ContactTargetSamples[];
  /** Contacts declared in the rendered document (`blocking[].shots[].contacts`). */
  readonly contacts: readonly DeclaredContact[];
  /**
   * Characters the live route reported as loaded (ready proof). The rig-integrity gate fails when
   * any of them has no samples, so a collector that silently returns nothing cannot pass.
   */
  readonly expectedCharacters: readonly string[];
  /** `player-hook` when `__auraCollectRigSamples__` was available; `unavailable` otherwise. */
  readonly collector: "player-hook" | "unavailable";
}

// ---------------------------------------------------------------------------
// §II.2.2 gate records (written next to plate-manifest.json by the gates and render-live)
// ---------------------------------------------------------------------------
export interface BoneDriftReport {
  readonly schema: "aura3d.bone-drift/1.0";
  readonly passed: boolean;
  readonly maxDriftPct: number;
  readonly worst: readonly {
    readonly characterId: string;
    readonly bone: string;
    readonly t: number;
    readonly restLen: number;
    readonly len: number;
    readonly driftPct: number;
  }[];
}

export interface ContactReport {
  readonly schema: "aura3d.contact/1.0";
  readonly passed: boolean;
  readonly contacts: readonly {
    readonly id: string;
    readonly characterId: string;
    readonly effector: string;
    readonly target: string;
    readonly window: readonly [number, number];
    readonly minGapMm: number;
    readonly maxGapMm: number;
    readonly slipMm: number;
    readonly passed: boolean;
  }[];
}

export const BONE_DRIFT_REPORT_FILE = "bone-drift.json";
export const CONTACT_REPORT_FILE = "contact.json";
export const RIG_SAMPLES_FILE = "rig-samples.json";

// ---------------------------------------------------------------------------
// Target ids
// ---------------------------------------------------------------------------
/** The `contactTargets[].id` a `ContactSpec.target` resolves to. */
export function contactTargetId(target: ContactSpec["target"]): string {
  if (target.kind === "ground") return "ground";
  if (target.kind === "prop") return target.surface ? `prop:${target.propId}#${target.surface}` : `prop:${target.propId}`;
  return `character:${target.characterId}:${target.bone}`;
}

// ---------------------------------------------------------------------------
// Portable base64 Float32 codec (little-endian; no Buffer / btoa dependency)
// ---------------------------------------------------------------------------
const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const B64_LOOKUP: Int16Array = (() => {
  const table = new Int16Array(128).fill(-1);
  for (let i = 0; i < B64.length; i += 1) table[B64.charCodeAt(i)] = i;
  return table;
})();

export function bytesToBase64(bytes: Uint8Array): string {
  let out = "";
  let i = 0;
  for (; i + 2 < bytes.length; i += 3) {
    const n = (bytes[i]! << 16) | (bytes[i + 1]! << 8) | bytes[i + 2]!;
    out += B64[(n >> 18) & 63]! + B64[(n >> 12) & 63]! + B64[(n >> 6) & 63]! + B64[n & 63]!;
  }
  const rest = bytes.length - i;
  if (rest === 1) {
    const n = bytes[i]! << 16;
    out += `${B64[(n >> 18) & 63]!}${B64[(n >> 12) & 63]!}==`;
  } else if (rest === 2) {
    const n = (bytes[i]! << 16) | (bytes[i + 1]! << 8);
    out += `${B64[(n >> 18) & 63]!}${B64[(n >> 12) & 63]!}${B64[(n >> 6) & 63]!}=`;
  }
  return out;
}

export function base64ToBytes(b64: string): Uint8Array {
  const clean = b64.replace(/\s+/g, "");
  if (clean.length % 4 !== 0) throw new Error(`rig-samples: base64 length ${clean.length} is not a multiple of 4`);
  const pad = clean.endsWith("==") ? 2 : clean.endsWith("=") ? 1 : 0;
  const out = new Uint8Array((clean.length / 4) * 3 - pad);
  let o = 0;
  for (let i = 0; i < clean.length; i += 4) {
    const c = [0, 1, 2, 3].map((k) => {
      const ch = clean.charCodeAt(i + k);
      if (ch === 61) return 0; // "="
      const v = ch < 128 ? B64_LOOKUP[ch]! : -1;
      if (v < 0) throw new Error(`rig-samples: invalid base64 character at ${i + k}`);
      return v;
    });
    const n = (c[0]! << 18) | (c[1]! << 12) | (c[2]! << 6) | c[3]!;
    if (o < out.length) out[o++] = (n >> 16) & 255;
    if (o < out.length) out[o++] = (n >> 8) & 255;
    if (o < out.length) out[o++] = n & 255;
  }
  return out;
}

/** Encode numbers as little-endian Float32, base64. */
export function encodeFloat32Base64(values: ArrayLike<number>): string {
  const bytes = new Uint8Array(values.length * 4);
  const view = new DataView(bytes.buffer);
  for (let i = 0; i < values.length; i += 1) view.setFloat32(i * 4, Number(values[i]), true);
  return bytesToBase64(bytes);
}

/** Decode little-endian Float32 base64 back to a Float32Array. */
export function decodeFloat32Base64(b64: string): Float32Array {
  const bytes = base64ToBytes(b64);
  if (bytes.length % 4 !== 0) throw new Error(`rig-samples: ${bytes.length} bytes is not a whole number of Float32 values`);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const out = new Float32Array(bytes.length / 4);
  for (let i = 0; i < out.length; i += 1) out[i] = view.getFloat32(i * 4, true);
  return out;
}

/** Encode one frame of bone world positions (`[x0,y0,z0,x1,...]`, metres). */
export function encodeRigFrame(t: number, positions: ArrayLike<number>): RigFrameSample {
  return { t: Number(t.toFixed(4)), positions: encodeFloat32Base64(positions) };
}

/** Decoded frame: `positions[i*3..i*3+2]` is bone `i`'s world position. */
export interface DecodedRigFrame {
  readonly t: number;
  readonly positions: Float32Array;
}

/** Decode every frame of a character, checking each holds exactly `bones.length * 3` values. */
export function decodeCharacterFrames(character: RigCharacterSamples): DecodedRigFrame[] {
  const expected = character.bones.length * 3;
  return character.frames.map((frame, index) => {
    const positions = decodeFloat32Base64(frame.positions);
    if (positions.length !== expected) {
      throw new Error(
        `rig-samples: ${character.characterId} frame ${index} (t=${frame.t}) has ${positions.length} values, expected ${expected} (${character.bones.length} bones × 3)`
      );
    }
    return { t: frame.t, positions };
  });
}

export function bonePosition(frame: DecodedRigFrame, boneIndex: number): RigVec3 {
  const o = boneIndex * 3;
  return [frame.positions[o]!, frame.positions[o + 1]!, frame.positions[o + 2]!];
}

// ---------------------------------------------------------------------------
// Parse / validate
// ---------------------------------------------------------------------------
export interface RigSamplesParseResult {
  readonly file: RigSamplesFile | null;
  readonly errors: readonly string[];
}

function isNum(v: unknown): v is number {
  return typeof v === "number" && Number.isFinite(v);
}
function isVec3(v: unknown): boolean {
  return Array.isArray(v) && v.length === 3 && v.every(isNum);
}

/** Structural validation of a parsed `rig-samples.json`. Never throws; returns `file: null` with errors when invalid. */
export function parseRigSamples(json: unknown): RigSamplesParseResult {
  const errors: string[] = [];
  if (!json || typeof json !== "object") return { file: null, errors: ["rig-samples is not a JSON object"] };
  const o = json as Record<string, unknown>;
  if (o.schema !== RIG_SAMPLES_SCHEMA) errors.push(`rig-samples schema must be "${RIG_SAMPLES_SCHEMA}" (got ${JSON.stringify(o.schema)})`);
  if (!isNum(o.fps) || (o.fps as number) <= 0) errors.push("rig-samples fps must be a positive number");
  if (!Array.isArray(o.characters)) errors.push("rig-samples characters must be an array");
  if (!Array.isArray(o.contactTargets)) errors.push("rig-samples contactTargets must be an array");
  if (!Array.isArray(o.contacts)) errors.push("rig-samples contacts must be an array");
  if (!Array.isArray(o.expectedCharacters) || !o.expectedCharacters.every((c) => typeof c === "string")) {
    errors.push("rig-samples expectedCharacters must be a string array");
  }
  if (o.collector !== "player-hook" && o.collector !== "unavailable") errors.push('rig-samples collector must be "player-hook" or "unavailable"');
  if (o.range !== undefined && !(Array.isArray(o.range) && o.range.length === 2 && o.range.every(isNum))) {
    errors.push("rig-samples range must be [start, end] seconds");
  }
  if (errors.length > 0) return { file: null, errors };

  for (const [ci, c] of (o.characters as unknown[]).entries()) {
    const ch = c as Partial<RigCharacterSamples> | null;
    const label = `characters[${ci}]`;
    if (!ch || typeof ch.characterId !== "string" || !ch.characterId) {
      errors.push(`${label}.characterId must be a non-empty string`);
      continue;
    }
    if (!Array.isArray(ch.bones) || !ch.bones.every((b) => typeof b === "string")) errors.push(`${label}.bones must be a string array`);
    if (!Array.isArray(ch.parents) || ch.parents.length !== (ch.bones?.length ?? -1)) {
      errors.push(`${label}.parents must have one entry per bone`);
    } else if (!ch.parents.every((p) => Number.isInteger(p) && p >= -1 && p < ch.parents!.length)) {
      errors.push(`${label}.parents entries must be -1 or a bone index`);
    }
    if (ch.skinOffsetsM !== undefined && (!Array.isArray(ch.skinOffsetsM) || ch.skinOffsetsM.length !== (ch.bones?.length ?? -1) || !ch.skinOffsetsM.every(isNum))) {
      errors.push(`${label}.skinOffsetsM must hold one finite number per bone`);
    }
    if (!Array.isArray(ch.frames)) errors.push(`${label}.frames must be an array`);
    else {
      for (const [fi, f] of ch.frames.entries()) {
        if (!f || !isNum(f.t) || typeof f.positions !== "string") {
          errors.push(`${label}.frames[${fi}] must be { t: number, positions: base64 }`);
          break;
        }
      }
    }
  }
  for (const [ti, raw] of (o.contactTargets as unknown[]).entries()) {
    const target = raw as { id?: unknown; kind?: unknown; samples?: unknown } | null;
    const label = `contactTargets[${ti}]`;
    if (!target || typeof target.id !== "string" || !target.id) {
      errors.push(`${label}.id must be a non-empty string`);
      continue;
    }
    if (!Array.isArray(target.samples)) {
      errors.push(`${label}.samples must be an array`);
      continue;
    }
    const samples = target.samples as Record<string, unknown>[];
    const ok = (pred: (s: Record<string, unknown>) => boolean): boolean => samples.every((s) => s && isNum(s.t) && pred(s));
    const valid =
      target.kind === "ground"
        ? ok((s) => isNum(s.height))
        : target.kind === "aabb"
          ? ok((s) => isVec3(s.min) && isVec3(s.max))
          : target.kind === "obb"
            ? ok((s) => isVec3(s.center) && isVec3(s.halfExtents) && Array.isArray(s.rotation) && s.rotation.length === 4 && s.rotation.every(isNum))
            : target.kind === "capsule"
              ? ok((s) => isVec3(s.a) && isVec3(s.b) && isNum(s.radius) && (s.radius as number) >= 0)
              : false;
    if (!valid) errors.push(`${label} (${target.id}) has an unknown kind or malformed samples`);
  }
  for (const [di, raw] of (o.contacts as unknown[]).entries()) {
    const d = raw as Partial<DeclaredContact> | null;
    if (!d || typeof d.characterId !== "string" || !d.spec || typeof d.spec.id !== "string") {
      errors.push(`contacts[${di}] must be { characterId, shotId, spec: ContactSpec }`);
    }
  }
  return errors.length > 0 ? { file: null, errors } : { file: json as RigSamplesFile, errors: [] };
}

// ---------------------------------------------------------------------------
// Player hook contract (`window.__auraRigSampleLayout__()` / `window.__auraCollectRigSamples__(t)`)
// ---------------------------------------------------------------------------
/** Per-character skeleton layout the player reports once (after the first seek). */
export interface RigCharacterLayout {
  readonly characterId: string;
  readonly bones: readonly string[];
  readonly parents: readonly number[];
  readonly stretchBones: readonly string[];
  /** Per bone, metres at render scale (see {@link RigCharacterSamples.skinOffsetsM}); empty when unknown. */
  readonly skinOffsetsM: readonly number[];
  /** Per bone, metres at render scale: capsule radius around joint → first child. Empty when unknown. */
  readonly capsuleRadiiM: readonly number[];
}

export interface RigSampleLayout {
  readonly characters: readonly RigCharacterLayout[];
  /** Ground plane height the player stages characters on (metres). */
  readonly groundHeight: number;
}

/** One frame from the player: bone world positions per character + prop boxes at that frame. */
export interface RigFrameCollect {
  readonly t: number;
  readonly characters: readonly { readonly characterId: string; readonly positions: string }[];
  /** World AABB per prop placement, from the prop GLB's mesh bounds under its placement transform. */
  readonly props: readonly { readonly propId: string; readonly placement: number; readonly min: RigVec3; readonly max: RigVec3 }[];
}
