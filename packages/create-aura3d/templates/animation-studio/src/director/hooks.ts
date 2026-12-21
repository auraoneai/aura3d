/**
 * hooks.ts — opening-beat hook formulas for the ExplainerMotion Director (WP-9).
 *
 * Beat 0 of every storyboard gets one formula. Each formula names the overlay kinds and 3D
 * explainer kinds that carry it (preference order), how the headline is written, and whether
 * the landing is a punch (drives a punch sound event and the editorial beat punch).
 */
import type { Explainer3DKind } from "../episode-document";
import { classifyBeat, extractNumbers, formatNumber, headlineFor, type ConceptKind, type DirectorOverlayKind } from "./concepts";

export type HookFormulaId =
  | "price-paradox"
  | "divergence-gap"
  | "myth-redaction"
  | "scale-shock"
  | "chokepoint-zoom"
  | "meta-interrupt";

export interface HookFormula {
  readonly id: HookFormulaId;
  readonly title: string;
  /** What the viewer should feel in the first two seconds. */
  readonly intent: string;
  /** Overlay kinds that can carry the hook, in preference order. */
  readonly overlays: readonly DirectorOverlayKind[];
  /** 3D explainer kinds that can carry the hook, in preference order. */
  readonly explainer3d: readonly Explainer3DKind[];
  /** Camera move for the hook shot (always moving: a title-only hook fails lint RL001). */
  readonly camera: "snap-push" | "crane-drop" | "orbit-sweep" | "rack-push";
  /** The landing is a punch (sound event `punch: true`). */
  readonly punch: boolean;
  /** Writes the hook headline from the first beat's text. */
  headline(text: string): string;
}

const NUMBER_HEADLINE = (text: string): string => {
  const n = extractNumbers(text).find((x) => !x.isYear) ?? extractNumbers(text)[0];
  return n ? formatNumber(n) : headlineFor(text, 4);
};

export const HOOK_FORMULAS: Readonly<Record<HookFormulaId, HookFormula>> = {
  "price-paradox": {
    id: "price-paradox",
    title: "Price paradox",
    intent: "A price or cost that should not make sense, shown before it is explained.",
    overlays: ["counter", "receipt", "stamp", "metric"],
    explainer3d: ["monument-type", "data-columns"],
    camera: "snap-push",
    punch: true,
    headline: NUMBER_HEADLINE
  },
  "divergence-gap": {
    id: "divergence-gap",
    title: "Divergence gap",
    intent: "Two lines that used to move together split apart; the gap is the story.",
    overlays: ["line-chart", "bar-chart", "compare-split", "counter"],
    explainer3d: ["data-columns"],
    camera: "rack-push",
    punch: false,
    headline: (text) => headlineFor(text, 5)
  },
  "myth-redaction": {
    id: "myth-redaction",
    title: "Myth redaction",
    intent: "State the common belief, then strike it out on screen.",
    overlays: ["strike", "stamp", "highlighter"],
    explainer3d: ["monument-type"],
    camera: "snap-push",
    punch: true,
    headline: (text) => headlineFor(text, 5)
  },
  "scale-shock": {
    id: "scale-shock",
    title: "Scale shock",
    intent: "A quantity made physical next to something familiar, so the size lands before the number.",
    overlays: ["counter", "compare-split", "metric"],
    explainer3d: ["scale-stack", "monument-type"],
    camera: "crane-drop",
    punch: true,
    headline: NUMBER_HEADLINE
  },
  "chokepoint-zoom": {
    id: "chokepoint-zoom",
    title: "Chokepoint zoom",
    intent: "Start wide on the map, then dive to the one place everything depends on.",
    overlays: ["map-pin", "map-route"],
    explainer3d: ["globe-arcs", "terrain-route"],
    camera: "orbit-sweep",
    punch: false,
    headline: (text) => headlineFor(text, 4)
  },
  "meta-interrupt": {
    id: "meta-interrupt",
    title: "Meta interrupt",
    intent: "Break the expected opening with a direct question or highlighted claim and a moving camera.",
    overlays: ["highlighter", "sketch-circle", "stamp", "callout"],
    explainer3d: ["label-leaders", "monument-type"],
    camera: "snap-push",
    punch: false,
    headline: (text) => headlineFor(text, 5)
  }
};

export const HOOK_FORMULA_IDS: readonly HookFormulaId[] = Object.keys(HOOK_FORMULAS) as HookFormulaId[];

const MYTH_RE = /\b(myth|actually|wrong|not true|isn't true|misconception|everyone thinks|you(?:'ve| have) been told|contrary to)\b/i;

/** Pick the hook formula for the first beat from its concept (and myth wording). */
export function chooseHookFormula(text: string, concept: ConceptKind = classifyBeat(text)): HookFormula {
  if (MYTH_RE.test(text)) return HOOK_FORMULAS["myth-redaction"];
  switch (concept) {
    case "trend":
      return HOOK_FORMULAS["divergence-gap"];
    case "market":
      return HOOK_FORMULAS["price-paradox"];
    case "scale":
      return HOOK_FORMULAS["scale-shock"];
    case "geo":
      return HOOK_FORMULAS["chokepoint-zoom"];
    default:
      return HOOK_FORMULAS["meta-interrupt"];
  }
}
