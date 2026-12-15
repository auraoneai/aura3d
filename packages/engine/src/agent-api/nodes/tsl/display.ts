import { colorBasis } from "../../materials/colorBasis.js";
import type { A3DColorPrimaries } from "@aura3d/rendering";
import type { AuraCustomPostPass, AuraPostPassInput } from "../../../contracts/post.js";
import { TslNode, construct, op, toNode, tslError, type TslInput } from "./ir.js";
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

export const tslDisplay = { colorPrimaries, bumpMap };
