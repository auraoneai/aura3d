import { join } from "@gltf-transform/functions";
import { recordStep } from "./common.js";

/** §6.3 step 3a — merge primitives that share a material within a node subtree. */
export const stepJoin = recordStep("join", async (doc, ctx) => {
  if (!ctx.profile.joinAllowed) return;
  if (doc.getRoot().listSkins().length > 0) {
    // gltf-transform's structural join is not skin-aware: merged skinned
    // primitives can leave the skin unreferenced, after which prune removes
    // the skeleton entirely. Rigged characters keep their primitive split.
    ctx.flags.push("join:skipped-skinned");
    return;
  }
  await doc.transform(join());
});
