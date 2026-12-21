/**
 * rig/collector.ts — browser-side sampler behind `window.__auraRigSampleLayout__()` and
 * `window.__auraCollectRigSamples__(t)` (PRD Part II LR-WP-6).
 *
 * The scene player hands in each loaded character's glTF scene root + asset and each prop
 * placement; after every seek the capture script calls the collect hook to read the WORLD position
 * of every skeletal joint (the union of the GLB's skin joints) and the world AABB of every prop
 * placement (the prop GLB's mesh-primitive bounds under its node transforms).
 *
 * Types are structural (no `@aura3d/*` import) so this module typechecks in the scoped
 * `tsconfig.explainer.json` and can be unit-tested with plain objects.
 */
import {
  bindCapsuleRadii,
  bindSkinOffsets,
  bindToWorldScale,
  dominantJoints,
  inverseAffineTranslation,
  transformAabb,
  unionAabb
} from "./contact-math.js";
import { encodeFloat32Base64, type RigCharacterLayout, type RigFrameCollect, type RigSampleLayout, type RigVec3 } from "./samples.js";

/** The subset of a scene node the collector reads. */
export interface RigSceneNodeLike {
  readonly name: string;
  readonly parent: RigSceneNodeLike | null;
  readonly userData: Record<string, unknown>;
  readonly renderable?: { readonly geometry: string } | undefined;
  readonly transform: {
    readonly worldMatrix: ArrayLike<number>;
    setPosition(x: number, y: number, z: number): unknown;
    setRotation(x: number, y: number, z: number, w: number): unknown;
    setScale(x: number, y: number, z: number): unknown;
  };
  traverse(visitor: (node: RigSceneNodeLike) => void): void;
  updateWorldTransform(force?: boolean): void;
}

/** The subset of a glTF asset the collector reads. */
export interface RigGltfAssetLike {
  readonly skins: readonly {
    readonly joints: readonly number[];
    readonly inverseBindMatrices: readonly ArrayLike<number>[];
  }[];
  readonly meshes: readonly {
    readonly name: string;
    readonly skinIndex?: number;
    readonly geometry: { readonly bounds: { readonly min: RigVec3; readonly max: RigVec3 } };
    readonly positions: readonly (readonly [number, number, number])[];
    readonly joints: readonly (readonly [number, number, number, number])[];
    readonly weights: readonly (readonly [number, number, number, number])[];
  }[];
}

export interface RigCollectorCharacter {
  readonly id: string;
  readonly root: RigSceneNodeLike;
  readonly asset: RigGltfAssetLike;
}

export interface RigCollectorProp {
  readonly propId: string;
  readonly root: RigSceneNodeLike;
  readonly asset: RigGltfAssetLike;
  readonly position: RigVec3;
  readonly scale: number;
  readonly feetOffset: number;
}

export interface RigCollector {
  layout(): RigSampleLayout;
  collect(t: number): RigFrameCollect;
}

interface PreparedCharacter {
  readonly id: string;
  readonly root: RigSceneNodeLike;
  readonly nodes: readonly RigSceneNodeLike[];
  readonly bones: readonly string[];
  readonly parents: readonly number[];
  readonly stretchBones: readonly string[];
  /** Bind-space values; scaled to metres on first layout. */
  readonly bindPositions: readonly RigVec3[] | null;
  readonly bindSkinOffsets: readonly number[];
  readonly bindCapsuleRadii: readonly number[];
}

/** A node is tagged `stretch` via glTF extras `{ stretch: true }`, `{ aura3d: { stretch: true } }` or `{ tags: ["stretch"] }`. */
function isStretchTagged(node: RigSceneNodeLike): boolean {
  const extras = node.userData.gltfExtras as Record<string, unknown> | undefined;
  if (!extras || typeof extras !== "object") return false;
  if (extras.stretch === true) return true;
  const aura = extras.aura3d as Record<string, unknown> | undefined;
  if (aura && typeof aura === "object" && aura.stretch === true) return true;
  const tags = extras.tags;
  return Array.isArray(tags) && tags.includes("stretch");
}

function nodesByGltfIndex(root: RigSceneNodeLike): Map<number, RigSceneNodeLike> {
  const map = new Map<number, RigSceneNodeLike>();
  root.traverse((node) => {
    const idx = node.userData.gltfNodeIndex;
    if (typeof idx === "number" && !map.has(idx)) map.set(idx, node);
  });
  return map;
}

function prepareCharacter(c: RigCollectorCharacter): PreparedCharacter {
  const byIndex = nodesByGltfIndex(c.root);
  const jointOrder: number[] = [];
  const seen = new Set<number>();
  for (const skin of c.asset.skins) {
    for (const j of skin.joints) {
      if (seen.has(j) || !byIndex.has(j)) continue;
      seen.add(j);
      jointOrder.push(j);
    }
  }
  const nodes = jointOrder.map((j) => byIndex.get(j)!);
  const indexOfNode = new Map<RigSceneNodeLike, number>(nodes.map((n, i) => [n, i]));
  const parents = nodes.map((n) => {
    for (let p = n.parent; p; p = p.parent) {
      const idx = indexOfNode.get(p);
      if (idx !== undefined) return idx;
    }
    return -1;
  });
  const bones = nodes.map((n, i) => n.name || `joint-${jointOrder[i]}`);
  const stretchBones = nodes.filter(isStretchTagged).map((n) => bones[indexOfNode.get(n)!]!);

  // Bind positions from the first skin listing each joint (inverse bind matrix → joint in bind space).
  const bindPositions: (RigVec3 | null)[] = jointOrder.map(() => null);
  const boneOfSkinJoint = c.asset.skins.map((skin) => skin.joints.map((j) => jointOrder.indexOf(j)));
  c.asset.skins.forEach((skin, s) => {
    skin.joints.forEach((_, k) => {
      const bone = boneOfSkinJoint[s]![k]!;
      const ibm = skin.inverseBindMatrices[k];
      if (bone < 0 || bindPositions[bone] || !ibm) return;
      try {
        bindPositions[bone] = inverseAffineTranslation(ibm);
      } catch {
        bindPositions[bone] = null;
      }
    });
  });
  const allBind = bindPositions.every((p) => p !== null) ? (bindPositions as RigVec3[]) : null;

  // Dominant-joint vertices per bone across every skinned primitive (bind space).
  let offsets: number[] = bones.map(() => 0);
  let radii: number[] = bones.map(() => 0);
  if (allBind) {
    const verts: (readonly [number, number, number])[] = [];
    const dominant: number[] = [];
    for (const mesh of c.asset.meshes) {
      if (mesh.skinIndex === undefined || mesh.joints.length !== mesh.positions.length) continue;
      const map = boneOfSkinJoint[mesh.skinIndex];
      if (!map) continue;
      const dom = dominantJoints(mesh.joints, mesh.weights);
      for (let v = 0; v < mesh.positions.length; v += 1) {
        verts.push(mesh.positions[v]!);
        dominant.push(dom[v]! >= 0 ? (map[dom[v]!] ?? -1) : -1);
      }
    }
    offsets = bindSkinOffsets(allBind, verts, dominant);
    radii = bindCapsuleRadii(allBind, parents, verts, dominant);
  }
  return {
    id: c.id,
    root: c.root,
    nodes,
    bones,
    parents,
    stretchBones,
    bindPositions: allBind,
    bindSkinOffsets: offsets,
    bindCapsuleRadii: radii
  };
}

function worldPositions(c: PreparedCharacter): RigVec3[] {
  c.root.updateWorldTransform();
  return c.nodes.map((n) => {
    const m = n.transform.worldMatrix;
    return [m[12]!, m[13]!, m[14]!];
  });
}

/** Local mesh-bounds of every renderable node under `root`, transformed to world, unioned. */
function propWorldAabb(prop: RigCollectorProp): { readonly min: RigVec3; readonly max: RigVec3 } | null {
  const boundsByGeometry = new Map(prop.asset.meshes.map((m) => [m.name, m.geometry.bounds]));
  const boxes: { min: RigVec3; max: RigVec3 }[] = [];
  prop.root.traverse((node) => {
    const key = node.renderable?.geometry;
    const b = key ? boundsByGeometry.get(key) : undefined;
    if (b) boxes.push(transformAabb(b.min, b.max, node.transform.worldMatrix));
  });
  return unionAabb(boxes);
}

/**
 * Build the collector. `groundHeight` is the plane the player stages characters on (y = 0 in the
 * scene player). Prop placements use the same transform the player applies before drawing them
 * (`position.x, feetOffset * scale, position.z`, identity rotation, uniform scale).
 */
export function createRigCollector(input: {
  readonly characters: readonly RigCollectorCharacter[];
  readonly props: readonly RigCollectorProp[];
  readonly groundHeight: number;
}): RigCollector {
  const prepared = input.characters.map(prepareCharacter);
  let cachedLayout: RigSampleLayout | null = null;

  const layout = (): RigSampleLayout => {
    if (cachedLayout) return cachedLayout;
    const characters: RigCharacterLayout[] = prepared.map((c) => {
      // Bind space → world metres: median ratio of current to bind segment lengths.
      const scale = c.bindPositions ? bindToWorldScale(c.parents, c.bindPositions, worldPositions(c)) : 0;
      const known = c.bindPositions !== null && scale > 0;
      return {
        characterId: c.id,
        bones: c.bones,
        parents: c.parents,
        stretchBones: c.stretchBones,
        skinOffsetsM: known ? c.bindSkinOffsets.map((o) => o * scale) : [],
        capsuleRadiiM: known ? c.bindCapsuleRadii.map((r) => r * scale) : []
      };
    });
    cachedLayout = { characters, groundHeight: input.groundHeight };
    return cachedLayout;
  };

  const collect = (t: number): RigFrameCollect => {
    const characters = prepared.map((c) => ({
      characterId: c.id,
      positions: encodeFloat32Base64(worldPositions(c).flat())
    }));
    const props: RigFrameCollect["props"][number][] = [];
    const placementCount = new Map<string, number>();
    for (const prop of input.props) {
      const placement = placementCount.get(prop.propId) ?? 0;
      placementCount.set(prop.propId, placement + 1);
      prop.root.transform.setPosition(prop.position[0], prop.feetOffset * prop.scale, prop.position[2]);
      prop.root.transform.setRotation(0, 0, 0, 1);
      prop.root.transform.setScale(prop.scale, prop.scale, prop.scale);
      prop.root.updateWorldTransform(true);
      const box = propWorldAabb(prop);
      if (box) props.push({ propId: prop.propId, placement, min: box.min, max: box.max });
    }
    return { t, characters, props };
  };

  return { layout, collect };
}
