import { ValidationError } from "@aura3d/core";
import { Bounds3 } from "./Bounds.js";
import { Light } from "./Light.js";
import { PointLightShadow } from "./LightShadow.js";

/**
 * A light that shines in every direction from its position. `range` is the distance in world units
 * the light reaches (default 10); assigning a value that is not positive and finite throws a
 * `ValidationError`. `getWorldBounds()` returns the axis-aligned cube of side `2 * range` around the
 * light's world position, as of the last world-matrix update.
 *
 * @example
 * ```ts
 * import { PointLight } from "@aura3d/engine/renderer";
 *
 * const lamp = new PointLight("lamp");
 * lamp.transform.setPosition(0, 3, 0);
 * lamp.range = 4;
 * lamp.color = [1, 0.8, 0.6];
 * lamp.updateWorldTransform();
 * const bounds = lamp.getWorldBounds();
 * console.log(bounds.min, bounds.max); // [-4, -1, -4] [4, 7, 4]
 * ```
 */
export class PointLight extends Light {
  override readonly shadow: PointLightShadow;
  private currentRange = 10;
  private currentDecay = 2;

  constructor(name = "PointLight", id?: string) {
    super("point", name, id);
    this.shadow = new PointLightShadow();
  }

  get range(): number {
    return this.currentRange;
  }

  set range(value: number) {
    if (!(value > 0) || !Number.isFinite(value)) throw new ValidationError("POINT_LIGHT_RANGE", "Point light range must be positive.");
    this.currentRange = value;
  }

  /** Inverse-power distance falloff exponent. Defaults to 2. */
  get decay(): number {
    return this.currentDecay;
  }

  set decay(value: number) {
    if (!Number.isFinite(Math.fround(value))) throw new ValidationError("POINT_LIGHT_DECAY", "Point light decay must be finite.");
    this.currentDecay = value;
  }

  getWorldBounds(): Bounds3 {
    const p = this.transform.worldMatrix;
    return Bounds3.fromCenterSize([p[12], p[13], p[14]], [this.range * 2, this.range * 2, this.range * 2]);
  }
}
