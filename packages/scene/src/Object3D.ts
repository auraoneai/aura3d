import { SceneNode, type SceneNodeOptions } from "./SceneNode.js";
import { Renderable, type RenderableDescriptor } from "./Renderable.js";
import type { Mat4, Quat, Vec3 } from "./MathTypes.js";

export interface Object3DOptions extends SceneNodeOptions {
  readonly visible?: boolean;
  readonly layerMask?: number;
  readonly renderOrder?: number;
  readonly userData?: Record<string, unknown>;
}

export class Object3D extends SceneNode {
  readonly isObject3D = true;

  constructor(options: Object3DOptions = {}) {
    super(options);
    applyObject3DOptions(this, options);
  }

  get position(): Vec3 {
    return this.transform.position;
  }

  get quaternion(): Quat {
    return this.transform.rotation;
  }

  get scale(): Vec3 {
    return this.transform.scale;
  }

  get matrix(): Mat4 {
    return this.transform.localMatrix;
  }

  get matrixWorld(): Mat4 {
    return this.transform.worldMatrix;
  }

  get matrixAutoUpdate(): boolean {
    return this.transform.matrixAutoUpdate;
  }

  set matrixAutoUpdate(enabled: boolean) {
    this.transform.setMatrixAutoUpdate(enabled);
  }

  setLocalMatrix(matrix: Mat4, options: { readonly decompose?: boolean; readonly matrixAutoUpdate?: boolean } = {}): this {
    this.transform.setLocalMatrix(matrix, options);
    return this;
  }
}

export class Group extends Object3D {
  readonly isGroup = true;
}

export interface MeshOptions extends Object3DOptions {
  readonly renderable?: Renderable | RenderableDescriptor;
}

export class Mesh extends Object3D {
  readonly isMesh = true;

  constructor(options: MeshOptions = {}) {
    super(options);
    if (options.renderable) this.renderable = toRenderable(options.renderable);
  }

  setRenderable(renderable: Renderable | RenderableDescriptor): this {
    this.renderable = toRenderable(renderable);
    return this;
  }

  /**
   * The weight of each morph target, by index: 0 leaves the target out, 1 applies it fully. This
   * is the mesh's own array (`renderable.morphWeights`), so writing an entry changes what is
   * drawn, and an animation mixer whose root contains this mesh drives it from `weights` tracks
   * and from tracks named `<mesh>.morphTargetInfluences[<target>]`. `undefined` for a mesh
   * without a renderable.
   *
   * @example
   * import { Mesh } from "@aura3d/engine/scene";
   *
   * const face = new Mesh({ name: "face", renderable: { geometry: "face-geometry", material: "skin" } });
   * face.updateMorphTargets(["smile", "blink"]);
   * face.morphTargetInfluences![0] = 0.8; // 80 % smile
   */
  get morphTargetInfluences(): number[] | undefined {
    return this.renderable?.morphWeights;
  }

  /**
   * Morph target name to index in `morphTargetInfluences`, from the names given to
   * `updateMorphTargets`. Empty when the targets have no names.
   *
   * @example
   * import { Mesh } from "@aura3d/engine/scene";
   *
   * const face = new Mesh({ name: "face", renderable: { geometry: "face-geometry", material: "skin" } });
   * face.updateMorphTargets(["smile", "blink"]);
   * face.morphTargetDictionary; // { smile: 0, blink: 1 }
   */
  get morphTargetDictionary(): Record<string, number> {
    const dictionary: Record<string, number> = {};
    morphTargetNamesOf(this).forEach((name, index) => {
      if (name !== "" && dictionary[name] === undefined) dictionary[name] = index;
    });
    return dictionary;
  }

  /**
   * Declares this mesh's morph targets: pass their names in geometry order (or a count for
   * unnamed targets). `morphTargetInfluences` is resized to match; weights already set are kept
   * by index and new ones start at 0. The names are stored in `userData.morphTargetNames`, so
   * they are cloned and serialized with the node.
   *
   * @example
   * import { Mesh } from "@aura3d/engine/scene";
   *
   * const face = new Mesh({ name: "face", renderable: { geometry: "face-geometry", material: "skin" } });
   * face.updateMorphTargets(["smile", "blink"]);
   * face.morphTargetInfluences; // [0, 0]
   */
  updateMorphTargets(targets: readonly string[] | number): this {
    if (!this.renderable) throw new Error("Mesh requires a renderable before morph targets can be declared.");
    const count = typeof targets === "number" ? targets : targets.length;
    if (!Number.isInteger(count) || count < 0) throw new Error("Mesh.updateMorphTargets: the target count must be a non-negative integer.");
    const weights = this.renderable.morphWeights;
    while (weights.length < count) weights.push(0);
    weights.length = count;
    if (typeof targets === "number") delete this.userData.morphTargetNames;
    else this.userData.morphTargetNames = [...targets];
    return this;
  }

  /**
   * Sets one morph target's weight by name or index. Throws for a target the mesh does not have.
   *
   * @example
   * import { Mesh } from "@aura3d/engine/scene";
   *
   * const face = new Mesh({ name: "face", renderable: { geometry: "face-geometry", material: "skin" } });
   * face.updateMorphTargets(["smile", "blink"]).setMorphTargetInfluence("blink", 1);
   */
  setMorphTargetInfluence(target: string | number, weight: number): this {
    if (!Number.isFinite(weight)) throw new Error("Mesh.setMorphTargetInfluence: the weight must be a finite number.");
    this.renderable!.morphWeights[this.morphTargetIndex(target)] = weight;
    return this;
  }

  /**
   * One morph target's weight by name or index. Throws for a target the mesh does not have.
   *
   * @example
   * import { Mesh } from "@aura3d/engine/scene";
   *
   * const face = new Mesh({ name: "face", renderable: { geometry: "face-geometry", material: "skin" } });
   * face.updateMorphTargets(["smile", "blink"]).getMorphTargetInfluence("smile"); // 0
   */
  getMorphTargetInfluence(target: string | number): number {
    return this.renderable!.morphWeights[this.morphTargetIndex(target)]!;
  }

  private morphTargetIndex(target: string | number): number {
    const weights = this.renderable?.morphWeights;
    const index = typeof target === "number" ? target : morphTargetNamesOf(this).indexOf(target);
    if (!weights || !Number.isInteger(index) || index < 0 || index >= weights.length) {
      throw new Error(`Mesh ${this.name} has no morph target ${JSON.stringify(target)}.`);
    }
    return index;
  }
}

function morphTargetNamesOf(mesh: Mesh): readonly string[] {
  const names = mesh.userData.morphTargetNames;
  return Array.isArray(names) ? names.map(name => typeof name === "string" ? name : "") : [];
}

export class SkinnedMesh extends Mesh {
  readonly isSkinnedMesh = true;

  get skinning(): Renderable["skinning"] | undefined {
    return this.renderable?.skinning;
  }

  setSkinning(skinning: NonNullable<Renderable["skinning"]>): this {
    if (!this.renderable) throw new Error("SkinnedMesh requires a renderable before skinning can be assigned.");
    this.renderable.skinning = {
      jointCount: skinning.jointCount,
      matrices: new Float32Array(skinning.matrices)
    };
    return this;
  }
}

export class InstancedMesh extends Mesh {
  readonly isInstancedMesh = true;

  get instanceTransforms(): Float32Array | undefined {
    return this.renderable?.instanceTransforms;
  }

  get instanceColors(): Float32Array | undefined {
    return this.renderable?.instanceColors;
  }

  setInstanceTransforms(transforms: Float32Array | readonly number[]): this {
    if (!this.renderable) throw new Error("InstancedMesh requires a renderable before instance transforms can be assigned.");
    this.renderable.instanceTransforms = new Renderable({
      geometry: this.renderable.geometry,
      material: this.renderable.material,
      layerMask: this.renderable.layerMask,
      castShadow: this.renderable.castShadow,
      receiveShadow: this.renderable.receiveShadow,
      skinning: this.renderable.skinning,
      morphWeights: this.renderable.morphWeights,
      instanceTransforms: transforms,
      instanceColors: this.renderable.instanceColors
    }).instanceTransforms;
    return this;
  }

  setInstanceColors(colors: Float32Array | readonly number[]): this {
    if (!this.renderable) throw new Error("InstancedMesh requires a renderable before instance colors can be assigned.");
    this.renderable.instanceColors = new Renderable({
      geometry: this.renderable.geometry,
      material: this.renderable.material,
      layerMask: this.renderable.layerMask,
      castShadow: this.renderable.castShadow,
      receiveShadow: this.renderable.receiveShadow,
      skinning: this.renderable.skinning,
      morphWeights: this.renderable.morphWeights,
      instanceTransforms: this.renderable.instanceTransforms,
      instanceColors: colors
    }).instanceColors;
    return this;
  }
}

function applyObject3DOptions(node: SceneNode, options: Object3DOptions): void {
  if (options.visible !== undefined) node.visible = options.visible;
  if (options.layerMask !== undefined) node.layerMask = options.layerMask;
  if (options.renderOrder !== undefined) {
    if (!Number.isFinite(options.renderOrder)) throw new Error("Object3D renderOrder must be finite.");
    node.renderOrder = options.renderOrder;
  }
  if (options.userData) node.userData = { ...options.userData };
}

function toRenderable(renderable: Renderable | RenderableDescriptor): Renderable {
  return renderable instanceof Renderable ? renderable : new Renderable(renderable);
}
