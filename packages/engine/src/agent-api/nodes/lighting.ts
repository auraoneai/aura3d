import { createProbeLighting } from "../probeLighting.js";
import { lights } from "./lights.js";
import { lightingBakeLightMap, lightingClustered, lightingRadianceCache } from "./nextGenLighting.js";

export const lighting = {
  ...createProbeLighting(lights.lightProbe),
  radianceCache: lightingRadianceCache,
  bakeLightMap: lightingBakeLightMap,
  clustered: lightingClustered
} as const;
