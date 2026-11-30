// PRD-15 Phase 3 carve-out (CONTRACTS.md §3.2) — verbatim move from agent-api/index.ts; 0 changed logic lines.

import { lightingEffectBuilders } from "./effects.lighting.js";
import { postEffectBuilders } from "./effects.post.js";
import { vfxEffectBuilders } from "./effects.js";
import { visualEffectBuilders } from "./effects.visual.js";
import { toonEffectBuilders } from "./effects.toon.js";
import { postChainBuilders } from "./effects.passes.js";
import { lazyNamespace } from "../lazyNamespace.js";


export const effects = /* @__PURE__ */ lazyNamespace(() => ({
  ...vfxEffectBuilders,
  ...postEffectBuilders,
  ...toonEffectBuilders,
  ...lightingEffectBuilders,
  ...visualEffectBuilders,
  ...postChainBuilders
} as const));
