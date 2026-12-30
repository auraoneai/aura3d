/**
 * What a tall, narrow picture needs so that the walk does not flash (WCAG 2.3.1). A phone sees only 25 degrees across, so
 * whatever passes between the lens and the keeper fills most of the picture for a moment. Portrait frames only: every value
 * here is 0 or 1 in a wide frame, and the shaders then compute what they did before.
 *
 * - Trees between the lens and her dissolve, as the props near the lens do already. Leaves there swept bright and dark over her.
 * - The mill's sails keep to the reach the follow camera steers round (camera-clearance.ts). Drawn, they are half as long again,
 *   and a blade swung right through the view.
 * - The cottage is toned down: its cream plaster and dark beams pass the upper half of the picture as she walks by.
 * - Petals are a deeper pink, about as bright as the lawn, so they stand out by colour. Footprints are soft and close to the turf.
 * - Grass takes on most of the turf's own colour: its near-black roots on bright ground flickered over the lower half.
 */
import { SAIL_RADIUS } from "./camera-clearance";

/** Where a tree starts to show and where it is whole, as shares of the distance from the lens to the keeper. */
export const TREE_CLEAR = { gone: 0.6, whole: 0.92 } as const;
/** The follow camera is 12.8 m away. A story shot from further off keeps its trees. */
export const TREE_CLEAR_REACH = 14;
/** Share of the turf's colour that grass and ferns take on. */
export const TURF_CALM = 0.65;
/** The painted ground's mean colour in the meadow (linear), and its ambient occlusion. */
export const TURF = { color: [0.155, 0.405, 0.062], ao: 0.92 } as const;
/** Farthest point of the Idol sails from the hub, metres, measured on the drawn model. */
export const IDOL_SAIL_REACH = 16.8;
export const PORTRAIT_SAIL_SCALE = SAIL_RADIUS / IDOL_SAIL_REACH;

/** Multiplies the cottages' colours: about half the light, which halves the step between plaster and beam. */
export const COTTAGE_TINT = "#c0bdb8";
/** Multiplies the petals' colours; blades of grass keep theirs. */
export const PETAL_SHADE = 0.65;

export const isPortrait = (aspect: number): boolean => aspect < 1;

const n = (v: number): string => (Number.isInteger(v) ? `${v}.0` : `${v}`);
const { gone, whole } = TREE_CLEAR, turf = TURF.color.map(n).join(", ");

/** After `col` is known and before it is lit: `col` and `ao` move towards the turf. */
export const TURF_CALM_GLSL = (share: string): string => `col = mix(col, vec3(${turf}), turfCalm * ${share});`;
export const TURF_CALM_WGSL = (share: string): string => `col = mix(col, vec3<f32>(${turf}), aura.u_turfCalm * ${share});`;
export const TURF_AO = n(TURF.ao);

type Stages = { readonly vertex: string; readonly fragment: string };
type TreeMaterial = { readonly custom?: { readonly glsl?: Stages; readonly wgsl?: Stages; readonly uniforms?: object } };
const DITHER = "fract(52.9829189 * fract(dot(";

/**
 * The engine's tree material with one more uniform, `u_nearClear`: the distance from the lens to the keeper, or 0 to draw every
 * tree whole. If the engine's source ever stops fitting, the material is used as it is (phone-view.test.ts notices).
 */
export function clearingTree<T>(source: T): T {
  const { custom } = source as TreeMaterial, glsl = custom?.glsl, wgsl = custom?.wgsl;
  const main = /void main\(\) \{/, entry = /@fragment fn fs_main\(\s*in: BotanicalTreeVertexOutput[^{]*\{/;
  if (!glsl || !wgsl || !main.test(glsl.fragment) || !entry.test(wgsl.fragment)) return source;
  const near = (at: string, u: string): string => `smoothstep(${n(gone)} * ${u}, ${n(whole)} * ${u}, ${at})`;
  return {
    ...source,
    custom: {
      ...custom,
      glsl: { ...glsl, fragment: glsl.fragment.replace(main, (head) => `${head}
  if (u_nearClear > 0.0 && ${near("distance(cameraPosition, vWorldPos)", "u_nearClear")} < ${DITHER}gl_FragCoord.xy, vec2(0.06711056, 0.00583715))))) discard;`) },
      wgsl: { ...wgsl, fragment: wgsl.fragment.replace(entry, (head) => `${head}
  if (aura.u_nearClear > 0.0 && ${near("distance(aura.u_cameraPosition, in.vWorldPos)", "aura.u_nearClear")} < ${DITHER}in.position.xy, vec2<f32>(0.06711056, 0.00583715))))) { discard; }`) },
      uniforms: { ...custom.uniforms, u_nearClear: { type: "f32", value: 0 } }
    }
  } as T;
}
