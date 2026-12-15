import type { WebXRLightSample } from "@aura3d/input";
import type { RenderSource } from "@aura3d/rendering";

interface EyeLight extends WebXRLightSample { readonly reflectionCubeMap?: unknown }
interface LightDevice {
  withXRLighting?<T>(source: RenderSource, light: EyeLight, submit: (source: RenderSource) => T): T;
}

// The native cube is borrowed. Keep it out of frame history and prepared sources.
const current = new WeakMap<object, EyeLight>();

export function setXREyeLight(canvas: object, light?: WebXRLightSample | null, reflectionCubeMap?: unknown): void {
  if (light) current.set(canvas, { ...light, reflectionCubeMap });
  else current.delete(canvas);
}

export function submitXREye<T>(canvas: object, device: object, source: RenderSource, submit: (source: RenderSource) => T): T {
  const light = current.get(canvas);
  const target = device as LightDevice;
  return light && target.withXRLighting ? target.withXRLighting(source, light, submit) : submit(source);
}
