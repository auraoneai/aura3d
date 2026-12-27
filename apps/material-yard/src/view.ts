// Camera framing and pointer-to-ground picking. Pure math.
import { nearBasin } from "./drive";
import { basin, type Point } from "./layout";

export interface CameraPose { readonly position: Point; readonly target: Point; readonly fov: number }

/** Opening shot: three-quarter view with the sun raking across the beds from the left. */
export const CAMERA = { eye: [-1.43, 4.3, 7.75] as Point, target: [0.41, 0, 0.54] as Point, fov: 41 } as const;

/** What the camera leans towards: the dozer, or the space between it and the tank while it pours there. */
export function cameraFocus(dozer: { readonly x: number; readonly z: number }, pouring: boolean): { readonly x: number; readonly z: number } {
  if (!pouring || !nearBasin(dozer)) return { x: dozer.x, z: dozer.z };
  return { x: dozer.x + (basin.origin[0] - dozer.x) * 0.65, z: dozer.z + (basin.origin[2] - dozer.z) * 0.65 };
}

/** Landscape frames the whole yard and leans towards the dozer; a tall phone screen follows the dozer closely. */
export function framePose(aspect: number, focus: { readonly x: number; readonly z: number }, still: boolean): CameraPose {
  const tall = Math.min(1, Math.max(0, (1.35 - aspect) / 0.75));
  const lean = still ? tall * 0.85 : 0.12 + tall * 0.73;
  const reach = 1 + tall * 0.46;
  const x = CAMERA.target[0] + (focus.x - CAMERA.target[0]) * lean, z = CAMERA.target[2] + (focus.z - CAMERA.target[2]) * lean * 0.7;
  return {
    position: [x + (CAMERA.eye[0] - CAMERA.target[0]) * reach, CAMERA.eye[1] * reach, z + (CAMERA.eye[2] - CAMERA.target[2]) * reach],
    target: [x, CAMERA.target[1], z],
    fov: CAMERA.fov
  };
}

const normalize = ([x, y, z]: Point): Point => {
  const k = 1 / Math.hypot(x, y, z);
  return [x * k, y * k, z * k];
};

/** Ground point under a pointer. `u` and `v` run from -1 to 1 across the canvas, right and up. */
export function groundUnderPointer(pose: CameraPose, aspect: number, u: number, v: number): { readonly x: number; readonly z: number } | undefined {
  const forward = normalize([pose.target[0] - pose.position[0], pose.target[1] - pose.position[1], pose.target[2] - pose.position[2]]);
  const right = normalize([-forward[2], 0, forward[0]]);
  const up: Point = [-right[2] * forward[1], right[2] * forward[0] - right[0] * forward[2], right[0] * forward[1]];
  const scale = Math.tan((pose.fov * Math.PI) / 360);
  const ray = [0, 1, 2].map((c) => forward[c]! + right[c]! * u * scale * aspect + up[c]! * v * scale);
  if (ray[1]! >= -1e-4) return undefined;
  const t = -pose.position[1] / ray[1]!;
  return { x: pose.position[0] + ray[0]! * t, z: pose.position[2] + ray[2]! * t };
}
