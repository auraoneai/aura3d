// Aura3D 6.4.2 full public `prefabs` namespace (`neonSign` + `articulated`).
// Keeps `prefabs/index.ts` lean for internal engine callers so game templates do not retain unused prefabs.

import { lazyNamespace } from "../../lazyNamespace.js";
import { prefabs as basePrefabs } from "./index.js";
import { prefabsNeonSign } from "../../world/urbanSystems.js";
import { prefabsArticulated } from "../../packs/directingPack.js";

export const prefabs = /* @__PURE__ */ lazyNamespace(() => ({
  ...basePrefabs,
  /** Aura3D 6.4.2 — Procedural extruded glass-tube glowing neon sign with ballast flicker & halo. */
  neonSign: prefabsNeonSign,
  /** Aura3D 6.4.2 — Beveled geometry forge articulated mechanical prefabs (`robotArm`, `turret`, `windmill`, `crane`, etc.). */
  articulated: prefabsArticulated
} as const));
