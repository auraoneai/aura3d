import type { AuraLabelNode, AuraMaterialSpec, AuraMaterialVisualQAResult, AuraModelNode, AuraPrimitiveNode, AuraSceneNode } from "../nodes/types.js";
import { groups } from "../nodes/groups.js";
import { minimumMaterialFeatureDistance } from "../nodes/materialTools.js";

/** §7.4 additive marker on every visualQA result. */
export interface AuraDeprecatedVisualQA {
  readonly deprecated: true;
  readonly kind: "structural-name-heuristic";
}

type DeprecatedQA<T> = T & AuraDeprecatedVisualQA;

function nodeName(node: AuraSceneNode): string {
  return "name" in node ? node.name ?? "" : "";
}

/** Count each node once, even when several of its markers match. */
function countNamed(names: readonly string[], ...markers: string[]): number {
  let count = 0;
  for (const name of names) {
    for (const marker of markers) {
      if (!name.includes(marker)) continue;
      count++;
      break;
    }
  }
  return count;
}

export function validateMaterialVisualQA(nodes: readonly AuraSceneNode[]): DeprecatedQA<AuraMaterialVisualQAResult> {
  const flattened = groups.flatten(nodes);
  const names = flattened.map(nodeName);
  const specs = flattened
    .filter((node): node is AuraPrimitiveNode | AuraModelNode => (node.kind === "primitive" || node.kind === "model") && Boolean(node.material))
    .map((node) => node.material!)
    .filter(Boolean);
  const lowerNames = names.map((name) => name.toLowerCase());
  const labelsCount = flattened.filter((node): node is AuraLabelNode => node.kind === "label").length +
    countNamed(lowerNames, "material label");
  const plinths = countNamed(lowerNames, "label plinth", "swatch plinth", "material comparison");
  const reflectionCards = countNamed(lowerNames, "reflection card", "reflection strip", "contrast card", "softbox reflection", "environment reflection");
  const hasNamed = (needle: string) => lowerNames.some((name) => name.includes(needle));
  const classSpecs: Record<string, AuraMaterialSpec | undefined> = {
    chrome: specs.find((spec) => (spec.metalness ?? spec.metallic ?? 0) > 0.85 && (spec.roughness ?? 1) < 0.12) ?? specs.find((_, index) => lowerNames[index]?.includes("chrome")),
    glass: specs.find((spec) => (spec.transmission ?? 0) > 0.55 || (spec.opacity ?? 1) < 0.5),
    rubber: specs.find((spec) => (spec.roughness ?? 0) > 0.82 && (spec.metalness ?? spec.metallic ?? 0) < 0.08 && !spec.emissive),
    emissive: specs.find((spec) => Boolean(spec.emissive)),
    clearcoat: specs.find((spec) => (spec.clearcoat ?? 0) > 0.7 && (spec.transmission ?? 0) < 0.2)
  };
  const classes = Object.entries(classSpecs)
    .filter(([, spec]) => Boolean(spec))
    .map(([key]) => key);
  const minimumMaterialDistance = minimumMaterialFeatureDistance(Object.values(classSpecs).filter((spec): spec is AuraMaterialSpec => Boolean(spec)));
  const chromeReflectsEnvironment = Boolean(classSpecs.chrome) && reflectionCards >= 4 && (hasNamed("chrome bright reflection") || hasNamed("environment reflection"));
  const glassTransparent = Boolean(classSpecs.glass) && (hasNamed("transparent") || hasNamed("refracted") || hasNamed("glass contrast"));
  const rubberSpec = classSpecs.rubber;
  const rubberNonReflective = rubberSpec ? (rubberSpec.roughness ?? 0) >= 0.85 && (rubberSpec.envMapIntensity ?? 1) <= 0.55 : false;
  const emissiveGlows = Boolean(classSpecs.emissive) && (hasNamed("glow halo") || hasNamed("glow spill") || flattened.some((node) => node.kind === "effect" && node.effect === "bloom"));
  const clearcoatLayeredHighlight = Boolean(classSpecs.clearcoat) && (hasNamed("outer gloss layer") || hasNamed("topcoat highlight") || hasNamed("base reflection"));
  const problems: string[] = [];
  if (classes.length < 5) problems.push(`expected five distinguishable material classes, found ${classes.join(", ") || "none"}`);
  if (plinths < 5) problems.push(`expected at least five material plinth/label supports, found ${plinths}`);
  if (labelsCount < 5) problems.push(`expected five readable material labels, found ${labelsCount}`);
  if (reflectionCards < 5) problems.push(`expected reflection/contrast cards, found ${reflectionCards}`);
  if (!chromeReflectsEnvironment) problems.push("chrome lacks readable environment reflection cues");
  if (!glassTransparent) problems.push("glass lacks transparency/refraction cues");
  if (!rubberNonReflective) problems.push("rubber does not read as rough non-reflective material");
  if (!emissiveGlows) problems.push("emissive material lacks controlled glow cues");
  if (!clearcoatLayeredHighlight) problems.push("clearcoat lacks layered specular highlight cues");
  if (minimumMaterialDistance < 0.28) problems.push(`material classes are too similar, minimum feature distance ${minimumMaterialDistance.toFixed(2)}`);
  return {
    passes: problems.length === 0,
    score: Math.max(1, 5 - problems.length),
    classes,
    plinths,
    labels: labelsCount,
    reflectionCards,
    chromeReflectsEnvironment,
    glassTransparent,
    rubberNonReflective,
    emissiveGlows,
    clearcoatLayeredHighlight,
    minimumMaterialDistance,
    problems,
    deprecated: true,
    kind: "structural-name-heuristic"
  };
}
