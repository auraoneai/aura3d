// Tree-shakeable ESM public `camera` namespace for `@aura3d/engine`.
//
// Lean `perspective` and `orbit` come directly from `cameraBridge.ts` so minimal
// cube consumers retain 0 B of framing, game rigs, or v6.4 camera modules.
// `orthographic`, `rigs`, `frame*`, game camera rigs, and v6.4 `director`,
// `isometricCutaway`, `buoyant`, and `takes` resolve directly from their real
// leaf modules in every external Rollup/Vite/esbuild bundle without `fullSurface.ts`.

import { camera as fullCamera } from "../../agent-api/nodes/camera.js";

type C = typeof fullCamera;

export { perspective, orbit } from "../../agent-api/nodes/cameraBridge.js";
export { cameraRigs as rigs } from "../../agent-api/nodes/camera.js";

export function dolly(...args: Parameters<C["dolly"]>): ReturnType<C["dolly"]> {
  return fullCamera.dolly(...args);
}
export function follow(...args: Parameters<C["follow"]>): ReturnType<C["follow"]> {
  return fullCamera.follow(...args);
}
export function flythrough(...args: Parameters<C["flythrough"]>): ReturnType<C["flythrough"]> {
  return fullCamera.flythrough(...args);
}
export function path(...args: Parameters<C["path"]>): ReturnType<C["path"]> {
  return fullCamera.path(...args);
}
export function orthographic(...args: Parameters<C["orthographic"]>): ReturnType<C["orthographic"]> {
  return fullCamera.orthographic(...args);
}
export function isometric(...args: Parameters<C["isometric"]>): ReturnType<C["isometric"]> {
  return fullCamera.isometric(...args);
}
export function worldBounds(...args: Parameters<C["worldBounds"]>): ReturnType<C["worldBounds"]> {
  return fullCamera.worldBounds(...args);
}
export function framePose(...args: Parameters<C["framePose"]>): ReturnType<C["framePose"]> {
  return fullCamera.framePose(...args);
}
export function frame(...args: Parameters<C["frame"]>): ReturnType<C["frame"]> {
  return fullCamera.frame(...args);
}
export function frameScene(...args: Parameters<C["frameScene"]>): ReturnType<C["frameScene"]> {
  return fullCamera.frameScene(...args);
}
export function auto(...args: Parameters<C["auto"]>): ReturnType<C["auto"]> {
  return fullCamera.auto(...args);
}
export function autoFrame(...args: Parameters<C["autoFrame"]>): ReturnType<C["autoFrame"]> {
  return fullCamera.autoFrame(...args);
}
export function frameAsset(...args: Parameters<C["frameAsset"]>): ReturnType<C["frameAsset"]> {
  return fullCamera.frameAsset(...args);
}
export function charts(...args: Parameters<C["charts"]>): ReturnType<C["charts"]> {
  return fullCamera.charts(...args);
}
export function city(...args: Parameters<C["city"]>): ReturnType<C["city"]> {
  return fullCamera.city(...args);
}
export function materials(...args: Parameters<C["materials"]>): ReturnType<C["materials"]> {
  return fullCamera.materials(...args);
}
export function physics(...args: Parameters<C["physics"]>): ReturnType<C["physics"]> {
  return fullCamera.physics(...args);
}
export function product(...args: Parameters<C["product"]>): ReturnType<C["product"]> {
  return fullCamera.product(...args);
}
export function solar(...args: Parameters<C["solar"]>): ReturnType<C["solar"]> {
  return fullCamera.solar(...args);
}
export function humanoid(...args: Parameters<C["humanoid"]>): ReturnType<C["humanoid"]> {
  return fullCamera.humanoid(...args);
}
export function miniGolf(...args: Parameters<C["miniGolf"]>): ReturnType<C["miniGolf"]> {
  return fullCamera.miniGolf(...args);
}
export function neon(...args: Parameters<C["neon"]>): ReturnType<C["neon"]> {
  return fullCamera.neon(...args);
}

export {
  createShoulderCamera as shoulder,
  createCollisionAwareOrbit as collisionAwareOrbit,
  createTraumaShake as shake,
  createPunchIn as punchIn,
  createFollowRig as followRig,
  createGameCameraRig as gameRig
} from "../../agent-api/GameCameraRigs.js";

export {
  cameraDirector as director,
  cameraIsometricCutaway as isometricCutaway
} from "../../agent-api/nodes/frontierSystems.js";
export { cameraBuoyant as buoyant } from "../../agent-api/world/underwaterAndOcean.js";
export { cameraTakes as takes } from "../../agent-api/nodes/directingPack.js";
