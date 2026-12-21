// WP-3b lean pure core for minimal startup bundles (`createAuraApp`, `scene`,
// `camera`, `primitives`, `environments`, `material`). Zero runtime imports
// from `@aura3d/rendering`, `@aura3d/assets`, `compiler/`, or `nodes/scene.ts`.

import { getLookLowering, getScatterLowering, getSunLowering } from "./sceneMath.lookLowering.js";
import type {
  AuraAnimationSpec,
  AuraCustomMaterialSpec,
  AuraEffectNode,
  AuraLabelNode,
  AuraModelNode,
  AuraPrimitiveNode,
  AuraSceneNode,
  AuraTextureRef,
  AuraTextureTransform,
  AuraTransformSpec,
  AuraVec3
} from "./nodes/types.js";
import type { GltfBounds } from "./nodes/types/runtime.js";
import { AURA_NORMALIZED_MODEL_MAX_DIMENSION } from "./SceneGroundingUtils.js";
import { assertLegacyPivotHierarchySupported, assertValidPivot, hasNonzeroPivot } from "./pivotGuard.js";
import { AuraRuntimeError } from "../contracts/runtimeError.js";

export const PURE_COLOR_ERROR_CLASS_KEY = Symbol.for("aura3d.color.parseErrorClass");
export const FULL_COLOR_PARSER_KEY = Symbol.for("aura3d.color.fullParser");
export const CUSTOM_SPEC_ASSERT_KEY = Symbol.for("aura3d.material.assertCustomSpec");
export const QR_FLAGS_RESOLVER_KEY = Symbol.for("aura3d.flags.resolveQrFlags");

export interface FullColorParserBridge {
  readonly parseSrgb: (color: string | number) => readonly [number, number, number, number];
  readonly parseLinear: (color: string | number) => readonly [number, number, number, number];
  readonly assertOption: (value: unknown, where: string) => void;
}

class PureAuraColorParseError extends Error {
  readonly code = "COLOR_INVALID";
  readonly where: string | undefined;
  constructor(public readonly input: unknown, where?: string) {
    super(
      `AuraColorParseError:${String(input)}${where ? ` (used in ${where})` : ""}; COLOR_INVALID: use #rgb, #rrggbb, #rrggbbaa, rgb(), hsl(), oklch(), a CSS colour name, or a 0xRRGGBB number`
    );
    this.name = "AuraColorParseError";
    this.where = where;
  }
}

function createColorParseError(input: unknown, where?: string): Error {
  const Registered = (globalThis as Record<symbol, (new (input: unknown, where?: string) => Error) | undefined>)[
    PURE_COLOR_ERROR_CLASS_KEY
  ];
  return Registered ? new Registered(input, where) : new PureAuraColorParseError(input, where);
}

export function srgbToLinearChannelPure(value: number): number {
  const c = Math.min(1, Math.max(0, value));
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

const BASIC_NAMED_COLORS: Readonly<Record<string, number>> = {
  black: 0x000000, white: 0xffffff, red: 0xff0000, green: 0x008000, lime: 0x00ff00,
  blue: 0x0000ff, yellow: 0xffff00, cyan: 0x00ffff, aqua: 0x00ffff, magenta: 0xff00ff,
  fuchsia: 0xff00ff, orange: 0xffa500, purple: 0x800080, gray: 0x808080, grey: 0x808080,
  silver: 0xc0c0c0, navy: 0x000080, teal: 0x008080, olive: 0x808000, maroon: 0x800000
};

function parseMinimalSrgb(color: string | number): readonly [number, number, number, number] {
  if (typeof color === "number" && Number.isFinite(color) && color >= 0) {
    const v = color >>> 0;
    return color > 0xffffff
      ? [((v >> 24) & 0xff) / 255, ((v >> 16) & 0xff) / 255, ((v >> 8) & 0xff) / 255, (v & 0xff) / 255]
      : [((v >> 16) & 0xff) / 255, ((v >> 8) & 0xff) / 255, (v & 0xff) / 255, 1];
  }
  if (typeof color !== "string") throw createColorParseError(color);
  const input = color.trim();
  const hex = /^#([0-9a-f]+)$/i.exec(input)?.[1];
  if (hex) {
    if (hex.length === 6) {
      const v = Number.parseInt(hex, 16);
      return [((v >> 16) & 0xff) / 255, ((v >> 8) & 0xff) / 255, (v & 0xff) / 255, 1];
    }
    if (hex.length === 3 || hex.length === 4) {
      return [
        parseInt(hex[0]! + hex[0]!, 16) / 255,
        parseInt(hex[1]! + hex[1]!, 16) / 255,
        parseInt(hex[2]! + hex[2]!, 16) / 255,
        hex.length === 4 ? parseInt(hex[3]! + hex[3]!, 16) / 255 : 1
      ];
    }
    if (hex.length === 8) {
      const v = Number.parseInt(hex, 16), rgb = v >>> 8;
      return [((rgb >> 16) & 0xff) / 255, ((rgb >> 8) & 0xff) / 255, (rgb & 0xff) / 255, (v & 0xff) / 255];
    }
    throw createColorParseError(color);
  }
  const lower = input.toLowerCase();
  if (lower === "transparent") return [0, 0, 0, 0];
  const named = BASIC_NAMED_COLORS[lower];
  if (named !== undefined) return [((named >> 16) & 0xff) / 255, ((named >> 8) & 0xff) / 255, (named & 0xff) / 255, 1];
  const rgbMatch = /^rgba?\(([^)]+)\)$/i.exec(input);
  if (rgbMatch) {
    const parts = rgbMatch[1]!.replace("/", " ").split(/[\s,]+/).filter(Boolean);
    if (parts.length === 3 || parts.length === 4) {
      const ch = (t: string): number => {
        const pct = t.endsWith("%");
        const n = Number(pct ? t.slice(0, -1) : t);
        if (!Number.isFinite(n)) throw createColorParseError(color);
        return Math.max(0, Math.min(1, pct ? n / 100 : n / 255));
      };
      const a = parts[3] === undefined ? 1 : parts[3]!.endsWith("%") ? Number(parts[3]!.slice(0, -1)) / 100 : Number(parts[3]!);
      if (!Number.isFinite(a)) throw createColorParseError(color);
      return [ch(parts[0]!), ch(parts[1]!), ch(parts[2]!), Math.max(0, Math.min(1, a))];
    }
  }
  const hslMatch = /^hsla?\(([^)]+)\)$/i.exec(input);
  if (hslMatch) {
    const parts = hslMatch[1]!.replace("/", " ").split(/[\s,]+/).filter(Boolean);
    if (parts.length === 3 || parts.length === 4) {
      const hStr = parts[0]!.toLowerCase();
      const hDeg = hStr.endsWith("deg") ? Number(hStr.slice(0, -3)) : hStr.endsWith("turn") ? Number(hStr.slice(0, -4)) * 360 : hStr.endsWith("rad") ? (Number(hStr.slice(0, -3)) * 180) / Math.PI : hStr.endsWith("grad") ? Number(hStr.slice(0, -4)) * 0.9 : Number(hStr);
      const s = Number(parts[1]!.replace(/%$/, "")) / 100;
      const l = Number(parts[2]!.replace(/%$/, "")) / 100;
      const a = parts[3] === undefined ? 1 : parts[3]!.endsWith("%") ? Number(parts[3]!.slice(0, -1)) / 100 : Number(parts[3]!);
      if (Number.isFinite(hDeg) && Number.isFinite(s) && Number.isFinite(l) && Number.isFinite(a)) {
        const sc = Math.max(0, Math.min(1, s)), lc = Math.max(0, Math.min(1, l));
        const h = (((hDeg % 360) + 360) % 360) / 60, c = (1 - Math.abs(2 * lc - 1)) * sc, x = c * (1 - Math.abs((h % 2) - 1)), m = lc - c / 2;
        const [r, g, b] = h < 1 ? [c, x, 0] : h < 2 ? [x, c, 0] : h < 3 ? [0, c, x] : h < 4 ? [0, x, c] : h < 5 ? [x, 0, c] : [c, 0, x];
        return [r + m, g + m, b + m, Math.max(0, Math.min(1, a))];
      }
    }
  }
  throw createColorParseError(color);
}

export function parsePureAuraColorSrgb(color: string | number): readonly [number, number, number, number] {
  const full = (globalThis as Record<symbol, FullColorParserBridge | undefined>)[FULL_COLOR_PARSER_KEY];
  return full ? full.parseSrgb(color) : parseMinimalSrgb(color);
}

export function parsePureAuraColorLinear(color: string | number): readonly [number, number, number, number] {
  const full = (globalThis as Record<symbol, FullColorParserBridge | undefined>)[FULL_COLOR_PARSER_KEY];
  if (full) return full.parseLinear(color);
  const [r, g, b, a] = parseMinimalSrgb(color);
  return [srgbToLinearChannelPure(r), srgbToLinearChannelPure(g), srgbToLinearChannelPure(b), a];
}

export function assertPureAuraColorOption(value: unknown, where: string): void {
  const full = (globalThis as Record<symbol, FullColorParserBridge | undefined>)[FULL_COLOR_PARSER_KEY];
  if (full) {
    full.assertOption(value, where);
    return;
  }
  if (value === undefined || (typeof value !== "string" && typeof value !== "number")) return;
  try {
    parseMinimalSrgb(value);
  } catch {
    throw createColorParseError(value, where);
  }
}

export function resolveQrFlagOnPure(flag: string, input: { readonly url?: string; readonly env?: Record<string, string | undefined> } = {}): boolean {
  const resolver = (globalThis as Record<symbol, ((i: unknown) => { on(name: string): boolean }) | undefined>)[QR_FLAGS_RESOLVER_KEY];
  if (resolver) return resolver(input).on(flag);
  const direct = input.env?.[flag];
  if (direct === "0" || direct === "false" || direct === "off") return false;
  if (input.env?.A3D_QR === "none") return false;
  return true;
}

export interface PureCameraClippingOptions {
  readonly near?: number;
  readonly far?: number;
  readonly mode?: string;
  readonly depth?: { readonly mode?: "standard" | "reversed" | "logarithmic"; readonly clipRange?: "minus-one-to-one" | "zero-to-one"; readonly allowFallback?: boolean };
}

export function resolveCameraClippingPure(options: PureCameraClippingOptions): { near: number; far: number } {
  const near = options.near ?? 0.05;
  const far = options.far ?? 100;
  const orthographic = options.mode === "orthographic" || options.mode === "isometric";
  const perspective = options.mode !== undefined && !orthographic;
  const depthMode = options.depth?.mode ?? "standard";
  if (depthMode !== "standard" && depthMode !== "reversed" && depthMode !== "logarithmic") throw new RangeError("Invalid camera depth mode.");
  if (
    !Number.isFinite(near) ||
    ((perspective || depthMode === "logarithmic" || far === Infinity) && near <= 0) ||
    (far !== Infinity && !Number.isFinite(far)) ||
    far <= near ||
    (far === Infinity && (orthographic || depthMode === "logarithmic"))
  ) {
    throw new RangeError("Camera clipping requires near < far; perspective and logarithmic depth require near > 0, and infinite far requires non-logarithmic perspective.");
  }
  return { near, far };
}

export function isAuraTextureRefPure(input: unknown): input is AuraTextureRef {
  return typeof input === "object" && input !== null && (input as { kind?: string }).kind === "aura-texture-ref";
}

export function auraTextureRefTransformPure(ref: AuraTextureRef): AuraTextureTransform {
  if (ref.matrix) {
    const m = ref.matrix;
    const rotation = Math.atan2(m[1], m[0]);
    const scale: [number, number] = [Math.hypot(m[0], m[1]), m[4] * Math.cos(rotation) - m[3] * Math.sin(rotation)];
    return { matrix: m, offset: [m[6], m[7]], scale, rotation };
  }
  const [sx, sy] = ref.repeat, [cx, cy] = ref.center, [ox, oy] = ref.offset;
  const c = Math.cos(ref.rotation), s = Math.sin(ref.rotation);
  return { offset: [ox + cx - (c * sx * cx - s * sy * cy), oy + cy - (s * sx * cx + c * sy * cy)], scale: [sx, sy], rotation: -ref.rotation };
}

type CustomSpecAsserter = (spec: unknown, owner?: string) => void;

export function assertPureCustomMaterialSpec(
  spec: unknown,
  owner = "material.custom"
): asserts spec is AuraCustomMaterialSpec {
  const full: CustomSpecAsserter | undefined = (globalThis as Record<symbol, CustomSpecAsserter | undefined>)[CUSTOM_SPEC_ASSERT_KEY];
  if (full) {
    full(spec, owner);
    return;
  }
  const fail = (msg: string): never => {
    throw new AuraRuntimeError("invalid-material-spec", `${owner}: ${msg}`);
  };
  if (typeof spec !== "object" || spec === null || Array.isArray(spec)) return fail("spec must be an object");
  const s = spec as Record<string, unknown>;
  const glsl = s.glsl;
  if (typeof glsl !== "object" || glsl === null || Array.isArray(glsl)) {
    return fail("spec.glsl is required — GLSL is the authoritative path (WebGL2)");
  }
  const glslRec = glsl as Record<string, unknown>;
  if (typeof glslRec.fragment !== "string" || !glslRec.fragment.trim()) {
    return fail("spec.glsl.fragment must be a non-empty string (a WGSL-only spec cannot draw on WebGL2)");
  }
  if (glslRec.vertex !== undefined && typeof glslRec.vertex !== "string") return fail("spec.glsl.vertex must be a string");
  if (s.side !== undefined && s.side !== "front" && s.side !== "back" && s.side !== "double") return fail(`side "${String(s.side)}" is unsupported`);
  const transparent = s.transparent === true || (s.blending !== undefined && s.blending !== "normal") || s.blendEquation !== undefined;
  if (transparent && s.depthWrite === true) return fail("transparent/blended materials cannot keep depthWrite — pass depthWrite:false or omit it");
}

export function resolveAnimationSecondsCore(animation: AuraAnimationSpec | undefined, time: number): number {
  if (!animation) return time / 1000;
  const startTime = animation.startTime ?? 0, duration = animation.duration ?? 0;
  const rawSeconds = Math.max(0, time / 1000 - startTime);
  if (animation.captureTime !== undefined) {
    const phase = Math.max(0, animation.captureTime);
    if (animation.loop !== false) {
      const liveSeconds = phase + rawSeconds;
      return duration > 0 ? liveSeconds % duration : liveSeconds;
    }
    return phase;
  }
  if (duration <= 0) return rawSeconds;
  return animation.loop === false ? Math.min(rawSeconds, duration) : rawSeconds % duration;
}

export function orbitAnimatedAngleCore(seconds: number, speed: number): number {
  return seconds * speed * 0.58;
}

export function orbitAnimatedPositionCore(animation: AuraAnimationSpec, basePosition: AuraVec3, seconds: number, speed: number): AuraVec3 {
  const center = animation.orbitCenter ?? ([0, basePosition[1], 0] as const);
  const radius = animation.orbitRadius ?? Math.hypot(basePosition[0] - center[0], basePosition[2] - center[2]);
  const phase = animation.orbitPhase ?? Math.atan2(basePosition[2] - center[2], basePosition[0] - center[0]);
  const angle = phase + orbitAnimatedAngleCore(seconds, speed);
  return [center[0] + Math.cos(angle) * radius, basePosition[1], center[2] + Math.sin(angle) * radius];
}

export function isPositiveFinite(value: number | undefined): value is number {
  return typeof value === "number" && Number.isFinite(value) && value > 0;
}

export function shouldNormalizeModelNode(node: AuraModelNode | undefined): boolean {
  return node?.scaleMode !== "world";
}

export function resolveModelFitScale(
  node: AuraModelNode | AuraPrimitiveNode | AuraEffectNode | undefined,
  extent: readonly [number, number, number],
  normalizeToUnit: boolean
): number {
  if (node?.kind === "model") {
    if (isPositiveFinite(node.targetHeight)) return node.targetHeight / extent[1];
    if (isPositiveFinite(node.targetLength)) return node.targetLength / Math.max(extent[0], extent[2]);
    if (isPositiveFinite(node.targetMaxDimension)) return node.targetMaxDimension / Math.max(extent[0], extent[1], extent[2]);
  }
  return normalizeToUnit ? AURA_NORMALIZED_MODEL_MAX_DIMENSION / Math.max(extent[0], extent[1], extent[2]) : 1;
}

export function isModelTransformAnimationClip(clip: string | undefined): boolean {
  return clip === "turntable" || clip === "float" || clip === "orbit";
}

export function animatedPosition(node: AuraModelNode | AuraPrimitiveNode | AuraEffectNode | AuraLabelNode | undefined, time: number): AuraVec3 {
  const basePosition = node?.position ?? [0, 0, 0];
  if (!node?.animation) return basePosition;
  const speed = Math.max(0.05, node.animation.speed ?? 1);
  if (node.animation.clip === "orbit") return orbitAnimatedPositionCore(node.animation, basePosition, resolveAnimationSecondsCore(node.animation, time), speed);
  if (node.animation.clip !== "float") return basePosition;
  return [basePosition[0], basePosition[1] + Math.sin(resolveAnimationSecondsCore(node.animation, time) * speed) * 0.08, basePosition[2]];
}

export function animatedRotation(node: AuraModelNode | AuraPrimitiveNode | AuraEffectNode | AuraLabelNode | undefined, time: number): AuraVec3 {
  const baseRotation = node?.rotation ?? [0, 0, 0];
  if (!node?.animation) return baseRotation;
  if (node.kind === "model" && !isModelTransformAnimationClip(node.animation.clip)) return baseRotation;
  const speed = Math.max(0.05, node.animation.speed ?? 1);
  const seconds = resolveAnimationSecondsCore(node.animation, time);
  if (node.animation.clip === "turntable") return [baseRotation[0], baseRotation[1] + seconds * speed * 0.72, baseRotation[2]];
  if (node.animation.clip === "float") return [baseRotation[0], baseRotation[1] + seconds * speed * 0.28, baseRotation[2]];
  if (node.animation.clip === "orbit") return [baseRotation[0], baseRotation[1] + orbitAnimatedAngleCore(seconds, speed), baseRotation[2]];
  if (node.animation.clip === "pulse" || node.animation.clip === "walk") return baseRotation;
  return [baseRotation[0], baseRotation[1] + seconds * speed, baseRotation[2]];
}

export function primitiveSize(node: AuraPrimitiveNode): AuraVec3 {
  if (node.text3D?.backend === "sdf") return [1, 1, 1];
  if (typeof node.size === "number") return [node.size, node.size, node.size];
  const size = node.size;
  if (!size) return [1, 1, 1];
  if (size.length >= 3) return [size[0] ?? 1, size[1] ?? 1, size[2] ?? 1];
  const s0 = size[0] ?? 1, s1 = size[1] ?? 1;
  if (node.primitive === "plane") return [s0, 1, s1];
  if (node.primitive === "torus") return [s0, s0, s1];
  if (node.primitive === "cylinder" || node.primitive === "capsule") return [s0, s1, s0];
  return [s0, s1, 1];
}

export function multiply4(a: Float32Array, b: Float32Array): Float32Array {
  const output = new Float32Array(16);
  for (let column = 0; column < 4; column += 1) {
    for (let row = 0; row < 4; row += 1) {
      output[column * 4 + row] =
        a[row]! * b[column * 4]! + a[4 + row]! * b[column * 4 + 1]! + a[8 + row]! * b[column * 4 + 2]! + a[12 + row]! * b[column * 4 + 3]!;
    }
  }
  return output;
}

export const translation = (x: number, y: number, z: number): Float32Array => new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1]);
export const identity4 = (): Float32Array => new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
export const scaling = (x: number, y: number, z: number): Float32Array => new Float32Array([x, 0, 0, 0, 0, y, 0, 0, 0, 0, z, 0, 0, 0, 0, 1]);

export function rotationXYZ(rotation: AuraVec3): Float32Array {
  const [x, y, z] = rotation;
  const cx = Math.cos(x), sx = Math.sin(x), cy = Math.cos(y), sy = Math.sin(y), cz = Math.cos(z), sz = Math.sin(z);
  const rx = new Float32Array([1, 0, 0, 0, 0, cx, sx, 0, 0, -sx, cx, 0, 0, 0, 0, 1]);
  const ry = new Float32Array([cy, 0, -sy, 0, 0, 1, 0, 0, sy, 0, cy, 0, 0, 0, 0, 1]);
  const rz = new Float32Array([cz, sz, 0, 0, -sz, cz, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
  return multiply4(rz, multiply4(ry, rx));
}

export function createModelMatrix(
  node: AuraModelNode | AuraPrimitiveNode | AuraEffectNode | undefined,
  bounds: GltfBounds,
  normalizeToUnit: boolean,
  time = 0
): Float32Array {
  const pivot = node?.pivot;
  assertValidPivot(pivot);
  const pivoted = hasNonzeroPivot(pivot);
  if (pivoted && node?.lookAt !== undefined) throw new Error("PIVOT_UNSUPPORTED_LOOK_AT: pivoted legacy nodes cannot use lookAt.");
  if (pivoted && (node?.quaternion !== undefined || (node?.rotationOrder !== undefined && node.rotationOrder !== "ZYX"))) {
    throw new Error("PIVOT_UNSUPPORTED_LEGACY_ROTATION: pivoted legacy nodes require the default Euler rotation.");
  }
  const extent = [
    Math.max(0.001, bounds.max[0] - bounds.min[0]),
    Math.max(0.001, bounds.max[1] - bounds.min[1]),
    Math.max(0.001, bounds.max[2] - bounds.min[2])
  ] as const;
  const fitScale = resolveModelFitScale(node, extent, normalizeToUnit);
  const centerX = (bounds.min[0] + bounds.max[0]) / 2;
  const centerZ = (bounds.min[2] + bounds.max[2]) / 2;
  const baseSize = node?.kind === "primitive" ? primitiveSize(node) : ([1, 1, 1] as const);
  const nodeScale = typeof node?.scale === "number" ? ([node.scale, node.scale, node.scale] as const) : node?.scale ?? ([1, 1, 1] as const);
  const position = animatedPosition(node, time);
  const basis = rotationXYZ(animatedRotation(node, time));
  const result = multiply4(
    translation(position[0], position[1], position[2]),
    multiply4(
      basis,
      multiply4(
        scaling(nodeScale[0] * baseSize[0] * fitScale, nodeScale[1] * baseSize[1] * fitScale, nodeScale[2] * baseSize[2] * fitScale),
        normalizeToUnit ? translation(-centerX, -bounds.min[1], -centerZ) : identity4()
      )
    )
  );
  if (pivoted && pivot) {
    const x = pivot[0] * nodeScale[0], y = pivot[1] * nodeScale[1], z = pivot[2] * nodeScale[2];
    result[12] += pivot[0] - (basis[0]! * x + basis[4]! * y + basis[8]! * z);
    result[13] += pivot[1] - (basis[1]! * x + basis[5]! * y + basis[9]! * z);
    result[14] += pivot[2] - (basis[2]! * x + basis[6]! * y + basis[10]! * z);
    if (!result.every(Number.isFinite)) throw new RangeError("PIVOT_UNSUPPORTED_NONFINITE: pivoted model matrix must be finite.");
  }
  return result;
}

export interface SceneGroupSpan {
  readonly group: Extract<AuraSceneNode, { readonly kind: "group" }>;
  readonly ancestors: readonly Extract<AuraSceneNode, { readonly kind: "group" }>[];
  readonly start: number;
  readonly end: number;
}

export interface SceneFlattenOptions {
  readonly onGroupSpan?: (span: SceneGroupSpan) => void;
}

export interface SceneFlattenVisit {
  readonly node: AuraSceneNode;
  readonly children?: readonly SceneFlattenVisit[];
  readonly lowered?: readonly SceneFlattenVisit[];
}

export interface CapturedSceneFlatten {
  readonly nodes: AuraSceneNode[];
  readonly spans: readonly SceneGroupSpan[];
  readonly visits: readonly SceneFlattenVisit[];
}

export type { AuraLookLowering } from "./sceneMath.lookLowering.js";
const LOWERED_LOOK = Symbol.for("@aura3d/lowered-look");
export function markLookNodeLowered(node: AuraSceneNode): AuraSceneNode {
  return Object.assign({}, node, { [LOWERED_LOOK]: true });
}
export { setLookLowering } from "./sceneMath.lookLowering.js";
/**
 * Flatten-time lowering of a node that keeps its slot and is followed by the nodes that draw it: a v1 `look` (lane 13)
 * a world `scatter` (lane 10, `instances.model` per asset), or a `biome` / `time-of-day` (lane 10, its sun). Returns `undefined` for every other node, for an
 * already-lowered node and when the owning lane has not installed its lowering.
 */
export function lowerLookNode(node: AuraSceneNode, siblings: readonly AuraSceneNode[] = []): readonly AuraSceneNode[] | undefined {
  const kind = (node as { kind?: string }).kind;
  if (kind === "biome" || kind === "time-of-day") {
    return (node as unknown as Record<symbol, unknown>)[LOWERED_LOOK] ? undefined : getSunLowering()?.(node, siblings);
  }
  if ((kind !== "look" && kind !== "scatter") || (node as unknown as Record<symbol, unknown>)[LOWERED_LOOK]) return undefined;
  return (kind === "look" ? getLookLowering() : getScatterLowering())?.(node);
}

type MutableSceneGroupSpan = { -readonly [K in keyof SceneGroupSpan]: SceneGroupSpan[K] };
const inheritedDrawState = Symbol("aura.inheritedDrawState");
type DrawState = Pick<import("@aura3d/rendering").RenderItem, "bundleGroup" | "inheritedClipping">;

export function inheritDrawState(node: AuraSceneNode, ancestors: SceneGroupSpan["ancestors"]): AuraSceneNode {
  if (!ancestors.some((group) => group.clippingGroup || group.bundleGroup)) return node;
  const inheritedClipping = ancestors.flatMap((group) => (group.clippingGroup ? [group.clippingGroup] : []));
  let bundleGroup: DrawState["bundleGroup"];
  for (const group of ancestors) if (group.bundleGroup) bundleGroup = group.bundleGroup;
  return Object.assign({}, node, {
    [inheritedDrawState]: { ...(bundleGroup ? { bundleGroup } : {}), ...(inheritedClipping.length ? { inheritedClipping } : {}) }
  });
}

export function drawStateOf(node: object): DrawState | undefined {
  return (node as { [inheritedDrawState]?: DrawState })[inheritedDrawState];
}

export function scaleToVec3(scale: number | AuraVec3 | undefined): AuraVec3 {
  if (typeof scale === "number") return [scale, scale, scale];
  return scale ?? [1, 1, 1];
}

function composeAuraTransform(parentTransform: AuraTransformSpec, childTransform: AuraTransformSpec): AuraTransformSpec {
  const composed: { position?: AuraVec3; rotation?: AuraVec3; scale?: number | AuraVec3; lookAt?: AuraVec3 } = {};
  if (parentTransform.position || childTransform.position) {
    const p = parentTransform.position ?? ([0, 0, 0] as const), c = childTransform.position ?? ([0, 0, 0] as const);
    composed.position = [p[0] + c[0], p[1] + c[1], p[2] + c[2]];
  }
  if (parentTransform.rotation || childTransform.rotation) {
    const p = parentTransform.rotation ?? ([0, 0, 0] as const), c = childTransform.rotation ?? ([0, 0, 0] as const);
    composed.rotation = [p[0] + c[0], p[1] + c[1], p[2] + c[2]];
  }
  if (parentTransform.scale || childTransform.scale) {
    const p = scaleToVec3(parentTransform.scale), c = scaleToVec3(childTransform.scale);
    composed.scale = [p[0] * c[0], p[1] * c[1], p[2] * c[2]];
  }
  composed.lookAt = childTransform.lookAt ?? parentTransform.lookAt;
  return composed;
}

function applyAuraParentTransform<TNode extends AuraSceneNode>(node: TNode, parentTransform: AuraTransformSpec): TNode {
  if (!(parentTransform.position || parentTransform.rotation || parentTransform.scale || parentTransform.lookAt)) return node;
  if (node.kind === "effect" || node.kind === "environment" || node.kind === "interaction") return node;
  return { ...node, ...composeAuraTransform(parentTransform, node) };
}

export function flattenSceneNodesInternal(
  nodes: readonly AuraSceneNode[],
  parentTransform: AuraTransformSpec,
  captureVisits: boolean,
  captureSpans: boolean
): CapturedSceneFlatten {
  const flattened: AuraSceneNode[] = [];
  const spans: MutableSceneGroupSpan[] = [];
  const visit = (
    entries: readonly AuraSceneNode[],
    parent: AuraTransformSpec,
    ancestors: readonly SceneGroupSpan["group"][],
    authored: boolean
  ): readonly SceneFlattenVisit[] => {
    const visits: SceneFlattenVisit[] = [];
    for (const node of entries) {
      const lowered = lowerLookNode(node, entries);
      if (lowered !== undefined) {
        flattened.push(markLookNodeLowered(node));
        const children = visit(lowered, parent, ancestors, false);
        if (captureVisits) visits.push({ node, lowered: children });
        continue;
      }
      if (node.kind === "group") {
        const span: MutableSceneGroupSpan | undefined =
          authored && captureSpans ? { group: node, ancestors: [...ancestors], start: flattened.length, end: flattened.length } : undefined;
        if (span) spans.push(span);
        const children = visit(node.children, composeAuraTransform(parent, node), authored ? [...ancestors, node] : ancestors, authored);
        if (span) span.end = flattened.length;
        if (captureVisits) visits.push({ node, children });
        continue;
      }
      flattened.push(inheritDrawState(applyAuraParentTransform(node, parent), ancestors));
      if (captureVisits) visits.push({ node });
    }
    return visits;
  };
  const visits = visit(nodes, parentTransform, [], true);
  return { nodes: flattened, spans, visits };
}

export function flattenSceneNodes(
  nodes: readonly AuraSceneNode[],
  parentTransform: AuraTransformSpec = {},
  options: SceneFlattenOptions = {}
): AuraSceneNode[] {
  assertLegacyPivotHierarchySupported(nodes, parentTransform);
  const result = flattenSceneNodesInternal(nodes, parentTransform, false, options.onGroupSpan !== undefined);
  if (options.onGroupSpan) for (const span of result.spans) options.onGroupSpan(span);
  return result.nodes;
}
