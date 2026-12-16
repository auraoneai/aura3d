import type { AuraApp, AuraRuntimeNodeHandle } from "@aura3d/engine";
import type { CameraPoseOut } from "./camera-rig";

// The playing camera sees only part of the room. Submit the entire hall once
// so orbiting into a new corner doesn't upload meshes and compile shaders
// during a shot. All draws are synchronous, before the browser composites.
export function warmBankHall(
  aspect: number,
  playingPose: CameraPoseOut,
  lampVisible: boolean,
  draw: (pose: CameraPoseOut, showLamp: boolean) => void,
  guides: readonly (Pick<AuraRuntimeNodeHandle, "position" | "visible"> | undefined)[] = [],
  warmY = -2
): void {
  // The room extends to ±6 m horizontally, +4 m in Z. At 90° vertical
  // FOV a metre of depth spans one metre on each side of the view centre.
  const distance = 4 + 7 / Math.min(1, Math.max(0.2, aspect));
  // Aim guides and pocketed/parked balls sit hidden or far below the table
  // until their specific collision occurs. Bring every parked node into view
  // during the covered warm passes so its geometry & pipeline upload before play.
  const parked = guides.flatMap((node) =>
    node && (!node.visible || node.position[1] < -1)
      ? [{ node, position: [...node.position] as [number, number, number], visible: node.visible }]
      : []
  );
  try {
    for (const { node } of parked) {
      node.position = [0, warmY, 0];
      node.visible = true;
    }
    draw({ position: [0, 1, distance], target: [0, 1, 0], fov: 90, near: playingPose.near }, true);
    // At room scale the narrow reeded-glass strip can be subpixel. Warm
    // the pendant and its underside at the same scale as a low cue orbit.
    draw({ position: [-1.7, 0.5, 1.5], target: [0, 1, 0], fov: 55, near: playingPose.near }, true);
  } finally {
    for (const { node, position, visible } of parked) {
      node.visible = visible;
      node.position = position;
    }
    draw(playingPose, lampVisible);
  }
}

// Both WebGPU and WebGL2 upload only visible meshes. Compile first while the
// game clock is paused, then submit the warm views and restore the camera
// in a single task so the browser never presents the temporary views.
export async function prepareBankHall(
  app: Pick<AuraApp, "camera" | "cutCamera" | "precompile" | "step">,
  disposed: () => boolean,
  aspect: number,
  playingPose: CameraPoseOut,
  lampVisible: boolean,
  setLampVisible: (visible: boolean) => void,
  guides: Parameters<typeof warmBankHall>[4]
): Promise<void> {
  const camera = app.camera;
  if (!camera || disposed()) return;
  setLampVisible(true);
  await app.precompile?.();
  if (disposed()) return;
  // Place parked dynamic balls & guides above floor level (y = 0.5) so neither
  // the room floor nor the close pendant view frustum can cull them.
  warmBankHall(aspect, playingPose, lampVisible, (pose, showLamp) => {
    setLampVisible(showLamp);
    camera.setPose(pose);
    app.cutCamera?.();
    app.step(0);
  }, guides, 0.5);
}
