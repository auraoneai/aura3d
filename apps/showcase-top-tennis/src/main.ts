/** Aura Slam 3D, native showcase build with 6.4.0 GPU crowd sway, championship court shaders & Moon cosmic nebula sky. */
import "./noBoot";
import "../../showcase-port-shared/quickbar.css";
import "../../showcase-port-shared/worker-lab";
import { launchAuraSlam } from "../../../examples/aura-slam/main";
import { createBootProgress } from "../../../examples/aura-slam/shell/bootProgress";
import { IDOL_MODEL_KEYS } from "../../../examples/aura-slam/view/assets";
import { createUpgradedSlamRenderer } from "./visualUpgrade";

/**
 * Asset ids the production route build must ship: the Idol wow pass GLBs (athletes, umpire, World Tour set pieces) under
 * public/aura-assets; court surfaces, net, boards, bleachers and crowd stay procedural.
 */
export const AURA_ASSET_IDS = IDOL_MODEL_KEYS;

if (typeof document !== "undefined" && document.getElementById("game")) {
  const progress = createBootProgress();
  const renderer = createUpgradedSlamRenderer({
    onBootProgress: (fraction, label) => progress.set(fraction, label)
  });
  void launchAuraSlam({ renderer }).catch((error) => {
    if (!(error instanceof DOMException && error.name === "AbortError")) console.error("[aura-slam] boot failed", error);
  });
}
