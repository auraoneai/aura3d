import { ValidationError } from "@aura3d/core";
import { type Mat4, identityMat4 } from "./MathTypes.js";
import { OrthographicCamera } from "./OrthographicCamera.js";
import { PerspectiveCamera } from "./PerspectiveCamera.js";
import type { Camera } from "./Camera.js";

export type LightShadowFilter = "pcf" | "pcss" | "hard" | "vsm";
export type LightShadowFilterQuality = "economy" | "balanced" | "quality";
export type LightShadowNormalBiasUnits = "texel" | "world";

export interface LightShadowMapSize {
  width: number;
  height: number;
}

/**
 * Base shadow configuration owned by shadow-casting lights (`DirectionalLight`, `SpotLight`, `PointLight`),
 * matching Three.js `LightShadow`. Supports per-light `autoUpdate`/`needsUpdate`, shadow camera frustum,
 * map dimensions, filter/softness, and receiver bias controls.
 */
export class LightShadow<TCamera extends Camera = Camera> {
  readonly camera: TCamera;
  readonly mapSize: LightShadowMapSize = { width: 512, height: 512 };
  readonly matrix: Mat4 = identityMat4();
  map: unknown = null;

  private currentBias = 0;
  private currentNormalBias = 0;
  private currentNormalBiasUnits: LightShadowNormalBiasUnits = "texel";
  private currentRadius = 1;
  private currentBlurSamples = 8;
  private currentIntensity = 1;
  private currentFilter: LightShadowFilter | undefined = undefined;
  private currentFilterQuality: LightShadowFilterQuality | undefined = undefined;
  private currentAutoUpdate = true;
  private currentNeedsUpdate = false;
  private revisionCounter = 0;

  constructor(camera: TCamera) {
    this.camera = camera;
  }

  get bias(): number { return this.currentBias; }
  set bias(value: number) {
    if (!Number.isFinite(value)) throw new ValidationError("LIGHT_SHADOW_BIAS", "Shadow bias must be finite.");
    this.currentBias = value;
  }

  get normalBias(): number { return this.currentNormalBias; }
  set normalBias(value: number) {
    if (!Number.isFinite(value) || value < 0) throw new ValidationError("LIGHT_SHADOW_NORMAL_BIAS", "Shadow normalBias must be finite and non-negative.");
    this.currentNormalBias = value;
  }

  get normalBiasUnits(): LightShadowNormalBiasUnits { return this.currentNormalBiasUnits; }
  set normalBiasUnits(value: LightShadowNormalBiasUnits) {
    if (value !== "texel" && value !== "world") throw new ValidationError("LIGHT_SHADOW_NORMAL_BIAS_UNITS", "Shadow normalBiasUnits must be 'texel' or 'world'.");
    this.currentNormalBiasUnits = value;
  }

  /** Softness radius in texels (Three.js `shadow.radius`, aliased as `softness`). */
  get radius(): number { return this.currentRadius; }
  set radius(value: number) {
    if (!Number.isFinite(value) || value < 0) throw new ValidationError("LIGHT_SHADOW_RADIUS", "Shadow radius must be finite and non-negative.");
    this.currentRadius = value;
  }

  get softness(): number { return this.currentRadius; }
  set softness(value: number) { this.radius = value; }

  get blurSamples(): number { return this.currentBlurSamples; }
  set blurSamples(value: number) {
    if (!Number.isSafeInteger(value) || value < 1) throw new ValidationError("LIGHT_SHADOW_BLUR_SAMPLES", "Shadow blurSamples must be a positive integer.");
    this.currentBlurSamples = value;
  }

  get intensity(): number { return this.currentIntensity; }
  set intensity(value: number) {
    if (!Number.isFinite(value) || value < 0 || value > 1) throw new ValidationError("LIGHT_SHADOW_INTENSITY", "Shadow intensity must be in [0, 1].");
    this.currentIntensity = value;
  }

  get filter(): LightShadowFilter | undefined { return this.currentFilter; }
  set filter(value: LightShadowFilter | undefined) {
    if (value !== undefined && value !== "pcf" && value !== "pcss" && value !== "hard" && value !== "vsm") {
      throw new ValidationError("LIGHT_SHADOW_FILTER", "Shadow filter must be 'pcf', 'pcss', 'hard', or 'vsm'.");
    }
    this.currentFilter = value;
  }

  get filterQuality(): LightShadowFilterQuality | undefined { return this.currentFilterQuality; }
  set filterQuality(value: LightShadowFilterQuality | undefined) {
    if (value !== undefined && value !== "economy" && value !== "balanced" && value !== "quality") {
      throw new ValidationError("LIGHT_SHADOW_FILTER_QUALITY", "Shadow filterQuality must be 'economy', 'balanced', or 'quality'.");
    }
    this.currentFilterQuality = value;
  }

  /** When `false`, this light keeps its last rendered shadow map until `needsUpdate = true` is set. */
  get autoUpdate(): boolean { return this.currentAutoUpdate; }
  set autoUpdate(value: boolean) {
    if (typeof value !== "boolean") throw new ValidationError("LIGHT_SHADOW_AUTO_UPDATE", "Shadow autoUpdate must be boolean.");
    if (this.currentAutoUpdate !== value) {
      this.currentAutoUpdate = value;
      this.revisionCounter += 1;
    }
  }

  /** Requests a single shadow map re-render for this light when `autoUpdate` is `false`. */
  get needsUpdate(): boolean { return this.currentNeedsUpdate; }
  set needsUpdate(value: boolean) {
    if (typeof value !== "boolean") throw new ValidationError("LIGHT_SHADOW_NEEDS_UPDATE", "Shadow needsUpdate must be boolean.");
    this.currentNeedsUpdate = value;
    if (value) this.revisionCounter += 1;
  }

  /** Monotonic per-light shadow update revision read by the shadow bridge. */
  get updateRevision(): number { return this.revisionCounter; }

  setMapSize(width: number, height = width): this {
    if (!Number.isSafeInteger(width) || width <= 0 || !Number.isSafeInteger(height) || height <= 0) {
      throw new ValidationError("LIGHT_SHADOW_MAP_SIZE", "Shadow mapSize dimensions must be positive integers.");
    }
    this.mapSize.width = width;
    this.mapSize.height = height;
    return this;
  }

  copy(source: LightShadow): this {
    this.bias = source.bias;
    this.normalBias = source.normalBias;
    this.normalBiasUnits = source.normalBiasUnits;
    this.radius = source.radius;
    this.blurSamples = source.blurSamples;
    this.intensity = source.intensity;
    this.filter = source.filter;
    this.filterQuality = source.filterQuality;
    this.autoUpdate = source.autoUpdate;
    this.needsUpdate = source.needsUpdate;
    this.mapSize.width = source.mapSize.width;
    this.mapSize.height = source.mapSize.height;
    for (let i = 0; i < 16; i += 1) this.matrix[i] = source.matrix[i]!;
    return this;
  }

  dispose(): void {
    const map = this.map as { dispose?: () => void } | null;
    if (map && typeof map.dispose === "function") map.dispose();
    this.map = null;
  }

  toJSON(): Record<string, unknown> {
    const cam = this.camera as Camera & { near?: number; far?: number };
    return {
      bias: this.bias,
      normalBias: this.normalBias,
      normalBiasUnits: this.normalBiasUnits,
      radius: this.radius,
      blurSamples: this.blurSamples,
      intensity: this.intensity,
      ...(this.filter !== undefined ? { filter: this.filter } : {}),
      ...(this.filterQuality !== undefined ? { filterQuality: this.filterQuality } : {}),
      autoUpdate: this.autoUpdate,
      mapSize: [this.mapSize.width, this.mapSize.height],
      camera: { near: cam.near, far: cam.far }
    };
  }
}

export class DirectionalLightShadow extends LightShadow<OrthographicCamera> {
  constructor() {
    super(new OrthographicCamera({ left: -5, right: 5, top: 5, bottom: -5, near: 0.5, far: 500, name: "DirectionalLightShadowCamera" }));
  }

  clone(): DirectionalLightShadow {
    const copy = new DirectionalLightShadow();
    copy.copy(this);
    copy.camera.left = this.camera.left;
    copy.camera.right = this.camera.right;
    copy.camera.top = this.camera.top;
    copy.camera.bottom = this.camera.bottom;
    copy.camera.near = this.camera.near;
    copy.camera.far = this.camera.far;
    return copy;
  }
}

export class SpotLightShadow extends LightShadow<PerspectiveCamera> {
  private currentFocus = 1;

  constructor() {
    super(new PerspectiveCamera({ fovYRadians: (50 * Math.PI) / 180, aspect: 1, near: 0.5, far: 500, name: "SpotLightShadowCamera" }));
  }

  get focus(): number { return this.currentFocus; }
  set focus(value: number) {
    if (!Number.isFinite(value) || value <= 0 || value > 1) {
      throw new ValidationError("SPOT_LIGHT_SHADOW_FOCUS", "SpotLightShadow focus must be in (0, 1].");
    }
    this.currentFocus = value;
  }

  override copy(source: SpotLightShadow): this {
    super.copy(source);
    this.focus = source.focus;
    this.camera.fovYRadians = source.camera.fovYRadians;
    this.camera.aspect = source.camera.aspect;
    this.camera.near = source.camera.near;
    this.camera.far = source.camera.far;
    return this;
  }

  clone(): SpotLightShadow {
    return new SpotLightShadow().copy(this);
  }

  override toJSON(): Record<string, unknown> {
    return { ...super.toJSON(), focus: this.focus };
  }
}

export class PointLightShadow extends LightShadow<PerspectiveCamera> {
  constructor() {
    super(new PerspectiveCamera({ fovYRadians: Math.PI / 2, aspect: 1, near: 0.5, far: 500, name: "PointLightShadowCamera" }));
  }

  override copy(source: PointLightShadow): this {
    super.copy(source);
    this.camera.fovYRadians = source.camera.fovYRadians;
    this.camera.aspect = source.camera.aspect;
    this.camera.near = source.camera.near;
    this.camera.far = source.camera.far;
    return this;
  }

  clone(): PointLightShadow {
    return new PointLightShadow().copy(this);
  }
}
