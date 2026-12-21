/**
 * Device flag shared by the ray-traced sun shadow producer (contact-shadow contributor) and the shadow bridge, kept in
 * its own module so the bridge does not load the BVH builder (`RayTracedSunShadows.ts`) on the boot path.
 */
const activeDevices = new WeakMap<object, boolean>();

/** Recorded by the contact-shadow contributor after each shading-phase attempt. */
export function recordRayTracedSunShadows(device: object, publishedWithReplace: boolean): void {
  activeDevices.set(device, publishedWithReplace);
}

/**
 * True when the last frame on `device` published a traced sun-visibility mask whose config had
 * `replaceShadowMap: true`. The shadow bridge reads it to skip the sun's shadow map; any frame that does not publish a
 * traced mask (degraded, failed, node removed) sets it back to false, so the map returns on the next frame.
 */
export function rayTracedSunShadowsActive(device: object): boolean {
  return activeDevices.get(device) === true;
}
