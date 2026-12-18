// Tree-shakeable ESM public `lights` namespace for `@aura3d/engine`.
//
// Core light builders come from the lean `nodes/lights.ts` leaf; v6.4 analytic
// LTC `area` and HDRI `fromEnvironment` come directly from `nextGenLighting.ts`.
// Exporting via `export * as lights` from `public/index.ts` lets Rollup/Vite and
// esbuild eliminate `nextGenLighting.ts` (0 B) when unused while making
// `lights.area` and `lights.fromEnvironment` work in every external bundle
// without requiring `fullSurface.ts`.

import { lights as coreLights } from "../../agent-api/nodes/lights.js";

type L = typeof coreLights;

export function sun(...args: Parameters<L["sun"]>): ReturnType<L["sun"]> {
  return coreLights.sun(...args);
}
export function lensFlare(...args: Parameters<L["lensFlare"]>): ReturnType<L["lensFlare"]> {
  return coreLights.lensFlare(...args);
}
export function ambient(...args: Parameters<L["ambient"]>): ReturnType<L["ambient"]> {
  return coreLights.ambient(...args);
}
export function hemisphere(...args: Parameters<L["hemisphere"]>): ReturnType<L["hemisphere"]> {
  return coreLights.hemisphere(...args);
}
export function lightProbe(...args: Parameters<L["lightProbe"]>): ReturnType<L["lightProbe"]> {
  return coreLights.lightProbe(...args);
}
export function directional(...args: Parameters<L["directional"]>): ReturnType<L["directional"]> {
  return coreLights.directional(...args);
}
export function key(...args: Parameters<L["key"]>): ReturnType<L["key"]> {
  return coreLights.key(...args);
}
export function point(...args: Parameters<L["point"]>): ReturnType<L["point"]> {
  return coreLights.point(...args);
}
export function spot(...args: Parameters<L["spot"]>): ReturnType<L["spot"]> {
  return coreLights.spot(...args);
}
export function studio(...args: Parameters<L["studio"]>): ReturnType<L["studio"]> {
  return coreLights.studio(...args);
}
export function rect(...args: Parameters<L["rect"]>): ReturnType<L["rect"]> {
  return coreLights.rect(...args);
}
export function rectArea(...args: Parameters<L["rectArea"]>): ReturnType<L["rectArea"]> {
  return coreLights.rectArea(...args);
}
export function softbox(...args: Parameters<L["softbox"]>): ReturnType<L["softbox"]> {
  return coreLights.softbox(...args);
}
export function productStudio(...args: Parameters<L["productStudio"]>): ReturnType<L["productStudio"]> {
  return coreLights.productStudio(...args);
}
export function materialLab(...args: Parameters<L["materialLab"]>): ReturnType<L["materialLab"]> {
  return coreLights.materialLab(...args);
}

export {
  lightsArea as area,
  lightsFromEnvironment as fromEnvironment
} from "../../agent-api/nodes/nextGenLighting.js";
