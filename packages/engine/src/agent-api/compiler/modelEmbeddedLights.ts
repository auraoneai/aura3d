// Lights authored inside a model file (glTF `KHR_lights_punctual`), collected for one frame when the model node opts in
// with `embeddedLights: true`. Kept apart from the authored `lights.*` path: these lights belong to the model and follow
// its transform, its animation and its visibility.

import { DirectionalLight, PointLight, RectAreaLight, SpotLight, type Light } from "@aura3d/scene";
import type { AuraModelNode } from "../nodes/types.js";
import type { CollectedLight } from "@aura3d/rendering";

/** The part of an actor this module reads: its scene graph of imported nodes. */
export interface EmbeddedLightSource {
  readonly pipeline: { readonly resources: { readonly scene: { collectLights(): Light[]; updateWorldTransforms(): void } } };
}

const hidden = (light: Light): boolean => {
  for (let node: { visible?: boolean; parent?: unknown } | null | undefined = light; node; node = node.parent as typeof node) {
    if (node.visible === false) return true;
  }
  return false;
};

/** Linear RGB of a scene light, whose colour is stored as a tuple or as a vector object. */
function colorOf(light: Light): readonly [number, number, number] {
  const value: unknown = light.color;
  if (Array.isArray(value)) return [Number(value[0] ?? 1), Number(value[1] ?? 1), Number(value[2] ?? 1)];
  const vector = value as { readonly x?: number; readonly y?: number; readonly z?: number };
  return [vector.x ?? 1, vector.y ?? 1, vector.z ?? 1];
}

/** Transforms a point by a column-major 4 x 4 matrix. */
function transformPoint(m: ArrayLike<number>, x: number, y: number, z: number): [number, number, number] {
  return [m[0]! * x + m[4]! * y + m[8]! * z + m[12]!, m[1]! * x + m[5]! * y + m[9]! * z + m[13]!, m[2]! * x + m[6]! * y + m[10]! * z + m[14]!];
}

/** Transforms a direction by the upper 3 x 3 of a column-major matrix and normalizes it. */
function transformDirection(m: ArrayLike<number>, x: number, y: number, z: number): [number, number, number] {
  const out: [number, number, number] = [m[0]! * x + m[4]! * y + m[8]! * z, m[1]! * x + m[5]! * y + m[9]! * z, m[2]! * x + m[6]! * y + m[10]! * z];
  const length = Math.hypot(out[0], out[1], out[2]);
  return length > 0 ? [out[0] / length, out[1] / length, out[2] / length] : [0, 0, -1];
}

/** Length of the first column of a matrix: the scale the model's placement applies along x. */
function uniformScale(m: ArrayLike<number>): number {
  return Math.hypot(m[0]!, m[1]!, m[2]!);
}

/**
 * The lights of one loaded model, in world space, for this frame.
 *
 * `modelMatrix` is the matrix the model is drawn with (placement, fit and parents), so a light moves, turns and scales
 * with its model. Per the specification a light shines down its node's local -z axis (a rect area light, from the
 * `extras.a3d_rect_area` convention, also spans the node's local x and y by its width and height), a spot cone is measured from that
 * axis, and a point or spot light without `range` reaches to infinity (range 0 here). A range and a position scale with
 * the model; an intensity does not. A hidden light node, or one under a hidden node, is skipped. Shadows are selected by source indices.
 *
 * The file's intensity is used as it is written, the way three.js `GLTFLoader` uses it: the number a file gives a
 * directional light is the irradiance on a surface facing it, and the number it gives a point or spot light is divided
 * by the squared distance. These are the units `lights.directional` and the renderer's point lights already use.
 */
export function collectEmbeddedModelLights(
  actor: EmbeddedLightSource, modelMatrix: ArrayLike<number>, policy: AuraModelNode["embeddedLights"] = true,
  instanceTransforms?: Float32Array
): CollectedLight[] {
  const scene = actor.pipeline.resources.scene;
  const lights = scene.collectLights();
  if (lights.length === 0) return [];
  scene.updateWorldTransforms();
  const collected: CollectedLight[] = [];
  const shadows = typeof policy === "object" ? policy.shadows : undefined;
  const place = (matrix: ArrayLike<number>, instance: number) => {
    const scale = uniformScale(matrix);
    for (const light of lights) {
      if (hidden(light)) continue;
      const kind = light instanceof DirectionalLight ? "directional" : light instanceof SpotLight ? "spot" : light instanceof PointLight ? "point"
        : light instanceof RectAreaLight ? "rect-area" : undefined;
      if (!kind) continue;
      const local = light.transform.worldMatrix as ArrayLike<number>;
      const position = transformPoint(matrix, local[12]!, local[13]!, local[14]!);
      const localForward = transformDirection(local, 0, 0, -1);
      const direction = transformDirection(matrix, localForward[0], localForward[1], localForward[2]);
      const authoredRange = light.userData.gltfLightRange;
      const range = light instanceof PointLight || light instanceof SpotLight || light instanceof RectAreaLight
        ? (typeof authoredRange === "number" && authoredRange > 0 ? authoredRange * scale : 0)
        : 0;
      // A rect area light spans its node's local x (width) and y (height), scaled with the model.
      const rect = light instanceof RectAreaLight ? {
        right: transformDirection(matrix, ...transformDirection(local, 1, 0, 0)),
        up: transformDirection(matrix, ...transformDirection(local, 0, 1, 0)),
        width: light.width * scale * Math.hypot(local[0]!, local[1]!, local[2]!),
        height: light.height * scale * Math.hypot(local[4]!, local[5]!, local[6]!),
        ...(light.twoSided ? { twoSided: true } : {})
      } : {};
      collected.push({
        kind,
        color: colorOf(light),
        intensity: light.intensity,
        position,
        direction,
        range,
        ...rect,
        spotAngle: light instanceof SpotLight ? light.angle : 0,
        penumbra: light instanceof SpotLight ? light.penumbra : 0,
        castsShadow: shadows?.some((selector) => selector.light === light.userData.gltfLightIndex &&
          (selector.node === undefined || selector.node === light.userData.gltfNodeIndex) &&
          (selector.instance === undefined || selector.instance === instance)) ?? false,
        layerMask: light.layerMask,
        source: light
      });
    }
  };
  if (instanceTransforms) {
    for (let i = 0; i < instanceTransforms.length; i += 16) place(instanceTransforms.subarray(i, i + 16), i / 16);
  } else place(modelMatrix, 0);
  return collected;
}

/** Replace suppresses external lights once per frame, independently of model ordering. */
export function composeEmbeddedLights(
  authored: readonly CollectedLight[], embedded: readonly CollectedLight[], compatibility: Iterable<CollectedLight>,
  replace: boolean
): readonly CollectedLight[] {
  return replace ? embedded : [...authored, ...embedded, ...compatibility];
}
