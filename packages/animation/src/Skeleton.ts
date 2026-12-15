import { Bone, type BoneDescriptor } from "./Bone.js";
import type { Mat4, Quat, Vec3 } from "./Keyframe.js";

function composeMat4Into(
  translation: Vec3,
  rotation: Quat,
  scale: Vec3,
  out: Float32Array,
  offset: number
): void {
  let rx = rotation[0];
  let ry = rotation[1];
  let rz = rotation[2];
  let rw = rotation[3];
  const length = Math.hypot(rx, ry, rz, rw);
  if (length <= 1e-9) {
    rx = 0;
    ry = 0;
    rz = 0;
    rw = 1;
  } else {
    const inv = 1 / length;
    rx *= inv;
    ry *= inv;
    rz *= inv;
    rw *= inv;
  }
  const x2 = rx + rx;
  const y2 = ry + ry;
  const z2 = rz + rz;
  const xx = rx * x2;
  const xy = rx * y2;
  const xz = rx * z2;
  const yy = ry * y2;
  const yz = ry * z2;
  const zz = rz * z2;
  const wx = rw * x2;
  const wy = rw * y2;
  const wz = rw * z2;
  const sx = scale[0];
  const sy = scale[1];
  const sz = scale[2];
  out[offset] = (1 - (yy + zz)) * sx;
  out[offset + 1] = (xy + wz) * sx;
  out[offset + 2] = (xz - wy) * sx;
  out[offset + 3] = 0;
  out[offset + 4] = (xy - wz) * sy;
  out[offset + 5] = (1 - (xx + zz)) * sy;
  out[offset + 6] = (yz + wx) * sy;
  out[offset + 7] = 0;
  out[offset + 8] = (xz + wy) * sz;
  out[offset + 9] = (yz - wx) * sz;
  out[offset + 10] = (1 - (xx + yy)) * sz;
  out[offset + 11] = 0;
  out[offset + 12] = translation[0];
  out[offset + 13] = translation[1];
  out[offset + 14] = translation[2];
  out[offset + 15] = 1;
}

function multiplyMat4Into(
  a: ArrayLike<number>,
  aOffset: number,
  b: ArrayLike<number>,
  bOffset: number,
  out: Float32Array,
  outOffset: number
): void {
  const a0 = a[aOffset]!;
  const a1 = a[aOffset + 1]!;
  const a2 = a[aOffset + 2]!;
  const a3 = a[aOffset + 3]!;
  const a4 = a[aOffset + 4]!;
  const a5 = a[aOffset + 5]!;
  const a6 = a[aOffset + 6]!;
  const a7 = a[aOffset + 7]!;
  const a8 = a[aOffset + 8]!;
  const a9 = a[aOffset + 9]!;
  const a10 = a[aOffset + 10]!;
  const a11 = a[aOffset + 11]!;
  const a12 = a[aOffset + 12]!;
  const a13 = a[aOffset + 13]!;
  const a14 = a[aOffset + 14]!;
  const a15 = a[aOffset + 15]!;
  for (let col = 0; col < 4; col += 1) {
    const bc = bOffset + col * 4;
    const b0 = b[bc]!;
    const b1 = b[bc + 1]!;
    const b2 = b[bc + 2]!;
    const b3 = b[bc + 3]!;
    const oc = outOffset + col * 4;
    out[oc] = a0 * b0 + a4 * b1 + a8 * b2 + a12 * b3;
    out[oc + 1] = a1 * b0 + a5 * b1 + a9 * b2 + a13 * b3;
    out[oc + 2] = a2 * b0 + a6 * b1 + a10 * b2 + a14 * b3;
    out[oc + 3] = a3 * b0 + a7 * b1 + a11 * b2 + a15 * b3;
  }
}

export class Skeleton {
  readonly bones: readonly Bone[];
  private readonly localScratch = new Float32Array(16);
  private readonly worldBuffer: Float32Array;
  private readonly worldViews: readonly Mat4[];
  private readonly paletteBuffer: Float32Array;
  private readonly paletteViews: readonly Mat4[];
  private readonly positionBuffer: Float32Array;
  private readonly positionViews: readonly Vec3[];

  constructor(bones: readonly (Bone | BoneDescriptor)[]) {
    if (bones.length === 0) {
      throw new Error("Skeleton requires at least one bone.");
    }
    this.bones = bones.map((bone) => bone instanceof Bone ? bone : new Bone(bone));
    for (let index = 0; index < this.bones.length; index += 1) {
      const parent = this.bones[index]!.parentIndex;
      if (parent >= index || parent < -1) {
        throw new Error(`Bone ${this.bones[index]!.name} has invalid parent index ${parent}.`);
      }
    }
    const count = this.bones.length;
    this.worldBuffer = new Float32Array(count * 16);
    this.paletteBuffer = new Float32Array(count * 16);
    this.positionBuffer = new Float32Array(count * 3);
    const wViews: Mat4[] = new Array(count);
    const pViews: Mat4[] = new Array(count);
    const posViews: Vec3[] = new Array(count);
    for (let index = 0; index < count; index += 1) {
      wViews[index] = this.worldBuffer.subarray(index * 16, (index + 1) * 16) as unknown as Mat4;
      pViews[index] = this.paletteBuffer.subarray(index * 16, (index + 1) * 16) as unknown as Mat4;
      posViews[index] = this.positionBuffer.subarray(index * 3, (index + 1) * 3) as unknown as Vec3;
    }
    this.worldViews = wViews;
    this.paletteViews = pViews;
    this.positionViews = posViews;
  }

  private computeWorldBuffer(): Float32Array {
    const out = this.worldBuffer;
    const local = this.localScratch;
    for (let index = 0; index < this.bones.length; index += 1) {
      const bone = this.bones[index]!;
      const dstOffset = index * 16;
      if (bone.parentIndex >= 0) {
        composeMat4Into(bone.translation, bone.rotation, bone.scale, local, 0);
        multiplyMat4Into(out, bone.parentIndex * 16, local, 0, out, dstOffset);
      } else {
        composeMat4Into(bone.translation, bone.rotation, bone.scale, out, dstOffset);
      }
    }
    return out;
  }

  /** Contiguous `boneCount * 16` column-major world matrices reused across frames. */
  worldMatricesBuffer(): Float32Array {
    return this.computeWorldBuffer();
  }

  worldMatrices(): readonly Mat4[] {
    this.computeWorldBuffer();
    return this.worldViews;
  }

  /** Contiguous `boneCount * 16` column-major skinning palette reused across frames. */
  matrixPaletteBuffer(): Float32Array {
    const worlds = this.computeWorldBuffer();
    const out = this.paletteBuffer;
    for (let index = 0; index < this.bones.length; index += 1) {
      const bone = this.bones[index]!;
      const offset = index * 16;
      multiplyMat4Into(worlds, offset, bone.inverseBindMatrix, 0, out, offset);
    }
    return out;
  }

  matrixPalette(): readonly Mat4[] {
    this.matrixPaletteBuffer();
    return this.paletteViews;
  }

  /** World-space positions (translation component of each bone's world matrix). */
  boneWorldPositions(): readonly Vec3[] {
    const worlds = this.computeWorldBuffer();
    const pos = this.positionBuffer;
    for (let index = 0; index < this.bones.length; index += 1) {
      const wOff = index * 16;
      const pOff = index * 3;
      pos[pOff] = worlds[wOff + 12]!;
      pos[pOff + 1] = worlds[wOff + 13]!;
      pos[pOff + 2] = worlds[wOff + 14]!;
    }
    return this.positionViews;
  }

  /**
   * The bone with this name, or `undefined`.
   *
   * @example
   * import { Skeleton } from "@aura3d/engine/animation";
   *
   * declare const skeleton: Skeleton;
   * const hand = skeleton.getBoneByName("hand.L");
   */
  getBoneByName(name: string): Bone | undefined {
    return this.bones.find(bone => bone.name === name);
  }

  /**
   * Index of the bone with this name, or -1. The index is the joint number used by skin weights.
   *
   * @example
   * import { Skeleton } from "@aura3d/engine/animation";
   *
   * declare const skeleton: Skeleton;
   * const joint = skeleton.getBoneIndex("hand.L");
   */
  getBoneIndex(name: string): number {
    return this.bones.findIndex(bone => bone.name === name);
  }

  /**
   * Recomputes every bone's inverse bind matrix from the current pose, making the current pose
   * the bind pose: a mesh skinned to this skeleton is then drawn undeformed in this pose.
   *
   * @example
   * import { Skeleton } from "@aura3d/engine/animation";
   *
   * declare const skeleton: Skeleton;
   * skeleton.calculateInverses(); // "this is the rest pose"
   */
  calculateInverses(): void {
    const worlds = this.computeWorldBuffer();
    for (let index = 0; index < this.bones.length; index += 1) {
      const inverse = invertAffine(worlds, index * 16);
      if (!inverse) throw new Error(`Skeleton.calculateInverses: bone ${this.bones[index]!.name} has a singular world matrix.`);
      this.bones[index]!.inverseBindMatrix = inverse;
    }
  }

  /**
   * Puts every bone back in its bind pose: the local translation, rotation and scale that the
   * inverse bind matrices describe. Use it to reset a skeleton after animating it.
   *
   * @example
   * import { Skeleton } from "@aura3d/engine/animation";
   *
   * declare const skeleton: Skeleton;
   * skeleton.pose();
   */
  pose(): void {
    const binds: (Float32Array | undefined)[] = this.bones.map(bone => invertAffine(bone.inverseBindMatrix as unknown as ArrayLike<number>, 0) as unknown as Float32Array | undefined);
    for (let index = 0; index < this.bones.length; index += 1) {
      const bone = this.bones[index]!;
      const bind = binds[index];
      if (!bind) throw new Error(`Skeleton.pose: bone ${bone.name} has a singular inverse bind matrix.`);
      // Local bind = inverse bind of the parent times this bone's world bind.
      const local = new Float32Array(16);
      if (bone.parentIndex >= 0) {
        multiplyMat4Into(this.bones[bone.parentIndex]!.inverseBindMatrix as unknown as Float32Array, 0, bind, 0, local, 0);
      } else {
        local.set(bind);
      }
      const { translation, rotation, scale } = decomposeAffine(local);
      bone.translation = translation;
      bone.rotation = rotation;
      bone.scale = scale;
    }
  }

  /**
   * Packs the current skinning palette into RGBA float texels: four texels (one matrix column
   * each) per bone, in a square texture whose side is a multiple of 4. Upload `data` as an
   * RGBA32F texture of `size` x `size` to skin on the GPU from a texture.
   *
   * @example
   * import { Skeleton } from "@aura3d/engine/animation";
   *
   * declare const skeleton: Skeleton;
   * const { data, size } = skeleton.computeBoneTexture(); // 49 bones -> a 16 x 16 texture
   */
  computeBoneTexture(): { readonly data: Float32Array; readonly size: number } {
    // 4 texels per bone, rounded up to a square with a side that is a multiple of 4 and at least 4.
    const size = Math.max(4, Math.ceil(Math.sqrt(this.bones.length * 4) / 4) * 4);
    const data = new Float32Array(size * size * 4);
    data.set(this.matrixPaletteBuffer());
    return { data, size };
  }

  /**
   * A new skeleton with copies of the bones in their current pose. The copy shares nothing with
   * this skeleton, so it can be animated independently.
   *
   * @example
   * import { Skeleton } from "@aura3d/engine/animation";
   *
   * declare const skeleton: Skeleton;
   * const second = skeleton.clone();
   */
  clone(): Skeleton {
    return new Skeleton(this.bones.map(bone => new Bone({
      name: bone.name,
      parentIndex: bone.parentIndex,
      translation: [bone.translation[0], bone.translation[1], bone.translation[2]],
      rotation: [bone.rotation[0], bone.rotation[1], bone.rotation[2], bone.rotation[3]],
      scale: [bone.scale[0], bone.scale[1], bone.scale[2]],
      inverseBindMatrix: [...bone.inverseBindMatrix] as unknown as Mat4,
      springChain: bone.springChain
    })));
  }

  /**
   * Ordered descendant chain from a bone (by name or index), following the first child at each
   * level. Returns bone indices root-first — the input to {@link createSpringChain} (use the
   * matching {@link boneWorldPositions} as the rest pose). Members tagged `springChain` are honored;
   * the walk stops at the first leaf or when a child is no longer part of the chain.
   */
  springChainIndices(root: string | number): readonly number[] {
    const rootIndex = typeof root === "number" ? root : this.bones.findIndex((b) => b.name === root);
    if (rootIndex < 0 || rootIndex >= this.bones.length) {
      throw new Error(`Spring chain root ${String(root)} not found in skeleton.`);
    }
    const chain: number[] = [rootIndex];
    let current = rootIndex;
    for (;;) {
      const childIndex = this.bones.findIndex((b, i) => i > current && b.parentIndex === current);
      if (childIndex < 0) break;
      chain.push(childIndex);
      current = childIndex;
    }
    return chain;
  }

  /**
   * Write solved spring-chain world positions back onto the bones as local translations (relative
   * to each bone's solved parent), so the deformed chain renders. `chainIndices` and `positions`
   * are root-first and aligned.
   */
  writeSpringChainBack(chainIndices: readonly number[], positions: readonly Vec3[]): void {
    if (chainIndices.length !== positions.length) {
      throw new Error("Spring chain indices and positions must align.");
    }
    for (let i = 1; i < chainIndices.length; i += 1) {
      const boneIndex = chainIndices[i]!;
      const parentPos = positions[i - 1]!;
      const pos = positions[i]!;
      this.bones[boneIndex]!.translation = [pos[0] - parentPos[0], pos[1] - parentPos[1], pos[2] - parentPos[2]];
    }
  }
}

/** Inverse of a column-major affine matrix (last row 0 0 0 1), or `undefined` when singular. */
function invertAffine(source: ArrayLike<number>, offset: number): Mat4 | undefined {
  const a = source[offset]!, b = source[offset + 1]!, c = source[offset + 2]!;
  const d = source[offset + 4]!, e = source[offset + 5]!, f = source[offset + 6]!;
  const g = source[offset + 8]!, h = source[offset + 9]!, i = source[offset + 10]!;
  const tx = source[offset + 12]!, ty = source[offset + 13]!, tz = source[offset + 14]!;
  const c0 = e * i - f * h, c1 = c * h - b * i, c2 = b * f - c * e;
  const determinant = a * c0 + d * c1 + g * c2;
  if (!Number.isFinite(determinant) || Math.abs(determinant) < 1e-30) return undefined;
  const k = 1 / determinant;
  const m0 = c0 * k, m1 = c1 * k, m2 = c2 * k;
  const m4 = (f * g - d * i) * k, m5 = (a * i - c * g) * k, m6 = (c * d - a * f) * k;
  const m8 = (d * h - e * g) * k, m9 = (b * g - a * h) * k, m10 = (a * e - b * d) * k;
  return [
    m0, m1, m2, 0,
    m4, m5, m6, 0,
    m8, m9, m10, 0,
    -(m0 * tx + m4 * ty + m8 * tz), -(m1 * tx + m5 * ty + m9 * tz), -(m2 * tx + m6 * ty + m10 * tz), 1
  ] as unknown as Mat4;
}

/** Splits a column-major affine matrix into translation, rotation and scale. */
function decomposeAffine(m: ArrayLike<number>): { translation: Vec3; rotation: Quat; scale: Vec3 } {
  let sx = Math.hypot(m[0]!, m[1]!, m[2]!);
  const sy = Math.hypot(m[4]!, m[5]!, m[6]!);
  const sz = Math.hypot(m[8]!, m[9]!, m[10]!);
  const determinant = m[0]! * (m[5]! * m[10]! - m[6]! * m[9]!) - m[4]! * (m[1]! * m[10]! - m[2]! * m[9]!) + m[8]! * (m[1]! * m[6]! - m[2]! * m[5]!);
  if (determinant < 0) sx = -sx; // a mirrored bone keeps its handedness in the scale
  const ix = sx === 0 ? 0 : 1 / sx, iy = sy === 0 ? 0 : 1 / sy, iz = sz === 0 ? 0 : 1 / sz;
  // Rotation entries named row then column: column 0 is m[0..2], column 1 is m[4..6], column 2 is m[8..10].
  const m11 = m[0]! * ix, m21 = m[1]! * ix, m31 = m[2]! * ix;
  const m12 = m[4]! * iy, m22 = m[5]! * iy, m32 = m[6]! * iy;
  const m13 = m[8]! * iz, m23 = m[9]! * iz, m33 = m[10]! * iz;
  const trace = m11 + m22 + m33;
  let x: number, y: number, z: number, w: number;
  if (trace > 0) {
    const s = 0.5 / Math.sqrt(trace + 1);
    w = 0.25 / s; x = (m32 - m23) * s; y = (m13 - m31) * s; z = (m21 - m12) * s;
  } else if (m11 > m22 && m11 > m33) {
    const s = 2 * Math.sqrt(1 + m11 - m22 - m33);
    w = (m32 - m23) / s; x = 0.25 * s; y = (m12 + m21) / s; z = (m13 + m31) / s;
  } else if (m22 > m33) {
    const s = 2 * Math.sqrt(1 + m22 - m11 - m33);
    w = (m13 - m31) / s; x = (m12 + m21) / s; y = 0.25 * s; z = (m23 + m32) / s;
  } else {
    const s = 2 * Math.sqrt(1 + m33 - m11 - m22);
    w = (m21 - m12) / s; x = (m13 + m31) / s; y = (m23 + m32) / s; z = 0.25 * s;
  }
  return { translation: [m[12]!, m[13]!, m[14]!], rotation: [x, y, z, w], scale: [sx, sy, sz] };
}

/** Structural joint API implemented by Aura3D SceneNode. Include all intermediate TRS nodes, parents first. */
export interface SkeletonSceneNode {
  readonly name: string;
  readonly parent?: SkeletonSceneNode | null;
  readonly transform: {
    readonly position: Vec3;
    readonly rotation: Quat;
    readonly scale: Vec3;
    setPosition(x: number, y: number, z: number): unknown;
    setRotation(x: number, y: number, z: number, w: number): unknown;
    setScale(x: number, y: number, z: number): unknown;
  };
}

/**
 * Bind local TRS both ways. External parents define skeleton space. A clone
 * detaches the pose and palette from the scene, like a regular Skeleton.
 */
export class NodeSkeleton extends Skeleton {
  private readonly previous = new Float32Array(this.bones.length * 16);
  private revision = 0;
  private static readonly uploads = new WeakMap<object, { owner: object; revision: number }>();
  private readonly owner = {};
  private readonly nodes: readonly SkeletonSceneNode[];

  constructor(nodes: readonly SkeletonSceneNode[], inverseBinds?: readonly Mat4[]) {
    const indices = new Map(nodes.map((node, index) => [node, index]));
    if (indices.size !== nodes.length || (inverseBinds && inverseBinds.length !== nodes.length)) {
      throw new Error("NodeSkeleton requires distinct joints and one inverse bind per joint.");
    }
    super(nodes.map((node, index) => {
      const parentIndex = node.parent ? indices.get(node.parent) ?? -1 : -1;
      const bone = new Bone({ name: node.name || `joint-${index}`, parentIndex, inverseBindMatrix: inverseBinds?.[index] });
      const t = node.transform;
      Object.defineProperties(bone, {
        translation: { get: () => t.position, set: (value: Vec3) => t.setPosition(...value) },
        rotation: { get: () => t.rotation, set: (value: Quat) => t.setRotation(...value) },
        scale: { get: () => t.scale, set: (value: Vec3) => t.setScale(...value) }
      });
      return bone;
    }));
    this.nodes = [...nodes];
    if (!inverseBinds) this.calculateInverses();
  }

  /** Scene cloning resolves joints before the cloned hierarchy is reparented.
   * Joints outside the cloned forest receive an independent pose snapshot. */
  [Symbol.for("@aura3d/scene/clone-rig")](lookup: (transform: object) => SkeletonSceneNode["transform"] | undefined): NodeSkeleton {
    const nodes: SkeletonSceneNode[] = [];
    for (const [index, bone] of this.bones.entries()) {
      const detached = bone.clone();
      const transform = lookup(this.nodes[index]!.transform) ?? {
        get position() { return detached.translation; },
        get rotation() { return detached.rotation; },
        get scale() { return detached.scale; },
        setPosition(...v: Vec3) { detached.translation = v; },
        setRotation(...v: Quat) { detached.rotation = v; },
        setScale(...v: Vec3) { detached.scale = v; }
      };
      nodes.push({ name: bone.name, transform, parent: nodes[bone.parentIndex] });
    }
    const rig = new NodeSkeleton(nodes, this.bones.map(bone => [...bone.inverseBindMatrix] as Mat4));
    rig.bones.forEach((bone, index) => { bone.springChain = this.bones[index]!.springChain; });
    return rig;
  }

  /** Color and shadow passes share a destination key. Use a new key on device restoration. */
  uploadPalette(destination: object, upload: (palette: Float32Array) => void): boolean {
    const palette = this.matrixPaletteBuffer();
    if (!this.revision || palette.some((value, i) => value !== this.previous[i])) {
      this.previous.set(palette);
      this.revision++;
    }
    const revision = this.revision;
    const current = NodeSkeleton.uploads.get(destination);
    if (current?.owner === this.owner && current.revision === revision) return false;
    upload(palette);
    NodeSkeleton.uploads.set(destination, { owner: this.owner, revision });
    return true;
  }
}
