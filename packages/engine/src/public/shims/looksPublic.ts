// Tree-shakeable ESM public `looks` namespace for `@aura3d/engine`.
//
// Dispatches v6.4 NPR and Edinburgh/Sunfall presets directly inside `preset(...)`
// and exports `npr`, `edinburgh`, and `pixelArt3D` from their real leaf modules
// without top-level side effects or `fullSurface.ts`. Unused by minimal cube apps (0 B).

import { looks as coreLooks } from "../../agent-api/looks/looks.js";
import { looksNprPreset, looksPixelArt3D } from "../../agent-api/nodes/vfxNprTextPack.js";
import { looksEdinburghOrSunfall } from "../../agent-api/nodes/frontierSystems.js";

type LK = typeof coreLooks;

const NPR_LOOK_PRESET_IDS = /* @__PURE__ */ new Set<string>([
  "moebius-ink",
  "engraving-hatch",
  "comic-halftone",
  "sumi-e-wash",
  "anime-cel",
  "ps1-retro",
  "oil-impasto-strokes"
]);

const EDINBURGH_LOOK_PRESET_IDS = /* @__PURE__ */ new Set<string>([
  "after-rain-white",
  "after-rain-haar",
  "after-rain-silver",
  "after-rain-firth",
  "after-rain-gilt",
  "after-rain-loch",
  "sunfall-cinema"
]);

export {
  fogDensityForExtent,
  fogForExtent,
  heroRig,
  heroStage
} from "../../agent-api/looks/lookStage.js";
export { looksStylized as stylized } from "../../agent-api/nodes/stylizedAndLighting.js";
export {
  looksNprPreset as npr,
  looksPixelArt3D as pixelArt3D
} from "../../agent-api/nodes/vfxNprTextPack.js";
export { looksEdinburghOrSunfall as edinburgh } from "../../agent-api/nodes/frontierSystems.js";

export const preset: LK["preset"] = ((
  id: Parameters<LK["preset"]>[0],
  overrides?: unknown,
  options?: unknown
) => {
  if (NPR_LOOK_PRESET_IDS.has(id)) {
    return looksNprPreset(id as never, overrides as never);
  }
  if (EDINBURGH_LOOK_PRESET_IDS.has(id)) {
    return looksEdinburghOrSunfall(id as never, overrides as never);
  }
  return coreLooks.preset(id as never, overrides as never, options as never);
}) as LK["preset"];

export function nodes(...args: Parameters<LK["nodes"]>): ReturnType<LK["nodes"]> {
  return coreLooks.nodes(...args);
}
export function appOptions(...args: Parameters<LK["appOptions"]>): ReturnType<LK["appOptions"]> {
  return coreLooks.appOptions(...args);
}
export function list(...args: Parameters<LK["list"]>): ReturnType<LK["list"]> {
  return coreLooks.list(...args);
}
export function describe(...args: Parameters<LK["describe"]>): ReturnType<LK["describe"]> {
  return coreLooks.describe(...args);
}
export function resolveDefault(...args: Parameters<LK["resolveDefault"]>): ReturnType<LK["resolveDefault"]> {
  return coreLooks.resolveDefault(...args);
}
