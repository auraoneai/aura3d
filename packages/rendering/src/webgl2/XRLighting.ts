import { DirectionalLight } from "@aura3d/scene";
import type { CollectedLight } from "../LightCollector";
import { Texture } from "../Texture";
import { TextureBinding } from "../TextureBinding";
import type { RenderSource } from "../contracts/renderSource";
import type { WebGL2DeviceHost } from "./DeviceHost";

type RGB = readonly [number, number, number];
export interface XRLightFrame {
  readonly direction: RGB | null;
  readonly intensity: RGB | null;
  readonly sphericalHarmonics: readonly number[];
  readonly reflectionCubeMap?: unknown;
}

function primary(frame: XRLightFrame): CollectedLight | undefined {
  const { direction, intensity } = frame;
  if (!direction || !intensity || !intensity.every(Number.isFinite)) return;
  const length = Math.hypot(...direction);
  if (!Number.isFinite(length) || !length) return;
  const source = new DirectionalLight("xr-estimated-key");
  const peak = Math.max(1, ...intensity);
  source.intensity = peak;
  source.color = [Math.max(0, intensity[0]) / peak, Math.max(0, intensity[1]) / peak, Math.max(0, intensity[2]) / peak];
  return {
    kind: "directional", color: source.color, intensity: peak, source,
    direction: [-direction[0] / length || 0, -direction[1] / length || 0, -direction[2] / length || 0],
    position: [0, 0, 0], range: 0, spotAngle: 0, penumbra: 0, castsShadow: false, layerMask: 0xffffffff
  };
}

/** Synchronous only. The scene keeps its original light objects, probe and bindings. */
export function withXRLighting<T>(host: WebGL2DeviceHost, source: RenderSource, frame: XRLightFrame,
  submit: (source: RenderSource) => T): T {
  const key = primary(frame);
  const lit = key ? { ...source, collectedLights: [key, ...Array.from(source.collectedLights ?? []).filter(l => l.kind !== "directional")] } : source;
  const coefficients = frame.sphericalHarmonics;
  if (coefficients.length !== 27 || !coefficients.every(Number.isFinite)) return submit(lit);
  const sh9 = Float32Array.from(coefficients);
  // WebXR uses +Y and +X for the first-order terms. Aura's IBL basis uses -Y and -X.
  for (const i of [3, 4, 5, 9, 10, 11]) sh9[i] = -sh9[i]!;
  const native = frame.reflectionCubeMap as WebGLTexture | undefined;
  const registry = host.textureRegistry;
  const handle = native ?? registry.getFallbackCubeTextureHandle();
  // XR does not expose the face size or a PMREM chain. Use a logical one-level cube
  // descriptor only for sampler selection. No backing storage is allocated for it.
  const cube = new Texture({ label: "xr-reflection", dimension: "cube", width: 64, height: 64, renderAttachment: true });
  registry.prepareStreamedTexture(cube, handle);
  try {
    const overlay: RenderSource & { environmentProbe: null } = {
      ...lit, environmentProbe: null,
      environmentLighting: {
        color: [0, 0, 0], intensity: 0, environmentMapIntensity: 1, environmentMapSpecularIntensity: native ? 1 : 0,
        environmentMapMipCount: 1, environmentMapEncoding: "linear",
        ...(native ? { environmentCubeMapTexture: new TextureBinding({ name: "u_environmentCubeMapTexture", texture: cube }) } : {}),
        environmentProbe: {
          kind: "environment-probe", source: "capture", specularCube: cube, sh9, mipCount: 1, faceSize: 64,
          shTexture: null, background: null, dispose() { /* the frame owns this binding */ }
        }
      }
    };
    return submit(overlay);
  } finally {
    try {
      if (!host.contextLost && !host.disposed) registry.unprepareStreamedTexture(cube, handle);
    } finally {
      cube.dispose();
    }
  }
}
