import { ValidationError } from "@aura3d/core";
import { Light } from "./Light.js";
import { SpotLightShadow } from "./LightShadow.js";

/**
 * A cone of light shining along the node's local -Z axis. `angle` is measured in radians from that axis
 * to the edge of the cone and must lie strictly between 0 and PI / 2 (default PI / 4); `penumbra` is the
 * share of the cone, 0 to 1, over which the edge fades (default 0, a hard edge); `range` is the reach in
 * world units (default 10). Each setter throws a `ValidationError` for a value outside its range.
 *
 * @example
 * ```ts
 * import { SpotLight } from "@aura3d/engine/renderer";
 *
 * const spot = new SpotLight("stage-spot");
 * spot.transform.setPosition(0, 5, 2);
 * spot.lookAt([0, 0, 0]);
 * spot.angle = Math.PI / 8;
 * spot.penumbra = 0.3;
 * spot.range = 12;
 * spot.castsShadow = true;
 * ```
 */
export class SpotLight extends Light {
  override readonly shadow: SpotLightShadow;
  private currentAngle = Math.PI / 4;
  private currentPenumbra = 0;
  private currentRange = 10;
  private currentDecay = 2;

  constructor(name = "SpotLight", id?: string) {
    super("spot", name, id);
    this.shadow = new SpotLightShadow();
  }

  get angle(): number {
    return this.currentAngle;
  }

  set angle(value: number) {
    if (!(value > 0 && value < Math.PI / 2)) throw new ValidationError("SPOT_LIGHT_ANGLE", "Spot light angle must be within (0, PI / 2).");
    this.currentAngle = value;
  }

  get penumbra(): number {
    return this.currentPenumbra;
  }

  set penumbra(value: number) {
    if (!(value >= 0 && value <= 1)) throw new ValidationError("SPOT_LIGHT_PENUMBRA", "Spot light penumbra must be within [0, 1].");
    this.currentPenumbra = value;
  }

  get range(): number {
    return this.currentRange;
  }

  set range(value: number) {
    if (!(value > 0) || !Number.isFinite(value)) throw new ValidationError("SPOT_LIGHT_RANGE", "Spot light range must be positive.");
    this.currentRange = value;
  }

  /** Inverse-power distance falloff exponent. Defaults to 2. */
  get decay(): number {
    return this.currentDecay;
  }

  set decay(value: number) {
    if (!Number.isFinite(Math.fround(value))) throw new ValidationError("SPOT_LIGHT_DECAY", "Spot light decay must be finite.");
    this.currentDecay = value;
  }
}
