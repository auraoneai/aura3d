import type { AuraBiomeId } from "../../contracts/world.js";
import type { AuraBiomeNode, AuraBiomeOverrides } from "./biomes.js";
import { AuraWorldNodeBuilder } from "./worldNodeBuilder.js";

const KNOWN_BIOME_IDS: Readonly<Record<AuraBiomeId, true>> = {
  "outdoor-day": true,
  "golden-hour": true,
  "overcast": true,
  "night-city": true,
  "polar-night": true,
  "alpine-snow": true,
  "interior-warm": true,
  "interior-neutral": true,
  "interior-industrial": true,
  "space": true,
  "underwater": true
};

let biomeSeq = 0;

/** `world.biome(id, overrides?)` → `kind:"biome"` node (§7.1.2). `scope:"environment"` is emitted by the `environments.*` room-biome builders only. */
export function worldBiome(
  id: AuraBiomeId,
  overrides?: AuraBiomeOverrides,
  scope: "all" | "environment" = "all"
): AuraWorldNodeBuilder<AuraBiomeNode> {
  if (!KNOWN_BIOME_IDS[id]) throw new Error(`BIOME_UNKNOWN:${id}`);
  const nodeId = `biome-${id}-${++biomeSeq}`;
  return new AuraWorldNodeBuilder<AuraBiomeNode>({
    kind: "biome",
    id: nodeId,
    name: `biome-${id}`,
    biome: id,
    scope,
    ...(overrides ? { overrides } : {})
  });
}
