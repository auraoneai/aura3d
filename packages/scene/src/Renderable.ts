import { ValidationError } from "@aura3d/core";

/**
 * Scene-contract ceiling for a renderable joint palette. WebGL2 routes palettes
 * above the 96-joint uniform-array threshold through the renderer's RGBA32F
 * data-texture path, whose validated capacity is 1,024 joints.
 */
export const MAX_RENDERABLE_SKINNING_JOINTS = 1024;

export type InstanceStreams = Readonly<Record<string, {
  readonly values: Float32Array | Int8Array | Uint8Array | Int16Array | Uint16Array | Uint32Array;
  readonly itemSize: 1 | 2 | 3 | 4;
  readonly normalized?: boolean;
}>>;

/**
 * Plain-data description of what a node draws, accepted by `new Renderable(...)` and by the `renderable`
 * option of a mesh. `geometry` and `material` are keys into the render source's libraries. `layerMask`
 * defaults to 1 and both shadow flags to true. `skinning.matrices` holds `jointCount` 4x4 matrices,
 * `instanceTransforms` 16 floats per instance and `instanceColors` 4 floats per instance.
 *
 * @example
 * ```ts
 * import { Mesh } from "@aura3d/engine/renderer";
 * import type { RenderableDescriptor } from "@aura3d/engine/renderer";
 *
 * const descriptor: RenderableDescriptor = { geometry: "rock", material: "granite", castShadow: false, morphWeights: [0.25] };
 * const rock = new Mesh({ name: "rock", renderable: descriptor });
 * console.log(rock.renderable?.castShadow); // false
 * ```
 */
export interface RenderableDescriptor {
  geometry: string;
  material: string;
  layerMask?: number;
  castShadow?: boolean;
  receiveShadow?: boolean;
  skinning?: {
    readonly jointCount: number;
    readonly matrices: Float32Array;
    readonly extraInfluences?: boolean;
  };
  morphWeights?: readonly number[];
  instanceTransforms?: Float32Array | readonly number[];
  instanceStreams?: InstanceStreams;
  instanceColors?: Float32Array | readonly number[];
}

/**
 * What a node draws: the keys of a geometry and a material (fixed after construction) plus per-draw
 * state: layer mask, shadow flags, a skinning palette, morph weights and per-instance transforms and
 * colors. The constructor copies every array and throws a `ValidationError` for an empty key, a joint
 * count outside 1 to 1024, a palette or instance array of the wrong length, or a value that is not finite.
 *
 * @example
 * ```ts
 * import { Renderable, SceneNode } from "@aura3d/engine/renderer";
 *
 * const node = new SceneNode({ name: "banner" });
 * node.renderable = new Renderable({ geometry: "quad", material: "cloth", receiveShadow: false });
 * console.log(node.renderable.layerMask, node.renderable.castShadow); // 1 true
 * ```
 */
export class Renderable {
  readonly geometry: string;
  readonly material: string;
  layerMask: number;
  castShadow: boolean;
  receiveShadow: boolean;
  skinning?: RenderableDescriptor["skinning"];
  morphWeights: number[];
  instanceTransforms?: Float32Array;
  instanceStreams?: InstanceStreams;
  instanceColors?: Float32Array;

  constructor(descriptor: RenderableDescriptor) {
    if (!descriptor.geometry) throw new ValidationError("RENDERABLE_GEOMETRY", "Renderable geometry handle is required.");
    if (!descriptor.material) throw new ValidationError("RENDERABLE_MATERIAL", "Renderable material handle is required.");
    this.geometry = descriptor.geometry;
    this.material = descriptor.material;
    this.layerMask = descriptor.layerMask ?? 1;
    this.castShadow = descriptor.castShadow ?? true;
    this.receiveShadow = descriptor.receiveShadow ?? true;
    if (descriptor.skinning !== undefined) {
      if (!Number.isInteger(descriptor.skinning.jointCount) || descriptor.skinning.jointCount <= 0 || descriptor.skinning.jointCount > MAX_RENDERABLE_SKINNING_JOINTS) {
        throw new ValidationError("RENDERABLE_SKINNING", `Renderable skinning jointCount must be an integer in [1, ${MAX_RENDERABLE_SKINNING_JOINTS}].`);
      }
      if (descriptor.skinning.matrices.length !== descriptor.skinning.jointCount * 16 || !Array.from(descriptor.skinning.matrices).every(Number.isFinite)) {
        throw new ValidationError("RENDERABLE_SKINNING", "Renderable skinning matrices must contain one finite mat4 per joint.");
      }
      this.skinning = {
        jointCount: descriptor.skinning.jointCount,
        matrices: new Float32Array(descriptor.skinning.matrices),
        ...(descriptor.skinning.extraInfluences ? { extraInfluences: true } : {})
      };
    }
    this.morphWeights = [...(descriptor.morphWeights ?? [])];
    if (descriptor.instanceTransforms !== undefined) {
      const values = Array.from(descriptor.instanceTransforms);
      if (values.length === 0 || values.length % 16 !== 0 || !values.every(Number.isFinite)) {
        throw new ValidationError("RENDERABLE_INSTANCES", "Renderable instanceTransforms must contain one or more finite mat4 values.");
      }
      this.instanceTransforms = new Float32Array(values);
    }
    if (descriptor.instanceStreams) {
      this.instanceStreams = Object.fromEntries(Object.entries(descriptor.instanceStreams).map(([name, stream]) => {
        if (!/^_[a-zA-Z0-9_]+$/.test(name) || name === "_COLOR_0" || ![1, 2, 3, 4].includes(stream.itemSize)
          || !this.instanceTransforms || stream.values.length !== this.instanceTransforms.length / 16 * stream.itemSize
          || !stream.values.every(Number.isFinite)) throw new ValidationError("RENDERABLE_INSTANCE_STREAM", "Invalid instance stream " + name);
        return [name, { ...stream, values: stream.values.slice() }];
      }));
    }
    if (descriptor.instanceColors !== undefined) {
      const values = Array.from(descriptor.instanceColors);
      if (values.length === 0 || values.length % 4 !== 0 || !values.every(Number.isFinite)) {
        throw new ValidationError("RENDERABLE_INSTANCE_COLORS", "Renderable instanceColors must contain one or more finite vec4 values.");
      }
      if (this.instanceTransforms && values.length / 4 !== this.instanceTransforms.length / 16) {
        throw new ValidationError("RENDERABLE_INSTANCE_COLORS", "Renderable instanceColors count must match instanceTransforms count.");
      }
      this.instanceColors = new Float32Array(values);
    }
  }
}
