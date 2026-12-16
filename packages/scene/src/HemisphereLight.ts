import { type Vector3 } from "@aura3d/math";
import { normalizeVec3, type Vec3 } from "./MathTypes.js";
import { Light } from "./Light.js";

/**
 * Sky/ground hemisphere irradiance light (`THREE.HemisphereLight`).
 * Positioned above the scene (default `[0, 1, 0]`): its sky direction is `normalize(worldPosition)`.
 * `color` (aliased as `skyColor`) illuminates upward-facing normals; `groundColor` illuminates downward-facing normals.
 */
export class HemisphereLight extends Light {
  groundColor: Vec3 | Vector3 = [1, 1, 1];

  constructor(name = "HemisphereLight", id?: string, skyColor: Vec3 | Vector3 = [1, 1, 1], groundColor: Vec3 | Vector3 = [1, 1, 1], intensity = 1) {
    super("hemisphere", name, id);
    this.color = skyColor;
    this.groundColor = groundColor;
    this.intensity = intensity;
    this.transform.setPosition(0, 1, 0);
  }

  /** Alias for `color` matching `lights.hemisphere({ skyColor })`. */
  get skyColor(): Vec3 | Vector3 {
    return this.color;
  }

  set skyColor(value: Vec3 | Vector3) {
    this.color = value;
  }

  /** Unit sky axis derived from the light's world position (Three.js HemisphereLight convention). */
  getDirection(): Vec3 {
    const m = this.transform.worldMatrix;
    const len = Math.hypot(m[12], m[13], m[14]);
    return len > 1e-12 ? normalizeVec3([m[12], m[13], m[14]]) : [0, 1, 0];
  }
}
