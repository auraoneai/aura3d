/**
 * Per-frame uniform drivers for post passes that a scene node mounts automatically.
 *
 * A builder whose node carries `userData.auraPostPasses` (an array of `AuraCustomPostPass`) has those passes mounted
 * with `app.post.addPostPass` while the node is in the scene and visible. When the node also carries
 * `userData.auraPostDriver` (an id from the effect handle registry), the effect system resolves the driver and calls
 * `update` once per app frame; every returned value is written with `app.post.setPassUniform(passName, key, value)`.
 */

/** Camera pose handed to a post driver (world space; `fovDeg` is the vertical field of view). */
export interface AuraPostDriverCamera {
  readonly position: readonly [number, number, number];
  readonly forward: readonly [number, number, number];
  readonly up: readonly [number, number, number];
  readonly fovDeg: number;
  readonly near: number;
  readonly far: number;
}

/** One app frame as seen by a post driver. `camera` is null when the app has no camera pose yet. */
export interface AuraPostDriverFrame {
  /** Seconds since the previous app frame. */
  readonly dt: number;
  /** App clock in seconds. */
  readonly time: number;
  readonly camera: AuraPostDriverCamera | null;
  /** Viewport aspect (width / height); absent means the driver assumes 16:9. */
  readonly aspect?: number;
}

/** Uniform writes per pass name: `{ [passName]: { [glslUniformName]: value } }`. */
export type AuraPostDriverUniforms = Readonly<Record<string, Readonly<Record<string, number | readonly number[]>>>>;

/** A live object that turns frame state into pass uniforms. */
export interface AuraPostDriver {
  update(frame: AuraPostDriverFrame): AuraPostDriverUniforms | void;
}
