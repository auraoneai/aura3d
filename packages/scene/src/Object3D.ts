import { SceneNode, type SceneNodeOptions } from "./SceneNode.js";
import { Renderable, type RenderableDescriptor } from "./Renderable.js";
import type { Mat4, Quat, Vec3 } from "./MathTypes.js";

/**
 * Constructor options shared by `Object3D`, `Group`, `Mesh`, `SkinnedMesh` and `InstancedMesh`, on top of
 * the node's `id` and `name`. `visible` defaults to true, `layerMask` to 1 (layer 0 only) and
 * `renderOrder` to 0; a `renderOrder` that is not finite throws. `userData` is copied one level deep.
 *
 * @example
 * ```ts
 * import { Object3D } from "@aura3d/engine/renderer";
 * import type { Object3DOptions } from "@aura3d/engine/renderer";
 *
 * const options: Object3DOptions = { name: "ghost", visible: false, layerMask: 0b10, renderOrder: 5, userData: { team: "red" } };
 * const ghost = new Object3D(options);
 * console.log(ghost.visible, ghost.layerMask, ghost.userData.team); // false 2 "red"
 * ```
 */
export interface Object3DOptions extends SceneNodeOptions {
  readonly visible?: boolean;
  readonly layerMask?: number;
  readonly renderOrder?: number;
  readonly userData?: Record<string, unknown>;
}

/**
 * A scene node with three.js-style accessors: `position`, `quaternion`, `scale`, `matrix` and
 * `matrixWorld` are the live arrays of `transform`, not copies. Writing an element of `position` in
 * place does not mark the transform as changed, so move the node with `transform.setPosition(...)`
 * (or `setLocalMatrix`) and read `matrixWorld` after `updateWorldTransform()`.
 *
 * @example
 * ```ts
 * import { Object3D } from "@aura3d/engine/renderer";
 *
 * const crate = new Object3D({ name: "crate" });
 * crate.transform.setPosition(1, 2, 3);
 * crate.updateWorldTransform();
 * console.log(crate.position);                    // [1, 2, 3]
 * console.log(crate.matrixWorld.slice(12, 15));   // [1, 2, 3], the translation column
 * ```
 */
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

/**
 * An `Object3D` that draws nothing itself and exists to move, hide or clone several nodes as one. It
 * adds only the `isGroup` tag; children are added with `addChild` and follow the group's transform.
 *
 * @example
 * ```ts
 * import { Group, Mesh } from "@aura3d/engine/renderer";
 *
 * const table = new Group({ name: "table" });
 * table.addChild(new Mesh({ name: "top" }));
 * table.addChild(new Mesh({ name: "legs" }));
 * table.transform.setPosition(0, 0, -3); // both meshes move with the group
 * table.visible = false;                 // and both are hidden with it
 * ```
 */
export class Group extends Object3D {
  readonly isGroup = true;
}

/**
 * Constructor options of `Mesh`, `SkinnedMesh` and `InstancedMesh`: the `Object3DOptions` plus the
 * `renderable` to draw, given either as a `Renderable` or as the plain descriptor one is built from.
 *
 * @example
 * ```ts
 * import { Mesh } from "@aura3d/engine/renderer";
 * import type { MeshOptions } from "@aura3d/engine/renderer";
 *
 * const options: MeshOptions = { name: "crate", renderable: { geometry: "box", material: "wood" } };
 * const crate = new Mesh(options);
 * console.log(crate.renderable?.geometry); // "box"
 * ```
 */
export interface MeshOptions extends Object3DOptions {
  readonly renderable?: Renderable | RenderableDescriptor;
}

/**
 * A node that is drawn. Its `renderable` names a geometry and a material by key; the keys are looked
 * up in the `geometryLibrary` and `materialLibrary` of the render source when the scene is rendered.
 * `setRenderable` replaces the drawable and returns the mesh. A mesh without a renderable draws nothing.
 *
 * @example
 * ```ts
 * import { Mesh, Scene } from "@aura3d/engine/renderer";
 *
 * const scene = new Scene();
 * const crate = new Mesh({ name: "crate", renderable: { geometry: "box", material: "wood" } });
 * scene.root.addChild(crate);
 * crate.setRenderable({ geometry: "box", material: "metal" });
 * console.log(scene.collectRenderables()[0]!.renderable.material); // "metal"
 * ```
 */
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

/**
 * A mesh deformed by a skeleton. `skinning` reads the joint palette of its renderable, and
 * `setSkinning` stores a copy of `jointCount` 4x4 matrices (16 floats each, column-major). The mesh
 * needs a renderable first: `setSkinning` throws without one.
 *
 * @example
 * ```ts
 * import { SkinnedMesh } from "@aura3d/engine/renderer";
 *
 * const body = new SkinnedMesh({ name: "body", renderable: { geometry: "body", material: "skin" } });
 * const identity = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
 * body.setSkinning({ jointCount: 2, matrices: new Float32Array([...identity, ...identity]) });
 * console.log(body.skinning?.jointCount); // 2
 * ```
 */
export class SkinnedMesh extends Mesh {
  readonly isSkinnedMesh = true;

  get skinning(): Renderable["skinning"] | undefined {
    return this.renderable?.skinning;
  }

  setSkinning(skinning: NonNullable<Renderable["skinning"]>): this {
    if (!this.renderable) throw new Error("SkinnedMesh requires a renderable before skinning can be assigned.");
    this.renderable.skinning = {
      jointCount: skinning.jointCount,
      matrices: new Float32Array(skinning.matrices),
      ...(skinning.extraInfluences ? { extraInfluences: true } : {})
    };
    return this;
  }
}

/**
 * A mesh drawn many times in one call. `setInstanceTransforms` takes 16 floats per instance (a
 * column-major 4x4 matrix) and `setInstanceColors` 4 floats per instance (RGBA); both copy the data,
 * validate it (finite, a whole number of entries, colors matching the transform count) and throw when
 * the mesh has no renderable. `instanceTransforms` and `instanceColors` read the stored arrays.
 *
 * @example
 * ```ts
 * import { InstancedMesh } from "@aura3d/engine/renderer";
 *
 * const trees = new InstancedMesh({ name: "trees", renderable: { geometry: "tree", material: "bark" } });
 * const at = (x: number) => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, 0, 0, 1];
 * trees.setInstanceTransforms([...at(0), ...at(4)]);
 * trees.setInstanceColors([1, 1, 1, 1, 0.6, 0.8, 0.6, 1]);
 * console.log(trees.instanceTransforms!.length / 16); // 2
 * ```
 */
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
