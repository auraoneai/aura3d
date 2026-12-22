// 5.1 cold-start default look: a scene that authors NO look, light, environment, effect, sky or scene kit (the first
// frame an agent writes from geometry alone) gets the hero-stage defaults appended at mount. Any scene that specifies
// any of those, or any node kind this module does not know, is returned untouched (same object), so authored looks
// render exactly as before.

import type { AuraModelNode, AuraPrimitiveNode, AuraSceneNode, AuraSceneSnapshot, AuraVec3 } from "../nodes/types.js";
import { AURA_NORMALIZED_MODEL_MAX_DIMENSION } from "../SceneGroundingUtils.js";
import { isPositiveFinite, primitiveSize, shouldNormalizeModelNode } from "../sceneMathCore.js";
import { heroStage } from "./lookStage.js";
import { markStudioMaterial } from "../nodes/studioMaterial.js";

/** Node kinds that are plain geometry/structure. Anything else (light, environment, effect, look, scene kit, ...) means the scene is authored. */
const GEOMETRY_KINDS: ReadonlySet<string> = new Set(["model", "primitive", "group", "label", "interaction", "line", "points", "sprite", "batched"]);

/** `?a3d-cold-start-look=0` (URL) or `A3D_COLD_START_LOOK=0` (env) turns the default off, for A/B captures and as an escape hatch. */
export function coldStartLookEnabled(): boolean {
  try {
    if (typeof location !== "undefined" && /[?&]a3d-cold-start-look=(0|off|false)(&|$)/.test(location.search)) return false;
    if (typeof process !== "undefined" && process.env && /^(0|off|false)$/.test(process.env.A3D_COLD_START_LOOK ?? "")) return false;
  } catch {
    /* no location/process: default on */
  }
  return true;
}

/**
 * The default applies to forward main-thread apps on WebGL2, WebGPU, or `"auto"`. Apps that select deferred/visibility
 * drawing paths, worker/async frame modes, safe-basic mode, or custom texture-residency budgets are left untouched.
 */
export function coldStartLookApplies(options: { readonly worker?: unknown; readonly frameMode?: unknown; readonly renderer?: unknown }): boolean {
  if (!coldStartLookEnabled()) return false;
  // Real browsers only: node, jsdom-less unit tests and benchmark harnesses that inject a renderer have neither WebGL2 nor WebGPU globals.
  const hasBrowserGpu =
    typeof (globalThis as { WebGL2RenderingContext?: unknown }).WebGL2RenderingContext !== "undefined" ||
    typeof (globalThis as { navigator?: { gpu?: unknown } }).navigator?.gpu !== "undefined";
  if (!hasBrowserGpu) return false;
  if (options.worker !== undefined || options.frameMode === "async") return false;
  if (options.renderer === undefined) return true;
  const r = options.renderer as {
    readonly backend?: unknown;
    readonly qualityProfile?: unknown;
    readonly drawingPath?: unknown;
    readonly textureResidency?: unknown;
    readonly mode?: unknown;
    readonly fallback?: unknown;
    readonly requiredFeatures?: readonly unknown[];
  };
  if (r.backend !== undefined && r.backend !== "webgl2" && r.backend !== "webgpu" && r.backend !== "auto") return false;
  if (r.qualityProfile === "experimental-webgpu") return false;
  if (r.drawingPath !== undefined || r.textureResidency !== undefined) return false;
  if (r.mode === "safe-basic" || r.fallback !== undefined || (r.requiredFeatures?.length ?? 0) > 0) return false;
  return true;
}

interface Extent {
  min: [number, number, number];
  max: [number, number, number];
  count: number;
  flatFloor: boolean;
  /** Lowest drawn point, where the hero floor goes. Tighter than `min[1]`, which comes from a cube around each node. */
  bottom: number;
  /** A model drawn in its file's own units whose size is not recorded: nothing says where its lowest point is. */
  unknownBottom: boolean;
}

function scaleOf(scale: number | AuraVec3 | undefined): number {
  if (scale === undefined) return 1;
  return typeof scale === "number" ? Math.abs(scale) : Math.max(Math.abs(scale[0]), Math.abs(scale[1]), Math.abs(scale[2]));
}

function verticalScaleOf(scale: number | AuraVec3 | undefined): number {
  return scale === undefined ? 1 : Math.abs(typeof scale === "number" ? scale : scale[1]);
}

function isTilted(node: { readonly rotation?: unknown; readonly quaternion?: unknown }): boolean {
  if (node.quaternion !== undefined) return true;
  const r = node.rotation as readonly number[] | undefined;
  return Array.isArray(r) && (Math.abs(r[0] ?? 0) > 1e-6 || Math.abs(r[2] ?? 0) > 1e-6);
}

/** The file's own vertical extent, when the asset record carries inspected bounds. */
function recordedVerticalBounds(node: AuraModelNode): readonly [number, number] | undefined {
  const bounds = (node.asset as { metadata?: { boundsMetadata?: { min?: readonly number[]; max?: readonly number[] } } } | undefined)?.metadata?.boundsMetadata;
  const low = bounds?.min?.[1], high = bounds?.max?.[1];
  return Number.isFinite(low) && Number.isFinite(high) ? [low!, high!] : undefined;
}

/** Plain geometry (`true`) vs authored (`false`), collecting a rough world extent. Rotation is ignored: a bounding sphere is enough for lights. */
function scan(nodes: readonly AuraSceneNode[], origin: AuraVec3, scale: number, extent: Extent, tiltedParent = false): boolean {
  for (const raw of nodes) {
    const node = raw as unknown as Record<string, unknown> & { kind?: string };
    if (typeof node.kind !== "string" || !GEOMETRY_KINDS.has(node.kind)) return false;
    const position = (node.position as AuraVec3 | undefined) ?? [0, 0, 0];
    const s = scale * scaleOf(node.scale as number | AuraVec3 | undefined);
    const here: AuraVec3 = [origin[0] + position[0] * scale, origin[1] + position[1] * scale, origin[2] + position[2] * scale];
    const tilted = tiltedParent || isTilted(node as { readonly rotation?: unknown; readonly quaternion?: unknown });
    if (node.kind === "group") {
      if (typeof node.name === "string" && node.name.startsWith("aura-look:")) return false;
      if (!scan((node.children as readonly AuraSceneNode[] | undefined) ?? [], here, s, extent, tilted)) return false;
      continue;
    }
    if (node.kind === "primitive" || node.kind === "model") {
      let half = 0.5;
      let flat = false;
      const sy = scale * verticalScaleOf(node.scale as number | AuraVec3 | undefined);
      /** Distance from the node's origin down to its lowest point; undefined when the node is tilted. */
      let drop: number | undefined;
      // A model fitted to a size stands on its origin; one in the file's own units keeps the file's pivot.
      let lift = 0;
      if (node.kind === "primitive") {
        const size = node.size as number | AuraVec3 | undefined;
        const dims: AuraVec3 = size === undefined ? [1, 1, 1] : typeof size === "number" ? [size, size, size] : size;
        half = Math.max(...dims.map((d) => Math.abs(d))) / 2;
        flat = node.primitive === "plane" || (dims[1] < Math.max(dims[0], dims[2]) * 0.05 && Math.max(dims[0], dims[2]) * s > 6);
        drop = primitiveSize(node as unknown as AuraPrimitiveNode)[1] / 2 * sy;
        if (node.primitive === "plane") drop = 0;
      } else {
        const target = [node.targetMaxDimension, node.targetLength, node.targetHeight].find((v) => typeof v === "number" && Number.isFinite(v) && v > 0);
        const modelNode = node as unknown as AuraModelNode;
        if (shouldNormalizeModelNode(modelNode)) {
          half = (typeof target === "number" ? target : AURA_NORMALIZED_MODEL_MAX_DIMENSION) / 2;
          lift = half * sy;
          drop = 0;
        } else {
          half = typeof target === "number" ? target / 2 : 0.5;
          const recorded = isPositiveFinite(target as number | undefined) ? undefined : recordedVerticalBounds(modelNode);
          if (recorded) {
            half = Math.max(1e-3, (recorded[1] - recorded[0]) / 2);
            lift = (recorded[0] + recorded[1]) / 2 * sy;
            drop = -recorded[0] * sy;
          } else {
            extent.unknownBottom = true;
          }
        }
      }
      const r = half * s;
      if (tilted) drop = undefined;
      const instances = (node.instances as readonly { position?: AuraVec3 }[] | undefined) ?? [];
      const positions: AuraVec3[] = [here, ...instances.map((i) => {
        const p = i.position ?? [0, 0, 0];
        return [here[0] + p[0] * s, here[1] + p[1] * s, here[2] + p[2] * s] as AuraVec3;
      })];
      for (const p of positions) {
        for (let a = 0; a < 3; a++) {
          const c = a === 1 ? p[a] + lift : p[a]!;
          extent.min[a] = Math.min(extent.min[a]!, c - r);
          extent.max[a] = Math.max(extent.max[a]!, c + r);
        }
        extent.bottom = Math.min(extent.bottom, p[1] - (drop ?? r - lift));
      }
      if (flat) extent.flatFloor = true;
      extent.count++;
    }
  }
  return true;
}

export interface AuraAnimatedLookOptions {
  /** Union of supplied world-space pose bounds must cover all animated geometry. */
  readonly poses: readonly { readonly min: AuraVec3; readonly max: AuraVec3 }[];
  readonly aspect: number;
  /** A snapshot always contains a camera, so provenance must be explicit. */
  readonly cameraSource: "authored" | "inferred";
  readonly intentionalSilhouette?: boolean;
}

/**
 * The snapshot with hero-stage defaults appended when (and only when) it carries no authored look. Returns the same
 * object otherwise. The scene background is kept; the floor fades into it.
 */
export function withColdStartLook(snapshot: AuraSceneSnapshot, animation?: AuraAnimatedLookOptions): AuraSceneSnapshot {
  if (snapshot.backgroundImage !== undefined || animation?.intentionalSilhouette) return snapshot;
  const extent: Extent = { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity], count: 0, flatFloor: false, bottom: Infinity, unknownBottom: false };
  if (!scan(snapshot.nodes, [0, 0, 0], 1, extent) || extent.count === 0) return snapshot;
  if (animation) {
    if (!animation.poses.length || !Number.isFinite(animation.aspect) || animation.aspect <= 0) return snapshot;
    extent.min = [Infinity, Infinity, Infinity];
    extent.max = [-Infinity, -Infinity, -Infinity];
    for (const pose of animation.poses) {
      for (let i = 0; i < 3; i++) {
        if (pose.min[i] > pose.max[i]) return snapshot;
        extent.min[i] = Math.min(extent.min[i], pose.min[i]);
        extent.max[i] = Math.max(extent.max[i], pose.max[i]);
      }
    }
    extent.bottom = extent.min[1];
    extent.unknownBottom = false;
  }
  const center: AuraVec3 = [(extent.min[0] + extent.max[0]) / 2, (extent.min[1] + extent.max[1]) / 2, (extent.min[2] + extent.max[2]) / 2];
  const radius = Math.max(0.25, Math.hypot(extent.max[0] - extent.min[0], extent.max[1] - extent.min[1], extent.max[2] - extent.min[2]) / 2);
  if (!Number.isFinite(radius) || !Number.isFinite(center[0] + center[1] + center[2])) return snapshot;
  const stage = heroStage({
    target: center,
    radius,
    // Normal bias is measured in texels. The fitted box makes its world scale follow the posed subject.
    ...(animation ? { shadow: { fit: { center, extent: radius * 1.1 }, normalBias: 1 } } : {}),
    background: snapshot.background,
    // N2: the structured room generated in code, not the `studio` preset. The preset is a file under /aura-environments
    // that a bare app usually does not ship; when it 404s the scene fell back to the uniform neutral floor, which leaves
    // glass invisible and steel flat grey against a light backdrop (benchmark materials-1).
    environment: "room",
    // The hero key/fill/rim already light the subject; at full strength the room's diffuse term on top of them washed a
    // light backdrop to white, and clear glass (which shows the backdrop) disappeared into it. At 0.4 the room is the
    // reflection source and a soft fill: on the materials-1 rebuild the backdrop drops from about 242 to 230 (sRGB luma)
    // and the glass reads against it.
    environmentIntensity: 0.4,
    // The floor sits under the lowest point; a scene that already brings a ground gets lights and studio IBL only,
    // and so does a model in its file's own units with no recorded size, which a guessed floor would cut through.
    floor: extent.flatFloor || extent.unknownBottom ? false : { y: extent.bottom - 0.001 }
  }).toJSON();
  let camera = snapshot.camera;
  if (animation?.cameraSource === "inferred") {
    // The bounding sphere subtends asin(radius/distance). Reserve 10% of the
    // tighter viewport axis even for portrait displays and off-center poses.
    const fov = 40;
    const halfAngle = Math.atan(0.9 * Math.min(1, animation.aspect) * Math.tan(fov * Math.PI / 360));
    const distance = radius / Math.sin(halfAngle);
    if (!Number.isFinite(distance + radius)) return snapshot;
    const offset = distance / Math.hypot(1, 0.55, 1);
    camera = {
      mode: "perspective", target: center, fov,
      position: [center[0] + offset, center[1] + 0.55 * offset, center[2] + offset],
      near: (distance - radius) * 0.9, far: (distance + radius) * 1.1
    };
  }
  return { ...snapshot, camera, nodes: [...markTransmissiveMaterials(snapshot.nodes), stage] };
}

/**
 * Transmissive materials in a cold-start scene get the studio-material hint, so the app turns physical transmission on
 * for them as it does for `material.studioGlass` (otherwise glass draws as a faint alpha blend that vanishes on a light
 * backdrop). Nodes are copied, never mutated; nodes without a transmissive material keep their identity.
 */
function markTransmissiveMaterials(nodes: readonly AuraSceneNode[], depth = 0): AuraSceneNode[] {
  if (depth > 12) return [...nodes];
  return nodes.map((raw) => {
    const node = raw as unknown as { material?: { transmission?: unknown }; children?: readonly AuraSceneNode[] };
    let next: typeof node | undefined;
    if (typeof node.material?.transmission === "number" && node.material.transmission > 0) {
      next = { ...node, material: markStudioMaterial({ ...(node.material as object) }) as typeof node.material };
    }
    if (Array.isArray(node.children)) {
      const children = markTransmissiveMaterials(node.children, depth + 1);
      if (children.some((child, i) => child !== node.children![i])) next = { ...(next ?? node), children };
    }
    return (next ?? raw) as AuraSceneNode;
  });
}
