// Provider-bound scene-kit lighting helper and facade.
// `prd02KitLighting` stays dependency-free from `sceneKitDiagnosticsCore` so `lanes/prd02.ts`
// does not pull prefabs, cities, effects, and scene kits into minimal apps.

import type { AuraEnvironmentNode, AuraSceneNode } from "./types.js";
import { prd02EnvironmentBuilders } from "./environments.js";
import { resolveQrFlags } from "../../contracts/flags.js";

export { createSceneKitsWithGames, makeSceneKitWithGames } from "./sceneKitsBuilder.js";

/** PRD-02 (R7): under `A3D_QR_LIGHTING`, kits switch from ambient + unshadowed
 *  directional to `environments.preset("studio")` + `lights.directional({ shadow: true })`.
 *  Flags resolve ambiently (options → url → env) because kit construction takes no
 *  compile context; explicit kit env nodes are left alone. */
export function prd02KitLighting(nodes: readonly AuraSceneNode[], flagsOn?: boolean): readonly AuraSceneNode[] {
  const on = flagsOn ?? resolveQrFlags({ url: typeof location === "undefined" ? undefined : location.href, env: typeof process === "undefined" ? undefined : process.env }).on("A3D_QR_LIGHTING");
  if (!on) return nodes;
  const out: AuraSceneNode[] = [];
  for (const node of nodes) {
    if (node.kind === "light" && node.light === "ambient") continue;
    if (node.kind === "light" && node.light === "directional" && node.shadow === undefined) {
      out.push({ ...node, shadow: true });
      continue;
    }
    out.push(node);
  }
  if (!out.some((node) => node.kind === "environment")) {
    out.push(prd02EnvironmentBuilders.preset("studio", { name: "kit studio environment" }).toJSON() as AuraEnvironmentNode);
  }
  return out;
}
