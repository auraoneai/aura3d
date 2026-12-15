import type { AuraApp } from "@aura3d/engine";
import type { LinksTier } from "./lighting";

type BroadcastPost = Pick<NonNullable<AuraApp["post"]>, "setEffect" | "setEffectEnabled">;

/** Keep the flyover and cup camera's scratch targets between shots, even while the address view is sharp. */
export function applyBroadcastLens(
  post: BroadcastPost | undefined,
  broadcast: boolean,
  tier: LinksTier,
  on: boolean,
  focusDistance?: number
): void {
  if (!post || !broadcast || tier !== "high") return;
  // An older post surface may reject the reuse hint. Its lens controls still work.
  try {
    post.setEffect("depthOfField", { keepTargetsWarm: true });
  } catch { /* optional cache hint */ }
  try {
    post.setEffectEnabled("depthOfField", on);
    if (on && focusDistance !== undefined) post.setEffect("depthOfField", { focusDistance });
  } catch { /* a post surface without runtime control keeps the node's state */ }
}
