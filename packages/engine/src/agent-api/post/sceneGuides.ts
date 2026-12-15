import { identityMat4, invertMat4, multiplyMat4, type Mat4 } from "@aura3d/scene";
import type { CameraLike, RenderItem, RenderTarget } from "@aura3d/rendering";
import type { ScenePassOptions } from "./scenePass.js";

type Key = NonNullable<RenderItem["temporalObjectKey"]> | RenderItem;
interface Pose { readonly id: number; readonly model: Mat4 }
interface Frame {
  readonly poses: Map<Key, Pose[]>;
  readonly projection: Mat4;
  readonly width: number;
  readonly height: number;
}
const matrix = (value?: Float32Array | readonly number[]) => value ? Array.from(value) as Mat4 : identityMat4();
const cameraMatrix = (camera: CameraLike) => camera.viewProjectionMatrix ? matrix(camera.viewProjectionMatrix)
  : multiplyMat4(matrix(camera.projectionMatrix), matrix(camera.viewMatrix));

/** The byte order is independent of host endianness. Zero is reserved for uncovered pixels. */
export function sceneIdBytes(id: number): Float32Array {
  if (!Number.isInteger(id) || id < 1 || id > 0xffffffff) throw new Error("POST_SCENE_ID");
  return Float32Array.of((id & 255) / 255, ((id >>> 8) & 255) / 255, ((id >>> 16) & 255) / 255, (id >>> 24) / 255);
}

function instanceItem(item: RenderItem, index: number, count: number): RenderItem {
  if (!item.instanceTransforms && item.instanceCount === undefined) return item;
  const slice = (data: NonNullable<RenderItem["instanceColors"]>) => {
    const stride = data.length / count;
    return data.slice(stride * index, stride * (index + 1));
  };
  return {
    ...item, instanceCount: 1,
    ...(item.instanceTransforms ? { instanceTransforms: slice(item.instanceTransforms) } : {}),
    ...(item.instanceColors ? { instanceColors: slice(item.instanceColors) } : {}),
    ...(item.instanceEmissive ? { instanceEmissive: slice(item.instanceEmissive) } : {}),
    ...(item.instanceAttributes ? { instanceAttributes: item.instanceAttributes.map(attribute => {
      const start = (attribute.offset ?? 0) + Math.floor(index / (attribute.divisor ?? 1)) * (attribute.stride ?? attribute.components);
      return { ...attribute, stride: attribute.components, offset: 0, divisor: 1,
        data: attribute.data.slice(start, start + attribute.components) };
    }) } : {})
  };
}

/** Commit only complete frames. A missing surface never inherits another object's motion. */
export function sceneGuideHistory() {
  let previous: Frame | undefined;
  let serial = 0;
  return {
    reset() { previous = undefined; },
    prepare(scene: ScenePassOptions, target: RenderTarget) {
      const items = scene.scene.scene ? scene.renderer.collectSceneGuideItems?.(scene.scene, scene.camera) : scene.scene.renderItems;
      if (!items) throw new Error("POST_SCENE_ITEMS_REQUIRED");
      const width = scene.viewport?.width ?? target.width;
      const height = scene.viewport?.height ?? target.height;
      const next: Frame = { poses: new Map(), projection: cameraMatrix(scene.camera), width, height };
      const history = previous?.width === width && previous.height === height ? previous : undefined;
      const objects: RenderItem[] = [];
      const ids = new Set<number>();
      const motion = scene.outputs?.channels.includes("velocity");
      for (const source of items) {
        const key = source.temporalObjectKey ?? source.diagnosticNodeId ?? source;
        if (next.poses.has(key)) throw new Error("POST_SCENE_DUPLICATE_KEY");
        const poses: Pose[] = [];
        next.poses.set(key, poses);
        const count = source.instanceCount ?? (source.instanceTransforms ? source.instanceTransforms.length / 16 : 1);
        if (!Number.isSafeInteger(count) || count < 0 || (source.instanceTransforms && source.instanceTransforms.length !== count * 16)) {
          throw new Error("POST_SCENE_INSTANCE_COUNT");
        }
        for (let i = 0; i < count; ++i) {
          const item = instanceItem(source, i, count);
          const old = history?.poses.get(key)?.[i];
          const id = scene.outputs?.objectId?.(source, i) ?? old?.id ?? ++serial;
          if (ids.has(id)) throw new Error("POST_SCENE_DUPLICATE_ID");
          ids.add(id);
          const model = multiplyMat4(multiplyMat4(matrix(item.modelMatrix), matrix(item.instanceTransforms)), matrix(item.geometryMatrix));
          poses.push({ id, model });
          const previousClip = motion && old && history
            ? multiplyMat4(multiplyMat4(history.projection, old.model), invertMat4(model)) : next.projection;
          const { onBeforeRender, onAfterRender, ...draw } = item;
          objects.push({ ...draw, ...(scene.override ? { material: scene.override } : {}),
            sceneGuide: { channel: "id", bytes: sceneIdBytes(id), previousClip: Float32Array.from(previousClip),
              halfSize: Float32Array.of(width / 2, (scene.renderer.device?.kind === "webgpu" ? -height : height) / 2) } });
        }
      }
      return { objects, commit() { previous = next; } };
    }
  };
}
