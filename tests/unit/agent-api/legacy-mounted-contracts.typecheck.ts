import type { AuraApp, AuraPostSurface, AuraRuntimeNodeHandle } from "@aura3d/engine";

// Existing mock implementations predate sprite controls and stack replacement.
interface LegacyHandle extends Omit<AuraRuntimeNodeHandle, "setRotation" | "setCenter"> {
  setRotation(x: number, y: number, z: number): this;
}

export function checkLegacyAdapters(handle: LegacyHandle, surface: Omit<AuraPostSurface, "setChain">) {
  const compatibleHandle: AuraRuntimeNodeHandle = handle;
  const compatibleSurface: AuraPostSurface = surface;
  compatibleHandle.setRotation(0, 1, 0);
  compatibleSurface.setEffectEnabled("bloom", true);
}

export function checkMountedControls(app: AuraApp) {
  app.post?.setChain(null);
  app.nodes.get("sprite")?.setCenter(0.5, 0.5).setRotation(1);
  app.nodes.require("sprite").setRotation(0, 0, 1).setRotation(1).setCenter(0, 0);
  for (const node of app.nodes.all()) {
    if (node.kind === "sprite") node.setCenter(0, 0);
  }
  // @ts-expect-error Only single-angle or three-axis rotation is supported.
  app.nodes.require("sprite").setRotation(1, 2);
}
