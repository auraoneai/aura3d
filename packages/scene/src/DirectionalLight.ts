import { normalizeVec3, type Vec3 } from "./MathTypes.js";
import { Light } from "./Light.js";
import { DirectionalLightShadow } from "./LightShadow.js";

/**
 * A light with parallel rays, such as the sun. Only its orientation matters: it shines along its local
 * -Z axis. `color` defaults to white, `intensity` to 1 (negative or non-finite values throw) and
 * `castsShadow` to false. `getDirection()` returns the unit direction the light travels, read from the
 * world matrix as last updated, so call `updateWorldTransform()` after turning the light.
 *
 * @example
 * ```ts
 * import { DirectionalLight, Scene } from "@aura3d/engine/renderer";
 *
 * const scene = new Scene();
 * const sun = scene.createLight("directional", "sun");
 * scene.root.addChild(sun);
 * sun.transform.setPosition(0, 10, 0);
 * sun.lookAt([0, 0, 0]);
 * sun.intensity = 3;
 * scene.update();
 * console.log(sun instanceof DirectionalLight, sun.getDirection()); // true, about [0, -1, 0]
 * ```
 */
export class DirectionalLight extends Light {
  override readonly shadow: DirectionalLightShadow;

  constructor(name = "DirectionalLight", id?: string) {
    super("directional", name, id);
    this.shadow = new DirectionalLightShadow();
  }

  getDirection(): Vec3 {
    const m = this.transform.worldMatrix;
    return normalizeVec3([-m[8], -m[9], -m[10]]);
  }
}
