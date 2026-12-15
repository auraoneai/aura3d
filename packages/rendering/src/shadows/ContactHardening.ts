/**
 * Contact-hardening sun shadows (PCSS). The receiver searches the shadow map for occluders around it, takes their mean
 * depth distance to its own plane and filters with a radius proportional to that distance, so a shadow is sharp where
 * the occluder touches the receiver and widens away from it. This module turns the light's size into the receiver
 * uniform `u_shadowPcss`; the search and the filter are in `program/chunks/shadow_forward.glsl.ts` and
 * `webgpu/GeneratedPbrProgram.ts`.
 */

/** The contact-hardening request of a shadow config. */
export interface ContactHardeningConfig {
  /**
   * The light's angular diameter in radians: a penumbra is `lightSize` world units wide per world unit between the
   * occluder and the receiver (the sun is 0.0093; 0.05 to 0.2 reads as a soft studio light).
   */
  readonly lightSize: number;
  /** Smallest filter radius, in shadow-map texels: the softness of the edge at the contact point. Default 1. */
  readonly minRadiusTexels?: number;
  readonly maxRadiusTexels?: number;
  readonly economy?: boolean;
  readonly balanced?: boolean;
}

/** Largest filter and search radius, in shadow-map texels. 32 taps cover it with a per-pixel rotation. */
export const CONTACT_HARDENING_MAX_RADIUS_TEXELS = 32;

/** Receiver values of one shadow map; `ForwardShadowMapOptions.pcss`. */
export interface ContactHardeningReceiver {
  /** Filter radius in texels per unit of shadow-map depth (0..1) between the occluder and the receiver. */
  readonly radiusPerDepth: number;
  /** Smallest and largest radius, in texels. */
  readonly minRadius: number;
  readonly maxRadius: number;
  readonly economy?: boolean;
  readonly balanced?: boolean;
}

/**
 * Zero-radius PCSS receiver used when the runtime quality governor steps down a defaulted
 * contact-hardening shadow: keeps `ForwardShadowMapOptions.pcss` defined (so the compiled
 * `a3d.shadowContactHardening` shader variant stays cached without mid-session recompilation)
 * while binding `u_shadowPcss.x = 0` (`u_csmRadius = 0`), branching directly to the fixed PCF
 * kernel on both GLSL and WGSL receivers.
 */
export const DISABLED_CONTACT_HARDENING_RECEIVER: ContactHardeningReceiver = Object.freeze({
  radiusPerDepth: 0,
  minRadius: 0,
  maxRadius: 0
});

/** Fourth PCSS uniform component. Keep the original quality and economy codes. */
export function pcssQualityCode(receiver: ContactHardeningReceiver): number {
  return receiver.balanced ? 2 : receiver.economy ? 1 : 0;
}

/**
 * The receiver values for an orthographic light matrix (world to clip, depth in -1..1) whose texels are `texelWorld`
 * world units wide. The matrix's depth row gives the world length of the depth range: a depth gap of `g` (0..1) is
 * `g * depthRange` world units, the penumbra is `lightSize` times that wide, and the filter radius is half of it.
 */
export function contactHardeningReceiver(
  lightMatrix: ArrayLike<number>,
  texelWorld: number,
  config: ContactHardeningConfig
): ContactHardeningReceiver | undefined {
  const depthRow = Math.hypot(lightMatrix[2] ?? 0, lightMatrix[6] ?? 0, lightMatrix[10] ?? 0);
  if (!(depthRow > 0) || !(texelWorld > 0) || !(config.lightSize > 0) || !Number.isFinite(config.lightSize)) return undefined;
  const depthRange = 2 / depthRow;
  const radiusPerDepth = (config.lightSize * depthRange) / (2 * texelWorld);
  if (!Number.isFinite(radiusPerDepth)) return undefined;
  const maxRadius = Math.min(CONTACT_HARDENING_MAX_RADIUS_TEXELS, Math.max(0.5, config.maxRadiusTexels ?? 32));
  const minRadius = Math.min(maxRadius, Math.max(0.5, config.minRadiusTexels ?? 1));
  return { radiusPerDepth, minRadius, maxRadius, ...(config.balanced ? { balanced: true } : config.economy ? { economy: true } : {}) };
}
