import { colorBasis } from "../../materials/colorBasis.js";
import type { A3DColorPrimaries } from "@aura3d/rendering";
import type { AuraCustomPostPass, AuraPostPassInput } from "../../../contracts/post.js";
import { TslNode, constNode, construct, op, toNode, tslError, type TslInput } from "./ir.js";
import type { emitPostFragment } from "./emit.js";

const samplers: Record<AuraPostPassInput, string> = {
  color: "u_color", depth: "u_depthLinear", previousDepth: "u_previousDepth", velocity: "u_velocity", normal: "u_normal", reactive: "u_reactive"
};

/** Borrowed fullscreen inputs. UVs follow the custom post ABI (bottom left origin).
 * Depth is linear view distance. Normal.xyz is a unit view normal, normal.w is coverage.
 * Missing backend inputs follow the post chain's input-unavailable policy. */
export interface TslPassInputs {
  readonly uv: TslNode;
  readonly texelSize: TslNode;
  readonly color: TslNode;
  readonly depth: TslNode;
  readonly previousDepth: TslNode;
  readonly normal: TslNode;
  readonly velocity: TslNode;
  readonly reactive: TslNode;
  sample(input: AuraPostPassInput, uv: TslInput): TslNode;
}

// Prevent constant folding from erasing the transfer boundary when an encoded
// value is composed with other expressions before being sent to a post pass.
const encoded = new WeakMap<TslNode, TslNode>();
export function encodeSrgb(rgb: TslNode): TslNode {
  if (encoded.has(rgb)) return tslError("invalid-tsl-graph", "Color already has an sRGB transfer");
  const x = op("abs", rgb);
  const curve = op("mix", op("mul", x, 12.92), op("sub", op("mul", op("pow", x, 1 / 2.4), 1.055), 0.055), op("step", 0.0031308, x));
  const result = new TslNode("vec3", { k: "construct", args: [op("mul", op("sign", rgb), curve)] });
  encoded.set(result, rgb);
  return result;
}

export function decodeSrgb(rgb: TslNode): TslNode {
  const source = encoded.get(rgb);
  if (source) return source;
  const x = op("abs", rgb);
  const curve = op("mix", op("div", x, 12.92), op("pow", op("div", op("add", x, 0.055), 1.055), 2.4), op("step", 0.04045, x));
  return op("mul", op("sign", rgb), curve);
}

/** Convert linear D65 primaries. Use the CPU registry to derive columns at graph construction time. */
function colorPrimaries(input: TslInput, from: A3DColorPrimaries, to: A3DColorPrimaries): TslNode {
  const color = toNode(input);
  if (color.type !== "vec3" && color.type !== "vec4") return tslError("tsl-type-mismatch", "colorPrimaries() requires RGB or RGBA");
  if (encoded.has(color)) return tslError("invalid-tsl-graph", "Decode the sRGB transfer before converting linear primaries");
  const basis = colorBasis(from, to);
  if (!basis) return color;
  const [red, green, blue] = basis;
  const rgb = op("add", op("add", op("mul", color.x, red), op("mul", color.y, green)), op("mul", color.z, blue));
  return color.type === "vec4" ? construct("vec4", [rgb, color.w]) : rgb;
}

/** Build a linear HDR custom post pass. The renderer owns the single final display transfer. */
export function buildPostPass(emit: typeof emitPostFragment, name: string, build: (inputs: TslPassInputs) => TslInput): AuraCustomPostPass {
  if (!name.trim()) return tslError("invalid-tsl-graph", "pass() needs a name");
  const uv = new TslNode("vec2", { k: "builtin", name: "uv" });
  const texelSize = op("div", 1, new TslNode("vec2", { k: "builtin", name: "screenSize" }));
  const handles = new Map<TslNode, AuraPostPassInput>();
  function sample(input: AuraPostPassInput, coordinates: TslInput): TslNode {
    const location = toNode(coordinates);
    if (location.type !== "vec2") return tslError("tsl-type-mismatch", "Pass coordinates must be vec2");
    if (!Object.hasOwn(samplers, input)) return tslError("invalid-tsl-graph", "Unknown scene attachment");
    const sampler = new TslNode("sampler2D", { k: "uniform", specType: "texture2d", value: input });
    handles.set(sampler, input);
    const value = new TslNode("vec4", { k: "texture", sampler, uv: location });
    return input === "depth" || input === "previousDepth" || input === "reactive" ? value.x : input === "velocity" ? value.xy : value;
  }
  const result = toNode(build({
    uv, texelSize, sample, color: sample("color", uv), depth: sample("depth", uv), previousDepth: sample("previousDepth", uv),
    normal: sample("normal", uv), velocity: sample("velocity", uv), reactive: sample("reactive", uv)
  }));
  if (result.type !== "vec3" && result.type !== "vec4") return tslError("tsl-type-mismatch", "pass() must return RGB or RGBA");
  const inputs = new Set<AuraPostPassInput>();
  const glsl = emit(result, node => {
    if (encoded.has(node)) return tslError("invalid-tsl-graph", "Post passes must remain linear. The renderer applies the final display transfer");
    if (node === texelSize) return "u_texelSize";
    const attachment = handles.get(node);
    if (!attachment) return undefined;
    inputs.add(attachment);
    return samplers[attachment];
  });
  return { name, inputs: [...inputs], insertAt: "before-tonemap", fragment: { glsl } };
}

/** Perturb the world normal by the surface gradient of a scalar height, with a
 * flat fallback when the projected triangle has no resolvable area. */
function bumpMap(height: TslInput, scale: TslInput = 1): TslNode {
  const h = toNode(height);
  const strength = toNode(scale);
  if (h.type !== "float" || strength.type !== "float") return tslError("tsl-type-mismatch", "bumpMap() needs scalar height and scale");
  const p = new TslNode("vec3", { k: "builtin", name: "positionWorld" });
  const n = new TslNode("vec3", { k: "builtin", name: "normalWorld" });
  const dx = op("dFdx", p);
  const r1 = op("cross", op("dFdy", p), n);
  const r2 = op("cross", n, dx);
  const det = op("dot", dx, r1);
  const slope = op("add", op("mul", r1, op("dFdx", h)), op("mul", r2, op("dFdy", h)));
  const factor = op("div", op("mul", strength, op("sign", det)), op("max", op("abs", det), 1e-20));
  return op("normalize", op("sub", n, op("mul", slope, factor)));
}

const screenUV = op("div", new TslNode("vec2", { k: "builtin", name: "screenCoordinate" }), new TslNode("vec2", { k: "builtin", name: "screenSize" }));

/** Sample a viewport depth attachment at `uv` (default `screenUV`), returning window depth in `[0, 1]` (float). */
function viewportDepthTexture(uvNode: TslInput = screenUV, handle?: unknown): TslNode {
  const uv = toNode(uvNode);
  if (uv.type !== "vec2") return tslError("tsl-type-mismatch", `viewportDepthTexture() uv must be vec2 (got ${uv.type})`);
  const sampler = new TslNode("sampler2D", { k: "uniform", ...(handle === undefined ? { name: "tslViewportDepthTexture" } : {}), value: handle, specType: "texture2d" });
  return new TslNode("vec4", { k: "texture", sampler, uv }).r;
}

/** Sample a viewport texture at explicit mip `level` (`vec4`). */
function viewportMipTexture(uvNode: TslInput = screenUV, level: TslInput = 0, handle?: unknown): TslNode {
  const uv = toNode(uvNode);
  const mip = toNode(level);
  if (uv.type !== "vec2" || (mip.type !== "float" && mip.type !== "int")) {
    return tslError("tsl-type-mismatch", "viewportMipTexture() requires vec2 uv and numeric level");
  }
  const sampler = new TslNode("sampler2D", { k: "uniform", ...(handle === undefined ? { name: "tslViewportMipTexture" } : {}), value: handle, specType: "texture2d" });
  return new TslNode("vec4", { k: "texture", sampler, uv, level: mip.type === "int" ? op("toFloat", mip) : mip });
}

/** Sample the shared viewport copy texture (`vec4`). */
function viewportSharedTexture(uvNode: TslInput = screenUV, handle?: unknown): TslNode {
  const uv = toNode(uvNode);
  if (uv.type !== "vec2") return tslError("tsl-type-mismatch", `viewportSharedTexture() uv must be vec2 (got ${uv.type})`);
  const sampler = new TslNode("sampler2D", { k: "uniform", ...(handle === undefined ? { name: "tslViewportSharedTexture" } : {}), value: handle, specType: "texture2d" });
  return new TslNode("vec4", { k: "texture", sampler, uv });
}

/** Convert perspective window depth `[0, 1]` to negative view-space Z (Three.js r187 `perspectiveDepthToViewZ`). */
function perspectiveDepthToViewZ(depth: TslInput, near: TslInput, far: TslInput): TslNode {
  const d = toNode(depth), n = toNode(near), f = toNode(far);
  return op("div", op("mul", n, f), op("sub", op("mul", op("sub", f, n), d), f));
}

/** Convert orthographic window depth `[0, 1]` to negative view-space Z (Three.js r187 `orthographicDepthToViewZ`). */
function orthographicDepthToViewZ(depth: TslInput, near: TslInput, far: TslInput): TslNode {
  const d = toNode(depth), n = toNode(near), f = toNode(far);
  return op("sub", op("mul", d, op("sub", n, f)), n);
}

/** Convert negative view-space Z to perspective window depth `[0, 1]` (Three.js r187 `viewZToPerspectiveDepth`). */
function viewZToPerspectiveDepth(viewZ: TslInput, near: TslInput, far: TslInput): TslNode {
  const z = toNode(viewZ), n = toNode(near), f = toNode(far);
  return op("div", op("mul", op("add", n, z), f), op("mul", op("sub", f, n), z));
}

/** Convert negative view-space Z to orthographic window depth `[0, 1]` (Three.js r187 `viewZToOrthographicDepth`). */
function viewZToOrthographicDepth(viewZ: TslInput, near: TslInput, far: TslInput): TslNode {
  const z = toNode(viewZ), n = toNode(near), f = toNode(far);
  return op("div", op("add", z, n), op("sub", n, f));
}

/** Convert negative view-space Z to reversed-Z perspective depth `[0, 1]` (Three.js r187 `viewZToReversedPerspectiveDepth`). */
function viewZToReversedPerspectiveDepth(viewZ: TslInput, near: TslInput, far: TslInput): TslNode {
  const z = toNode(viewZ), n = toNode(near), f = toNode(far);
  const span = op("sub", f, n);
  return op("sub", op("div", op("negate", op("mul", n, f)), op("mul", span, z)), op("div", n, span));
}

/** Convert negative view-space Z to reversed-Z orthographic depth `[0, 1]`. */
function viewZToReversedOrthographicDepth(viewZ: TslInput, near: TslInput, far: TslInput): TslNode {
  return op("oneMinus", viewZToOrthographicDepth(viewZ, near, far));
}

/** Positive linear view distance from window depth `[0, 1]` and camera `near` / `far`. */
function linearDepth(depth: TslInput, near: TslInput, far: TslInput): TslNode {
  return op("negate", perspectiveDepthToViewZ(depth, near, far));
}

/** Positive linear view distance sampled from the viewport depth texture. */
function viewportLinearDepth(near: TslInput, far: TslInput, uvNode: TslInput = screenUV, handle?: unknown): TslNode {
  return linearDepth(viewportDepthTexture(uvNode, handle), near, far);
}

/**
 * ASC CDL (Color Decision List) colour grading operator (Three.js r187 `cdl`):
 * `out = pow(max(color * slope + offset, 0), power)`, followed by Rec. 709 saturation mix.
 */
function cdl(
  input: TslInput,
  slope: TslInput = [1, 1, 1],
  offset: TslInput = [0, 0, 0],
  power: TslInput = [1, 1, 1],
  saturation: TslInput = 1
): TslNode {
  const c = toNode(input);
  if (c.type !== "vec3" && c.type !== "vec4") return tslError("tsl-type-mismatch", "cdl() requires vec3 or vec4 colour");
  const rgb = c.type === "vec4" ? c.xyz : c;
  const graded = op("pow", op("max", op("add", op("mul", rgb, slope), offset), 0), power);
  const luma = op("dot", graded, [0.2126, 0.7152, 0.0722]);
  const saturated = op("mix", construct("vec3", [luma, luma, luma]), graded, saturation);
  return c.type === "vec4" ? construct("vec4", [saturated, c.w]) : saturated;
}

/** Build a fullscreen depth visualization / extraction post pass using `buildPostPass`. */
export function buildDepthPass(
  emit: typeof emitPostFragment,
  name = "depthPass",
  options: { readonly near?: number; readonly far?: number } = {}
): AuraCustomPostPass {
  const near = options.near ?? 0.1;
  const far = options.far ?? 100;
  return buildPostPass(emit, name, ({ depth }) => {
    const normalized = op("saturate", op("div", op("sub", depth, near), Math.max(far - near, 1e-6)));
    return construct("vec4", [normalized, normalized, normalized, 1]);
  });
}

/** Build a fullscreen edge-detection toon outline post pass from scene depth + normals. */
export function buildToonOutlinePass(
  emit: typeof emitPostFragment,
  name = "toonOutlinePass",
  options: { readonly color?: readonly [number, number, number]; readonly thickness?: number; readonly threshold?: number } = {}
): AuraCustomPostPass {
  const outlineColor = options.color ?? [0, 0, 0];
  const thickness = options.thickness ?? 1;
  const threshold = options.threshold ?? 0.15;
  return buildPostPass(emit, name, ({ uv, texelSize, color, depth, sample }) => {
    const dx = construct("vec2", [op("mul", texelSize.x, thickness), 0]);
    const dy = construct("vec2", [0, op("mul", texelSize.y, thickness)]);
    const dRight = sample("depth", op("add", uv, dx));
    const dLeft = sample("depth", op("sub", uv, dx));
    const dUp = sample("depth", op("add", uv, dy));
    const dDown = sample("depth", op("sub", uv, dy));
    const edge = op("max", op("abs", op("sub", dRight, dLeft)), op("abs", op("sub", dUp, dDown)));
    const mask = op("step", threshold, op("div", edge, op("max", depth, 1e-4)));
    return construct("vec4", [op("mix", color.xyz, outlineColor, mask), color.w]);
  });
}

const frontFacingBuiltin = new TslNode("bool", { k: "builtin", name: "frontFacing" });
const screenSizeBuiltin = new TslNode("vec2", { k: "builtin", name: "screenSize" });
const depthBuiltin = new TslNode("float", { k: "builtin", name: "depth" });
const faceDirectionNode = op("select", frontFacingBuiltin, 1, -1);

/** Orient a vector according to triangle facing (`v * faceDirection`). */
function directionToFaceDirection(vector: TslInput): TslNode {
  return op("mul", toNode(vector), faceDirectionNode);
}

/** Negate a vector on back-facing fragments (`frontFacing ? v : -v`). */
function negateOnBackSide(vector: TslInput): TslNode {
  const v = toNode(vector);
  return op("select", frontFacingBuiltin, v, op("negate", v));
}

/** Working-space Rec. 709 luminance coefficients (`vec3(0.2126, 0.7152, 0.0722)`). */
const workingLuminanceCoefficients = constNode("vec3", [0.2126, 0.7152, 0.0722]);

type TslColorSpace = "srgb" | "srgb-linear" | A3DColorPrimaries;

/** Convert an sRGB or wide-gamut colour into linear working sRGB (`colorSpaceToWorking`). */
function colorSpaceToWorking(input: TslInput, sourceSpace: TslColorSpace = "srgb"): TslNode {
  const c = toNode(input);
  if (c.type !== "vec3" && c.type !== "vec4") return tslError("tsl-type-mismatch", "colorSpaceToWorking() requires vec3 or vec4");
  const rgb = c.type === "vec4" ? c.xyz : c;
  if (sourceSpace === "srgb") {
    const lin = decodeSrgb(rgb);
    return c.type === "vec4" ? construct("vec4", [lin, c.w]) : lin;
  }
  if (sourceSpace === "srgb-linear") return c;
  return colorPrimaries(c, sourceSpace, "srgb");
}

/** Convert a linear working sRGB colour into target colour space (`workingToColorSpace`). */
function workingToColorSpace(input: TslInput, targetSpace: TslColorSpace = "srgb"): TslNode {
  const c = toNode(input);
  if (c.type !== "vec3" && c.type !== "vec4") return tslError("tsl-type-mismatch", "workingToColorSpace() requires vec3 or vec4");
  const rgb = c.type === "vec4" ? c.xyz : c;
  if (targetSpace === "srgb") {
    const enc = encodeSrgb(rgb);
    return c.type === "vec4" ? construct("vec4", [enc, c.w]) : enc;
  }
  if (targetSpace === "srgb-linear") return c;
  return colorPrimaries(c, "srgb", targetSpace);
}

/** Convert a colour directly between any two colour spaces (`convertColorSpace`). */
function convertColorSpace(input: TslInput, from: TslColorSpace, to: TslColorSpace): TslNode {
  if (from === to) return toNode(input);
  return workingToColorSpace(colorSpaceToWorking(input, from), to);
}

/** Convert logarithmic depth `[0, 1]` to negative view-space Z (`logarithmicDepthToViewZ`). */
function logarithmicDepthToViewZ(depth: TslInput, near: TslInput, far: TslInput): TslNode {
  const d = toNode(depth), _n = toNode(near), f = toNode(far);
  void _n;
  return op("negate", op("sub", op("exp2", op("mul", d, op("log2", op("add", f, 1)))), 1));
}

/** Convert negative view-space Z to logarithmic depth `[0, 1]` (`viewZToLogarithmicDepth`). */
function viewZToLogarithmicDepth(viewZ: TslInput, near: TslInput, far: TslInput): TslNode {
  const z = toNode(viewZ), n = toNode(near), f = toNode(far);
  return op("div", op("log2", op("add", op("max", op("negate", z), n), 1)), op("log2", op("add", f, 1)));
}

/** Sample a post-pass texture output at `uv` (default `screenUV`). */
function passTexture(handle: unknown, uvNode: TslInput = screenUV): TslNode {
  const uv = toNode(uvNode);
  if (uv.type !== "vec2") return tslError("tsl-type-mismatch", `passTexture() uv must be vec2 (got ${uv.type})`);
  const sampler = new TslNode("sampler2D", { k: "uniform", ...(handle === undefined ? { name: "tslPassTexture" } : {}), value: handle, specType: "texture2d" });
  return new TslNode("vec4", { k: "texture", sampler, uv });
}

const toneMappingExposure = new TslNode("float", { k: "uniform", name: "uToneMappingExposure", value: 1, specType: "f32" });
const screenDPR = new TslNode("float", { k: "uniform", name: "uScreenDPR", value: 1, specType: "f32" });
const viewport = construct("vec4", [0, 0, screenSizeBuiltin]);

export const TSL_DISPLAY_EXTRA_NAMES = [
  "viewportDepthTexture", "viewportLinearDepth", "viewportMipTexture", "viewportSharedTexture",
  "perspectiveDepthToViewZ", "orthographicDepthToViewZ",
  "viewZToPerspectiveDepth", "viewZToOrthographicDepth",
  "viewZToReversedPerspectiveDepth", "viewZToReversedOrthographicDepth",
  "linearDepth", "cdl",
  "directionToFaceDirection", "negateOnBackSide", "workingLuminanceCoefficients",
  "colorSpaceToWorking", "workingToColorSpace", "convertColorSpace",
  "logarithmicDepthToViewZ", "viewZToLogarithmicDepth",
  "depth", "projectionDepth", "toneMappingExposure", "screenDPR", "viewport",
  "viewportOpaqueMipTexture", "passTexture"
] as const;

export const tslDisplay = {
  colorPrimaries, bumpMap,
  viewportDepthTexture, viewportLinearDepth, viewportMipTexture, viewportSharedTexture,
  viewportOpaqueMipTexture: viewportMipTexture,
  perspectiveDepthToViewZ, orthographicDepthToViewZ,
  viewZToPerspectiveDepth, viewZToOrthographicDepth,
  viewZToReversedPerspectiveDepth, viewZToReversedOrthographicDepth,
  linearDepth, cdl,
  directionToFaceDirection, negateOnBackSide, workingLuminanceCoefficients,
  colorSpaceToWorking, workingToColorSpace, convertColorSpace,
  logarithmicDepthToViewZ, viewZToLogarithmicDepth,
  depth: depthBuiltin,
  projectionDepth: depthBuiltin,
  toneMappingExposure,
  screenDPR,
  viewport,
  passTexture
};
