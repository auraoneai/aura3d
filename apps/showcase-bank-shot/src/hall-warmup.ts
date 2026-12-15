import type { AuraRuntimeNodeHandle } from "@aura3d/engine";
import type { CameraPoseOut } from "./camera-rig";

// The playing camera sees only part of the room. Submit the entire hall once
// so orbiting into a new corner doesn't upload meshes and compile shaders
// during a shot. All draws are synchronous, before the browser composites.
export function warmBankHall(
  aspect: number,
  playingPose: CameraPoseOut,
  lampVisible: boolean,
  draw: (pose: CameraPoseOut, showLamp: boolean) => void,
  guides: readonly (Pick<AuraRuntimeNodeHandle, "position" | "visible"> | undefined)[] = []
): void {
  // The room extends to ±6 m horizontally, +4 m in Z. At 90° vertical
  // FOV a metre of depth spans one metre on each side of the view centre.
  const distance = 4 + 7 / Math.min(1, Math.max(0.2, aspect));
  // Aim guides are normally parked far below the table until their specific
  // kind of collision occurs. Include them in the wide pass, below the floor.
  const parked = guides.flatMap((node) => node && !node.visible ? [{ node, position: node.position }] : []);
  try {
    for (const { node } of parked) {
      node.position = [0, -2, 0];
      node.visible = true;
    }
    draw({ position: [0, 1, distance], target: [0, 1, 0], fov: 90, near: playingPose.near }, true);
    // At room scale the narrow reeded-glass strip can be subpixel. Warm
    // the pendant and its underside at the same scale as a low cue orbit.
    draw({ position: [-1.7, 0.5, 1.5], target: [0, 1, 0], fov: 55, near: playingPose.near }, true);
  } finally {
    for (const { node, position } of parked) {
      node.visible = false;
      node.position = position;
    }
    draw(playingPose, lampVisible);
  }
}
