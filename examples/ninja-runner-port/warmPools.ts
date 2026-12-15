import type { AuraApp, AuraAppEffects } from "@aura3d/engine";
import { groundFrame } from "./course";
import type { CharacterId } from "./models";
import { NINJA_PRESETS } from "./vfx";

/** The sim advances separately. Engine emitters and ribbons need elapsed seconds even on the title screen. */
export function stepRunnerFrame(app: Pick<AuraApp, "step">, dt: number): void {
  app.step(Math.max(0, Math.min(dt, 0.1)));
}

interface WarmNode {
  setVisible(show: boolean): void;
  setPosition(x: number, y: number, z: number): void;
}

/** Compile one of each shared prop and every independently skinned actor in the opening camera.
 * The caller restores the actual title pose synchronously before the browser presents the frame. */
export function warmRunnerPools(
  app: Pick<AuraApp, "step">,
  node: (id: string) => WarmNode,
  actorCount: number,
  showActor: (slot: number, show: boolean, x: number, y: number, z: number) => void,
  evening: boolean,
  enemyModels: readonly CharacterId[],
  effects?: Pick<AuraAppEffects, "burst">
): void {
  const props = [
    "barrier-0", "barrier-band-0", "barrier-top-0", "beam-0", "plank-0", "strap-0", "beampiece-0",
    "hero-blade", "orb-0", "threat-0", "shuriken-0", "shuriken-star-0",
    "pickup-prop-0", "pickup-prop-1", "aura", "spiralorb", "spiralorb-sparks", "slash-arcs"
  ];
  // The renderer owns each GLB instance separately. Slot zero is a soldier,
  // so staging only that slot missed both heavy rigs and all the other scouts.
  // Keep the compact index from enemySlots rather than the actor array index.
  for (const [index, model] of enemyModels.entries()) {
    if (model === "brute") props.push(`club-${index}`);
    if (model === "soldier" || model === "scout") props.push(`blade-${index}`);
  }
  if (evening) props.push("spark-burst-0", "smoke-step-0");
  const shown: WarmNode[] = [];
  const bursts: ReturnType<AuraAppEffects["burst"]>[] = [];
  let actors = 0;
  try {
    for (; actors < actorCount; actors++) {
      const p = groundFrame(9 + Math.floor(actors / 4) * 2, (actors % 4 - 1.5) * 1.2, 0);
      showActor(actors, true, p.x, p.y, p.z);
    }
    const at = groundFrame(8, 0, 1);
    for (const id of props) {
      const handle = node(id);
      shown.push(handle);
      handle.setPosition(at.x, at.y, at.z);
      handle.setVisible(true);
    }
    if (effects) {
      for (const preset of [NINJA_PRESETS.kill, NINJA_PRESETS["crate-break"], NINJA_PRESETS.pickup, NINJA_PRESETS.dash]) {
        bursts.push(effects.burst(preset.name, [at.x, at.y, at.z], { camera: false }));
      }
    }
    stepRunnerFrame(app, 1 / 60);
    stepRunnerFrame(app, 1 / 60);
  } finally {
    for (const burst of bursts) burst.stop({ immediate: true });
    for (const handle of shown) handle.setVisible(false);
    for (let i = 0; i < actors; i++) showActor(i, false, 0, -500, 0);
  }
}
