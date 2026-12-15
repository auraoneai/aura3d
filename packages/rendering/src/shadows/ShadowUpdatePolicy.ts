/**
 * Shadow map update policy (three.js `renderer.shadowMap.autoUpdate` / `needsUpdate`).
 *
 * Automatic updates retain unchanged rigid local shadow maps. A source that carries
 * `shadow.prd02ShadowUpdate = { autoUpdate: false, version }` keeps the maps of the last rendered frame: the bridge
 * returns the same textures and light matrices without drawing a caster, until `version` changes (the app asked for
 * an update) or the frame no longer matches what was drawn (see `frozenShadowKey`).
 */

import type { ForwardShadowMapOptions } from "../ForwardPass";
import type { RenderDevice } from "../RenderDevice";
import type { Prd02BridgedShadowFrame } from "./Prd02ShadowBridge";

/** The update request a render source carries on `shadow.prd02ShadowUpdate`. */
export interface ShadowUpdateRequest {
  readonly targets?: Readonly<Record<string, number>>;
  /** `false` keeps the last rendered shadow maps. `true` (or no request) tracks local caster changes. */
  readonly autoUpdate: boolean;
  /** Bumped by the app to ask for one redraw while `autoUpdate` is false. */
  readonly version: number;
}

/** Shadow map draws and reuses of a device since it first rendered shadows. */
export interface ShadowUpdateStats {
  /** Whether the last shadowed frame used automatic updates. */
  readonly autoUpdate: boolean;
  /** Frames that drew the shadow maps. */
  readonly renders: number;
  /** Frames that reused the maps of an earlier frame and drew no caster. */
  readonly reuses: number;
}

interface FrozenShadowFrame {
  readonly key: string;
  readonly version: number;
  readonly system: object;
  readonly result: ForwardShadowMapOptions;
  readonly frame: Prd02BridgedShadowFrame;
  /** The local light objects the kept frame's slots are keyed by. */
  readonly localLights: readonly object[];
}

const frozenFrames = new WeakMap<RenderDevice, FrozenShadowFrame>();
const stats = new WeakMap<RenderDevice, { autoUpdate: boolean; renders: number; reuses: number }>();

/** The request of `source` when it turns automatic updates off; undefined for every other source. */
export function shadowUpdateRequestOf(source: unknown): ShadowUpdateRequest | undefined {
  if (!source || typeof source !== "object") return undefined;
  const shadow = (source as { readonly shadow?: unknown }).shadow;
  if (!shadow || typeof shadow !== "object") return undefined;
  const request = (shadow as { readonly prd02ShadowUpdate?: Partial<ShadowUpdateRequest> }).prd02ShadowUpdate;
  if (!request || request.autoUpdate !== false) return undefined;
  return { autoUpdate: false, ...(request.targets ? { targets: request.targets } : {}), version: Number.isFinite(request.version) ? request.version! : 0 };
}

/**
 * What a kept frame must still match to be reused. Map size, cascade count and the local casters are structural. A sun
 * fitted to a fixed box keeps its maps whatever the camera does; a sun fitted to the camera is only reusable while the
 * camera has not moved, because its cascades cover the view frustum of the frame that drew them. The pose of every
 * shadow light is part of the key too: the receivers shade with the light's live position, so a map drawn from an
 * older position would put the shadow in the wrong place. Moving a caster does not change the key.
 */
export function frozenShadowKey(input: {
  readonly generation: number | undefined;
  readonly mapSize: number;
  readonly cascades: number;
  readonly maxDistance: number;
  readonly fit: { readonly center: readonly number[]; readonly halfExtents: readonly number[]; readonly depth?: number } | undefined;
  readonly variance?: import("./VarianceShadow").VarianceSettings;
  readonly sunDirection: readonly number[] | null;
  readonly cameraViewProjection: ArrayLike<number>;
  readonly localLights: readonly {
    readonly kind: string;
    readonly size?: number;
    readonly height?: number;
    readonly cubeBlock?: boolean;
    readonly position: readonly number[];
    readonly direction: readonly number[];
    readonly range: number;
    readonly outerAngleRadians?: number;
    readonly near?: number;
    readonly far?: number;
    readonly focus?: number;
    readonly variance?: import("./VarianceShadow").VarianceSettings;
  }[];
}): string {
  const sun = !input.sunDirection
    ? "none"
    : `${input.sunDirection.join(",")}:${input.fit
      ? `box:${input.fit.center.join(",")}:${input.fit.halfExtents.join(",")}:${input.fit.depth ?? "auto"}`
      : `camera:${Array.from(input.cameraViewProjection).join(",")}`}`;
  const local = input.localLights.map((light) => [
    light.kind, light.size ?? 0, light.height ?? 0, light.cubeBlock === true ? 1 : 0, light.position.join(","), light.direction.join(","),
    light.range, light.outerAngleRadians ?? 0, light.near ?? 0, light.far ?? 0, light.focus ?? 1,
    light.variance?.blurSamples, light.variance?.varianceFloor, light.variance?.lightBleedReduction
  ].join(":")).join(";");
  return `${input.generation ?? 0}|${input.mapSize}|${input.cascades}|${input.maxDistance}|${sun}|${local}|${input.variance ? JSON.stringify(input.variance) : ""}`;
}

/** The kept frame for `device` when it was drawn by `system` for the same `request.version` and `key`. */
export function reusableShadowFrame(device: RenderDevice, system: object, request: ShadowUpdateRequest, key: string, localLights: readonly object[] = []): { readonly result: ForwardShadowMapOptions; readonly frame: Prd02BridgedShadowFrame } | undefined {
  const kept = frozenFrames.get(device);
  if (!kept || kept.system !== system || kept.version !== request.version || kept.key !== key) return undefined;
  // The kept slots are keyed by light object: a new scene with lights in the same places still needs a redraw.
  if (kept.localLights.length !== localLights.length || kept.localLights.some((light, index) => light !== localLights[index])) return undefined;
  if (kept.result.texture.texture?.disposed === true) return undefined;
  const entry = stats.get(device) ?? { autoUpdate: false, renders: 0, reuses: 0 };
  entry.autoUpdate = false;
  entry.reuses += 1;
  stats.set(device, entry);
  return kept;
}

/** Records a frame that drew the shadow maps, and keeps it for reuse when `request` turns automatic updates off. */
export function recordShadowRender(
  device: RenderDevice,
  system: object,
  request: ShadowUpdateRequest | undefined,
  key: string,
  result: ForwardShadowMapOptions,
  frame: Prd02BridgedShadowFrame,
  localLights: readonly object[] = [],
  reused = false
): void {
  const entry = stats.get(device) ?? { autoUpdate: true, renders: 0, reuses: 0 };
  entry.autoUpdate = request === undefined;
  if (!reused) entry.renders += 1;
  // Explicit freezes are counted by reusableShadowFrame on lookup.
  else if (!request) entry.reuses += 1;
  stats.set(device, entry);
  if (request) frozenFrames.set(device, { key, version: request.version, system, result, frame, localLights: [...localLights] });
  else frozenFrames.delete(device);
}

/** Shadow map draws and reuses of `device`; null before its first shadowed frame. */
export function shadowUpdateStats(device: RenderDevice | null): ShadowUpdateStats | null {
  const entry = device ? stats.get(device) : undefined;
  return entry ? { autoUpdate: entry.autoUpdate, renders: entry.renders, reuses: entry.reuses } : null;
}
