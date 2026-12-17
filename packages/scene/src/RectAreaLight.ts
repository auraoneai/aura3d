import { ValidationError } from "@aura3d/core";
import { Light } from "./Light.js";

/**
 * A rectangular emitter whose local +X/+Y axes define the surface and whose
 * local -Z axis faces the front. It is one-sided unless twoSided is enabled.
 */
export class RectAreaLight extends Light {
  private currentWidth = 1;
  private currentHeight = 1;
  private currentRange = 10;
  private currentTwoSided = false;
  private currentSampleBudget: number | undefined = undefined;

  constructor(name = "RectAreaLight", id?: string) {
    super("rect-area", name, id);
  }

  get width(): number {
    return this.currentWidth;
  }

  set width(value: number) {
    if (!(value > 0) || !Number.isFinite(value)) {
      throw new ValidationError("RECT_AREA_LIGHT_WIDTH", "Rectangular area-light width must be positive.");
    }
    this.currentWidth = value;
  }

  get height(): number {
    return this.currentHeight;
  }

  set height(value: number) {
    if (!(value > 0) || !Number.isFinite(value)) {
      throw new ValidationError("RECT_AREA_LIGHT_HEIGHT", "Rectangular area-light height must be positive.");
    }
    this.currentHeight = value;
  }

  get twoSided(): boolean {
    return this.currentTwoSided;
  }

  set twoSided(value: boolean) {
    if (typeof value !== "boolean") {
      throw new ValidationError("RECT_AREA_LIGHT_TWO_SIDED", "Rectangular area-light twoSided must be a boolean.");
    }
    this.currentTwoSided = value;
  }

  /**
   * Most shading samples one pixel spends on this light's area integral, or `undefined` (the default) for the full
   * adaptive budget (up to 1,600 on a near-mirror receiver). Glossy receivers integrate the emitter on an adaptive
   * grid of 2 x 2 Gauss points per cell; a budget shrinks both grid axes in proportion until the grid fits. An
   * integer >= 4.
   */
  get sampleBudget(): number | undefined {
    return this.currentSampleBudget;
  }

  set sampleBudget(value: number | undefined) {
    if (value !== undefined && (!Number.isInteger(value) || value < 4)) {
      throw new ValidationError("RECT_AREA_LIGHT_SAMPLE_BUDGET", "Rectangular area-light sampleBudget must be an integer >= 4.");
    }
    this.currentSampleBudget = value;
  }

  /**
   * Finite influence cutoff used by clustered culling and the forward shader.
   * The physical inverse-square response is unchanged inside this distance.
   */
  get range(): number {
    return this.currentRange;
  }

  set range(value: number) {
    if (!(value > 0) || !Number.isFinite(value)) {
      throw new ValidationError("RECT_AREA_LIGHT_RANGE", "Rectangular area-light range must be positive.");
    }
    this.currentRange = value;
  }
}
