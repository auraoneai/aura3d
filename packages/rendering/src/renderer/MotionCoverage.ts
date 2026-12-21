import type { RenderItem, RenderItemInstanceAttribute } from "../ForwardPass";
import { MaterialInstance } from "../MaterialInstance";
import { isTextureBinding } from "../TextureBinding";
import { vertexFormatHasUvSet } from "../VertexFormat";
import type { UniformValue } from "../RenderDevice";
import { materialInstanceColorTarget } from "../shaders/chunks/instance_color_target.glsl";

type MotionUV = "uv" | "uv1" | "uv2" | "uv3";
/** `high` reads UV set n + 4 from the `.zw` half of stream `uv` (see VertexFormat `uvSetStream`). */
type MotionMap = { name: string; uv: MotionUV; channel: "a" | "g"; high?: true };
export interface MotionCoverage {
  readonly maps: MotionMap[];
  readonly vertex: boolean;
  readonly instance?: RenderItemInstanceAttribute;
}

/** Match the shaded surface's alpha inputs. Neither pass owns the sampled textures. */
export function motionCoverage(item: RenderItem, parameters: Record<string, UniformValue>): MotionCoverage | undefined {
  const material = item.material;
  if (!material) return undefined;
  const base = material instanceof MaterialInstance ? material.baseMaterial : material;
  const hash = base.renderState.alphaHash === true;
  const cutoff = material.getParameter("u_alphaCutoff") ?? material.getParameter("u_clAlphaTest");
  const test = typeof cutoff === "number" && cutoff > 0 ? cutoff : 0;
  if (!hash && !test) return undefined;
  const color = material.getParameter("u_baseColor");
  const matcap = material.getParameter("u_matcapOpacity");
  const opacity = matcap ?? material.getParameter("u_clOpacity");
  // The classic adapter bakes the selected UV sets and vertex tint into its stages.
  const classic = typeof opacity === "number" ? (base as { sources?: { glsl: { fragment: string } } }).sources?.glsl.fragment : undefined;
  parameters.u_a3dMotionAlpha = typeof opacity === "number" ? opacity
    : color && typeof color !== "number" && !isTextureBinding(color) ? color[3] ?? 1 : 1;
  parameters.u_a3dMotionCutoff = test;
  parameters.u_a3dMotionHash = hash ? 1 : 0;
  const format = item.geometry.vertexBuffer.format;
  const maps: MotionMap[] = [];
  for (const [name, channel] of [["u_baseColorTexture", "a"], ["u_alphaMapTexture", "g"]] as const) {
    const slot = classic && matcap === undefined ? (channel === "a" ? "u_clMap" : "u_clAlphaMap") : name;
    const binding = material.getParameter(slot);
    if (!isTextureBinding(binding) || !binding.texture || binding.texture.disposed) continue;
    const second = classic && (matcap === undefined ? classic.includes(`texture(${slot}, uv1)`) : classic.includes("(uv1 * u_alphaMapTextureScale)"));
    const set = second ? 1 : material.getParameter(name + "TexCoord");
    const high = channel === "a" && typeof set === "number" && Number.isInteger(set) && set >= 4 && set <= 7 && vertexFormatHasUvSet(format, set);
    const uv = high ? (["uv", "uv1", "uv2", "uv3"] as const)[(set as number) - 4]!
      : set === 1 && (channel === "a" || format.hasAttribute("uv1")) ? "uv1"
      : channel === "a" && set === 2 ? "uv2" : channel === "a" && set === 3 ? "uv3" : "uv";
    if (!format.hasAttribute(uv)) continue;
    const offset = slot === name ? material.getParameter(name + "Offset") ?? binding.offset : [0, 0];
    const scale = slot === name ? material.getParameter(name + "Scale") ?? binding.scale : [1, 1];
    const angle = slot === name ? material.getParameter(name + "Rotation") ?? binding.rotation : 0;
    if (typeof offset === "number" || isTextureBinding(offset) || typeof scale === "number" || isTextureBinding(scale)
        || typeof angle !== "number" || offset.length !== 2 || scale.length !== 2) throw new Error("Invalid motion texture transform");
    const c = Math.cos(angle), s = Math.sin(angle);
    maps.push(high ? { name, uv, channel, high } : { name, uv, channel });
    parameters[name] = binding;
    parameters[name + "Basis"] = [c * scale[0]!, s * scale[0]!, -s * scale[1]!, c * scale[1]!];
    parameters[name + "Origin"] = offset;
  }
  const vertex = (classic ? classic.includes("diffuseColor *= vClColor") : material.getParameter("u_vertexColorMode") !== -1)
    && format.attributes.some(attribute => attribute.semantic === "color" && attribute.components === 4);
  const colors = item.instanceColors;
  if (colors && item.instanceTransforms && materialInstanceColorTarget(material) !== "emissive") {
    if (colors.length * 4 !== item.instanceTransforms.length) throw new Error("Motion instance colors must match the transform count");
    return { maps, vertex, instance: { shaderName: "a_motionInstance", components: 4, divisor: 1, data: colors } };
  }
  return { maps, vertex };
}

export function motionCoverageBindings(coverage?: MotionCoverage) {
  return coverage?.maps.flatMap(({ name }) => [
    { name, kind: "texture2d" as const },
    { name: name + "Basis", kind: "vec4" as const },
    { name: name + "Origin", kind: "vec2" as const }
  ]) ?? [];
}

/** Build both stages together so a second texture can reuse the first texture's UV input. */
export function motionCoverageCode(coverage: MotionCoverage | undefined, wgsl: boolean, instanced: boolean) {
  const maps = coverage?.maps ?? [];
  const attributes = new Set(maps.map(map => map.uv));
  const inputs: string[] = [];
  const input = (name: string, components: number, location: number) => inputs.push(
    wgsl ? `, @location(${location}) a_${name}: vec${components}f` : `in vec${components} a_${name};\n`);
  const wide = new Set(maps.filter(map => map.high).map(map => map.uv));
  for (const uv of attributes) input(uv, wide.has(uv) ? 4 : 2, { uv: 2, uv1: instanced ? 14 : 7, uv2: 13, uv3: 15 }[uv]);
  if (coverage?.vertex) input("color", 4, instanced ? 12 : 4);
  if (coverage?.instance) input("motionInstance", 4, 1);
  const varyings = maps.map(({ channel }) => ({ name: "motionUV" + channel, size: 2 }));
  const hasColor = coverage?.vertex || coverage?.instance;
  if (hasColor) varyings.push({ name: "motionTint", size: 1 });
  const fields = (vertex: boolean) => varyings.map(({ name, size }, i) =>
    wgsl ? `, @location(${4 + i}) ${name}: ${size === 1 ? "f32" : "vec2f"}`
      : `${vertex ? "out" : "in"} ${size === 1 ? "float" : "vec2"} ${name};\n`).join("");
  const prefix = wgsl ? "result." : "";
  let assign = maps.map(({ uv, channel, high }) => `${prefix}motionUV${channel} = a_${uv}${high ? ".zw" : wide.has(uv) ? ".xy" : ""};`).join("\n");
  if (hasColor) assign += `${prefix}motionTint = 1.0${coverage?.vertex ? " * a_color.a" : ""}${coverage?.instance ? " * a_motionInstance.a" : ""};`;
  const u = wgsl ? "aura." : "";
  let sample = `${wgsl ? "var" : "float"} motionAlpha = ${u}u_a3dMotionAlpha${hasColor ? " * motionTint" : ""};\n`;
  let uniforms = "";
  for (const { name, channel } of maps) {
    const uv = "motionUV" + channel;
    const basis = u + name + "Basis";
    const transformed = `(${basis}.xy * ${uv}.x + ${basis}.zw * ${uv}.y + ${u}${name}Origin)`;
    uniforms += `uniform sampler2D ${name};\nuniform vec4 ${name}Basis;\nuniform vec2 ${name}Origin;\n`;
    sample += `motionAlpha *= ${wgsl ? "textureSample(" + name + "Texture, " + name + "Sampler" : "texture(" + name}, ${transformed}).${channel};\n`;
  }
  sample += `if (motionAlpha < ${u}u_a3dMotionCutoff || (${u}u_a3dMotionHash > 0.5 && motionAlpha <= a3dAlphaHash(${wgsl ? "world" : "v_motionWorld"}))) { discard; }`;
  return { inputs: inputs.join(""), outputs: fields(true), varyings: fields(false), assign, uniforms, sample };
}
