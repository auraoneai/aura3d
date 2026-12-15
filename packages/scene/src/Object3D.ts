import { SceneNode, type DisposeNodeOptions, type SceneNodeOptions } from "./SceneNode.js";
import { MAX_RENDERABLE_SKINNING_JOINTS, Renderable, type RenderableDescriptor } from "./Renderable.js";
import { identityMat4, invertMat4, multiplyMat4, type Mat4, type Quat, type Vec3 } from "./MathTypes.js";
import { refreshWorldMatrix } from "./SceneGraphOps.js";
import { SkinStreams, type MeshSkeleton, type SkinGeometry } from "./SkinGeometry.js";
import type { Bounds3 } from "./Bounds.js";

export type { MeshSkeleton, SkinGeometry } from "./SkinGeometry.js";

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

  /** Query using a renderer adapter such as raycast.mesh(item). Refresh the entire parent chain first. */
  raycast<Ray, Hit>(ray: Ray, adapter: (mesh: Mesh, ray: Ray) => readonly Hit[]): readonly Hit[] {
    if (!this.renderable) return [];
    for (let node: SceneNode | null | undefined = this; node; node = node.parent) if (!node.visible) return [];
    refreshWorldMatrix(this);
    return adapter(this, ray);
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
  private rig?: MeshSkeleton;
  private paletteKey?: { readonly transientSkinPalette: true; retired: boolean };
  private paletteScratch?: Float32Array;
  private streams?: SkinStreams;
  private mode?: "attached" | "detached";
  private rest?: Mat4;
  private inverse?: Mat4;

  get skeleton(): MeshSkeleton | undefined { return this.rig; }
  get bindMatrix(): Readonly<Mat4> { return this.rest ?? identityMat4(); }
  get bindMatrixInverse(): Readonly<Mat4> { return this.inverse ?? identityMat4(); }
  get bindMode(): "attached" | "detached" { return this.mode ?? "attached"; }
  set bindMode(mode: "attached" | "detached") {
    if (mode !== "attached" && mode !== "detached") throw new RangeError("Invalid skin bind mode.");
    this.mode = mode;
    if (this.rig) this.updateSkinning();
  }

  /**
   * With no matrix, capture the current mesh world transform and skeleton pose.
   * Pass an explicit matrix to preserve imported or shared inverse binds. Geometry
   * is optional for palette-only rendering. Supply it for CPU vertices and bounds.
   * Binding normalizes the supplied geometry’s weights in place, including shared buffers.
   */
  bind(skeleton: MeshSkeleton, matrix?: ArrayLike<number>, geometry?: SkinGeometry): this {
    this.assertAlive();
    if (!this.renderable) throw new Error("SkinnedMesh.bind requires a renderable.");
    if (!skeleton.bones.length || skeleton.bones.length > MAX_RENDERABLE_SKINNING_JOINTS) throw new RangeError("Invalid joint count.");
    const world = refreshWorldMatrix(this);
    const bind = Array.from(matrix ?? world);
    if (bind.length !== 16 || !bind.every(Number.isFinite)) throw new RangeError("Expected a finite bind matrix.");
    invertMat4(bind as Mat4);
    if (this.bindMode === "attached") invertMat4(world);
    const streams = geometry ? new SkinStreams(geometry) : this.streams;
    streams?.normalize(skeleton.bones.length);
    if (!matrix) skeleton.calculateInverses();
    this.rest = bind as Mat4;
    if (this.paletteKey) this.paletteKey.retired = true;
    this.paletteKey = { transientSkinPalette: true, retired: false };
    this.rig = skeleton;
    this.streams = streams;
    return this.updateSkinning();
  }

  /** Normalize four or eight weights together. An all-zero vertex follows its first joint. */
  normalizeSkinWeights(geometry?: SkinGeometry): this {
    const streams = geometry ? new SkinStreams(geometry) : this.streams;
    if (!streams) throw new Error("normalizeSkinWeights requires skin geometry.");
    streams.normalize(this.rig?.bones.length);
    this.streams = streams;
    if (this.rig) this.updateSkinning();
    return this;
  }

  /** Reset the shared skeleton from its inverse binds and refresh this mesh. */
  restoreBindPose(): this {
    if (!this.rig) throw new Error("restoreBindPose requires a bound skeleton.");
    this.rig.pose();
    return this.updateSkinning();
  }

  /** Return a mesh-local vertex. Provide the morphed position to apply skinning after morphs. */
  deformVertex(index: number, position?: Readonly<Vec3>): Vec3 {
    if (!this.streams || !this.rig) throw new Error("deformVertex requires a bound skeleton and skin geometry.");
    this.refreshPalette(refreshWorldMatrix(this));
    return this.streams.deform(index, this.skinning!, position);
  }

  /** Refresh the palette and precise CPU bounds outside the scene update loop. */
  updateSkinning(): this {
    this.refreshPalette(refreshWorldMatrix(this));
    if (this.streams && this.skinning) this.setLocalBounds(this.streams.bounds(this.skinning));
    return this;
  }

  override updateWorldTransform(force = false): void {
    super.updateWorldTransform(force);
    this.refreshPalette(this.matrixWorld);
  }

  override updateWorldBounds(): Bounds3 {
    if (this.streams && this.skinning) this.localBounds = this.streams.bounds(this.skinning);
    return super.updateWorldBounds();
  }

  private refreshPalette(world: Mat4): void {
    if (!this.rig || !this.rest || !this.renderable) return;
    const inverse = invertMat4(this.bindMode === "attached" ? world : this.rest);
    const source = this.rig.matrixPaletteBuffer();
    const jointCount = this.rig.bones.length;
    if (source.length !== jointCount * 16) throw new RangeError("Skeleton palette length mismatch.");
    const previous = this.renderable.skinning;
    // Stage the result so invalid input cannot corrupt the previous frame.
    const matrices = this.paletteScratch?.length === source.length ? this.paletteScratch : new Float32Array(source.length);
    for (let offset = 0; offset < source.length; offset += 16) {
      const delta = source.subarray(offset, offset + 16) as unknown as Mat4;
      matrices.set(multiplyMat4(inverse, multiplyMat4(delta, this.rest)), offset);
    }
    if (!matrices.every(Number.isFinite)) throw new RangeError("Non-finite skin palette.");
    this.inverse = inverse;
    const extra = this.streams?.extra ?? this.renderable.skinning?.extraInfluences;
    if (previous && "paletteKey" in previous && previous.paletteKey === this.paletteKey &&
        Boolean(previous.extraInfluences) === Boolean(extra)) {
      this.paletteScratch = matrices;
      previous.matrices.set(matrices);
    } else {
      this.paletteScratch = undefined;
      const binding = { jointCount, matrices, paletteKey: this.paletteKey, ...(extra ? { extraInfluences: true } : {}) };
      this.renderable.skinning = binding;
    }
  }

  override setRenderable(renderable: Renderable | RenderableDescriptor): this {
    const previous = this.renderable?.geometry;
    super.setRenderable(renderable);
    if (previous !== this.renderable?.geometry) {
      if (this.streams) this.setLocalBounds(null);
      this.clearBinding();
    } else if (this.rig) this.updateSkinning();
    return this;
  }

  private clearBinding(): void {
    if (this.paletteKey) this.paletteKey.retired = true;
    this.paletteScratch = this.paletteKey = undefined;
    this.rig = this.streams = this.rest = this.inverse = this.mode = undefined;
  }

  override dispose(options: DisposeNodeOptions = {}): void {
    try { super.dispose(options); }
    finally { if (this.disposed) this.clearBinding(); }
  }

  get skinning(): Renderable["skinning"] | undefined {
    return this.renderable?.skinning;
  }

  setSkinning(skinning: NonNullable<Renderable["skinning"]>): this {
    if (!this.renderable) throw new Error("SkinnedMesh requires a renderable before skinning can be assigned.");
    this.clearBinding();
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
