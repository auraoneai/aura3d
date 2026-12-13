import type { Geometry, Material, RenderItem } from "@aura3d/rendering";
import type {
  AuraExportAttribute, AuraExportInstances, AuraExportMaterial, AuraExportMesh, AuraExportNode, AuraExportPrimitive, AuraExportScene, AuraExportWarning
} from "./ExportContext.js";

/** Options of {@link sceneFromRenderItems}. */
export interface RenderItemExportOptions {
  /** Length of one scene unit in metres. Aura3D scenes are in metres, so the default is 1. */
  readonly metersPerUnit?: number;
  /** Name each node from this function instead of the item's `label`. */
  readonly name?: (item: RenderItem, index: number) => string | undefined;
  /** Skip items for which this returns false (for example helpers and gizmos). */
  readonly filter?: (item: RenderItem, index: number) => boolean;
  /**
   * `keep` (default) writes an instanced item as one node with per-instance transforms, which glTF stores as
   * `EXT_mesh_gpu_instancing`. `expand` writes one node per instance. Use `expand` for OBJ, STL, PLY and USDZ:
   * those formats have no instancing, and their writers would otherwise write a single copy.
   */
  readonly instances?: "keep" | "expand";
  /** Bake instance RGBA multipliers into vertex colors when expanding, for formats such as PLY. */
  readonly bakeInstanceColors?: boolean;
  /** For deformed items, snapshot morph and joint deformation into positions and omit other vertex channels. */
  readonly bakePositionPose?: boolean;
}

// Vertex semantics that have a glTF attribute name. Camera-facing line
// expansion attributes and author-named custom attributes have none.
const ATTRIBUTE_NAMES: Readonly<Record<string, string>> = {
  position: "POSITION", normal: "NORMAL", uv: "TEXCOORD_0", uv1: "TEXCOORD_1", tangent: "TANGENT", color: "COLOR_0",
  joints: "JOINTS_0", weights: "WEIGHTS_0", joints1: "JOINTS_1", weights1: "WEIGHTS_1"
};
const IDENTITY: readonly number[] = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
/** Texture bindings the renderer supplies per scene or per frame, as opposed to a material's own maps. */
const SCENE_TEXTURE_BINDING = /^u_(?:environment|lightData|extensionScalarAtlas|transmissionBackdrop)/;

function multiply(a: ArrayLike<number>, b: ArrayLike<number>): number[] {
  const out = new Array<number>(16);
  for (let column = 0; column < 4; column += 1) for (let row = 0; row < 4; row += 1) {
    let sum = 0;
    for (let k = 0; k < 4; k += 1) sum += a[k * 4 + row]! * b[column * 4 + k]!;
    out[column * 4 + row] = sum;
  }
  return out;
}

function matrixOf(value: ArrayLike<number> | undefined, path: string): number[] | undefined {
  if (value === undefined) return undefined;
  if (value.length !== 16) throw new RangeError(`${path} must have 16 elements`);
  const matrix = Array.from(value);
  if (!matrix.every(Number.isFinite)) throw new RangeError(`${path} must be finite`);
  return matrix;
}

function isIdentity(matrix: readonly number[]): boolean {
  return matrix.every((value, index) => value === IDENTITY[index]);
}

function tintMesh(mesh: AuraExportMesh, tint: readonly number[]): AuraExportMesh {
  return {
    ...mesh,
    primitives: mesh.primitives.map(primitive => {
      const source = primitive.attributes.COLOR_0;
      const position = primitive.attributes.POSITION!;
      const values = new Float32Array(position.values.length / position.itemSize * 4);
      for (let vertex = 0; vertex < values.length / 4; vertex++) {
        for (let component = 0; component < 4; component++) {
          const color = source && component < source.itemSize ? source.values[vertex * source.itemSize + component]! : 1;
          values[vertex * 4 + component] = color * tint[component]!;
        }
      }
      return { ...primitive, attributes: { ...primitive.attributes, COLOR_0: { itemSize: 4, values } } };
    })
  };
}

/** Read one attribute of every vertex as the values the shader sees. */
function readAttribute(geometry: Geometry, semantic: string, vertexCount: number): AuraExportAttribute {
  const buffer = geometry.getAttributeBuffer(semantic as Parameters<Geometry["getAttributeBuffer"]>[0]);
  const attribute = buffer.format.getAttribute(semantic as Parameters<Geometry["getAttributeBuffer"]>[0]);
  const components = attribute.components;
  const integer = semantic === "joints" || semantic === "joints1";
  const values = integer ? new Uint16Array(vertexCount * components) : new Float32Array(vertexCount * components);
  for (let vertex = 0; vertex < vertexCount; vertex += 1) {
    const item = integer ? buffer.getAttribute(vertex, attribute.semantic) : buffer.getDecodedAttribute(vertex, attribute.semantic);
    for (let component = 0; component < components; component += 1) values[vertex * components + component] = item[component]!;
  }
  return { values, itemSize: components as AuraExportAttribute["itemSize"] };
}

function primitiveOf(item: RenderItem, path: string, warn: (code: string, path: string, message: string) => void, bakePositionPose: boolean): AuraExportPrimitive {
  const geometry = item.geometry;
  const format = geometry.vertexBuffer.format;
  if (!format.hasAttribute("position")) throw new TypeError(`${path}.geometry has no position attribute`);
  const vertexCount = geometry.getAttributeBuffer("position").vertexCount;
  const attributes: Record<string, AuraExportAttribute> = {};
  for (const attribute of format.attributes) {
    const name = ATTRIBUTE_NAMES[attribute.semantic];
    if (!name) { warn("VERTEX_ATTRIBUTE_LOST", `${path}.geometry.${attribute.semantic}`, `The ${attribute.semantic} vertex attribute has no interchange semantic and was omitted.`); continue; }
    const stream = format.streams.find((value) => value.slot === attribute.bufferSlot);
    if (stream && stream.stepMode === "instance") { warn("VERTEX_ATTRIBUTE_LOST", `${path}.geometry.${attribute.semantic}`, "A per-instance vertex stream was omitted."); continue; }
    const values = readAttribute(geometry, attribute.semantic, vertexCount);
    // POSITION must be vec3 for every writer; a 2D position is lifted onto the z = 0 plane.
    if (name === "POSITION" && values.itemSize !== 3) {
      const lifted = new Float32Array(vertexCount * 3);
      for (let vertex = 0; vertex < vertexCount; vertex += 1) for (let component = 0; component < Math.min(3, values.itemSize); component += 1) {
        lifted[vertex * 3 + component] = values.values[vertex * values.itemSize + component]!;
      }
      attributes[name] = { values: lifted, itemSize: 3 };
    } else attributes[name] = values;
  }
  const source = geometry.indexBuffer?.data;
  const start = item.drawRange?.start ?? 0;
  const available = (source?.length ?? vertexCount) - start;
  const count = Math.min(item.drawRange?.count ?? available, available);
  if (!Number.isSafeInteger(start) || start < 0 || !Number.isFinite(count) || count < 0) throw new RangeError(`${path}.drawRange is outside the geometry`);
  let indices: Uint32Array | undefined;
  if (source) indices = Uint32Array.from(source.subarray(start, start + count));
  else if (start !== 0 || count !== vertexCount) indices = Uint32Array.from({ length: count }, (_, index) => start + index);
  const per = geometry.topology === "triangles" ? 3 : geometry.topology === "lines" ? 2 : 1;
  const length = indices?.length ?? vertexCount;
  if (length % per !== 0) {
    warn("INCOMPLETE_PRIMITIVE_TRIMMED", `${path}.geometry`, `The ${geometry.topology} draw range ends inside a primitive; the incomplete tail was dropped.`);
    indices = (indices ?? Uint32Array.from({ length: vertexCount }, (_, index) => index)).subarray(0, length - (length % per));
  }
  const targets = (item.morphTargets ?? []).map((target, targetIndex) => {
    const record: Record<string, AuraExportAttribute> = {};
    for (const [key, name] of [["positions", "POSITION"], ["normals", "NORMAL"], ["tangents", "TANGENT"]] as const) {
      const deltas = target[key];
      if (!deltas) continue;
      if (deltas.length !== vertexCount) throw new RangeError(`${path}.morphTargets[${targetIndex}].${key} must have one delta per vertex`);
      const values = new Float32Array(vertexCount * 3);
      deltas.forEach((delta, vertex) => values.set(delta, vertex * 3));
      record[name] = { values, itemSize: 3 };
    }
    return record;
  });
  if (bakePositionPose && (targets.length || item.skinning)) {
    return { attributes: { POSITION: bakePositions(attributes, targets, item, path) }, ...(indices ? { indices } : {}), mode: geometry.topology };
  }
  return { attributes, ...(indices ? { indices } : {}), mode: geometry.topology, ...(targets.length ? { targets } : {}) };
}

function bakePositions(
  attributes: Readonly<Record<string, AuraExportAttribute>>,
  targets: readonly Readonly<Record<string, AuraExportAttribute>>[],
  item: RenderItem,
  path: string
): AuraExportAttribute {
  const values = Float32Array.from(attributes.POSITION!.values);
  for (const [index, target] of targets.entries()) {
    const weight = item.morphWeights?.[index] ?? 0;
    if (!Number.isFinite(weight)) throw new RangeError(`${path}.morphWeights must be finite`);
    const delta = target.POSITION?.values;
    if (!delta || weight === 0) continue;
    for (let i = 0; i < values.length; i++) values[i] += delta[i]! * weight;
  }
  const skin = item.skinning;
  if (skin) {
    if (!Number.isSafeInteger(skin.jointCount) || skin.jointCount < 1 || skin.matrices?.length !== skin.jointCount * 16) {
      throw new RangeError(`${path}.skinning has an incomplete joint palette`);
    }
    const sets = skin.extraInfluences ? ["0", "1"] : ["0"];
    const influences = sets.map(set => {
      const joints = attributes[`JOINTS_${set}`];
      const weights = attributes[`WEIGHTS_${set}`];
      if (joints?.itemSize !== 4 || weights?.itemSize !== 4) throw new Error(`${path}.skinning needs per-vertex joint and weight attributes`);
      return { joints: joints.values, weights: weights.values };
    });
    const m = skin.matrices;
    for (let vertex = 0; vertex < values.length / 3; vertex++) {
      const offset = vertex * 3;
      const x = values[offset]!, y = values[offset + 1]!, z = values[offset + 2]!;
      let sx = 0, sy = 0, sz = 0, sum = 0;
      for (const { joints, weights } of influences) {
        for (let slot = vertex * 4; slot < vertex * 4 + 4; slot++) {
          const weight = weights[slot]!;
          if (!Number.isFinite(weight)) throw new RangeError(`${path}.skinning weights must be finite`);
          if (weight === 0) continue;
          const joint = joints[slot]!;
          if (joint >= skin.jointCount) throw new RangeError(`${path}.skinning joint is outside the palette`);
          const j = joint * 16;
          sx += weight * (m[j]! * x + m[j + 4]! * y + m[j + 8]! * z + m[j + 12]!);
          sy += weight * (m[j + 1]! * x + m[j + 5]! * y + m[j + 9]! * z + m[j + 13]!);
          sz += weight * (m[j + 2]! * x + m[j + 6]! * y + m[j + 10]! * z + m[j + 14]!);
          sum += weight;
        }
      }
      if (sum > 0.0001) { values[offset] = sx; values[offset + 1] = sy; values[offset + 2] = sz; }
    }
  }
  if (!values.every(Number.isFinite)) throw new RangeError(`${path} produces non-finite posed positions`);
  return { itemSize: 3, values };
}

function vector(value: unknown, length: number): number[] | undefined {
  if (!value || typeof value !== "object" || typeof (value as ArrayLike<number>).length !== "number") return undefined;
  const numbers = Array.from(value as ArrayLike<number>);
  return numbers.length >= length && numbers.slice(0, length).every((item) => typeof item === "number" && Number.isFinite(item)) ? numbers.slice(0, length) : undefined;
}

/** Read the core PBR factors a material carries as uniforms; textures are reported, not exported. */
function materialOf(material: Material, path: string, warn: (code: string, path: string, message: string) => void): AuraExportMaterial {
  const parameter = (name: string): unknown => material.getRecursiveParameter(name);
  const base = vector(parameter("u_baseColor"), 4) ?? vector(parameter("u_color"), 4);
  const metallic = parameter("u_metallic"), roughness = parameter("u_roughness");
  const emissive = vector(parameter("u_emissive"), 3) ?? vector(parameter("u_emissiveColor"), 3);
  const strength = parameter("u_emissiveStrength") ?? parameter("u_emissiveIntensity");
  const cutoff = parameter("u_alphaCutoff");
  const unlit = /unlit/i.test(material.shaderKey);
  const state = material.renderState;
  const blended = state.blend || (state.blendMode !== undefined && state.blendMode !== "opaque");
  const masked = !blended && typeof cutoff === "number" && cutoff > 0;
  if (!base) warn("MATERIAL_FACTORS_MISSING", path, `Material "${material.name}" exposes no base colour uniform; the format's default material was written.`);
  // Every lit material binds the scene's environment map and BRDF table; those are lighting, not surface textures.
  const surfaceTextures = material.textureBindingsSnapshot().filter((binding) => binding.texture && !SCENE_TEXTURE_BINDING.test(binding.name));
  if (surfaceTextures.length > 0) {
    warn("MATERIAL_TEXTURES_LOST", path, `Material "${material.name}" samples ${surfaceTextures.map((binding) => binding.name).join(", ")}. A render item holds GPU textures, not encoded images, so only its scalar factors were exported.`);
  }
  const scaled = emissive && typeof strength === "number" ? emissive.map((value) => value * strength) : emissive;
  return {
    name: material.name,
    ...(base ? { baseColor: base as [number, number, number, number] } : {}),
    ...(unlit ? { unlit: true } : {
      ...(typeof metallic === "number" ? { metallic: Math.min(1, Math.max(0, metallic)) } : {}),
      ...(typeof roughness === "number" ? { roughness: Math.min(1, Math.max(0, roughness)) } : {})
    }),
    ...(scaled && scaled.some((value) => value > 0) ? { emissive: scaled as [number, number, number] } : {}),
    ...(blended ? { alphaMode: "BLEND" as const } : masked ? { alphaMode: "MASK" as const, alphaCutoff: cutoff as number } : {}),
    ...(state.cullMode === "none" ? { doubleSided: true } : {})
  };
}

/**
 * Build an export scene from render items: the draw list of any Aura3D scene,
 * whether it was built from primitives, custom geometry or loaded models.
 * Pass the result to `exportGLTF`, `exportOBJ`, `exportSTL`, `exportPLY` or
 * `exportUSDZ`.
 *
 * Each item becomes one node with its world matrix. Items that share a
 * geometry share one mesh, items that share a material share one material,
 * and instanced items keep their per-instance transforms. Geometry is copied,
 * so the result stays valid after the scene is disposed.
 *
 * What a draw list cannot provide is reported in `sourceWarnings`: encoded
 * texture images, the node hierarchy (items are already in world space),
 * skeletons and animation clips. Export a loaded model with
 * `sceneFromGLTFAsset` to keep those.
 *
 * @example
 * ```ts
 * import { Geometry, PBRMaterial } from "@aura3d/rendering";
 * import { exportGLTF, sceneFromRenderItems } from "@aura3d/assets/exporters";
 *
 * const items = [{ geometry: Geometry.box(), material: new PBRMaterial({ baseColor: [0.8, 0.1, 0.1, 1] }), label: "crate" }];
 * const glb = exportGLTF(sceneFromRenderItems(items), { binary: true });
 * ```
 */
export function sceneFromRenderItems(items: Iterable<RenderItem>, options: RenderItemExportOptions = {}): AuraExportScene {
  const sourceWarnings: AuraExportWarning[] = [];
  const warn = (code: string, path: string, message: string): void => { sourceWarnings.push({ code, path, message }); };
  const nodes: AuraExportNode[] = [];
  const meshes: AuraExportMesh[] = [];
  const materials: AuraExportMaterial[] = [];
  const replacedMeshes = new Set<number>();
  const materialIndex = new Map<Material, number>();
  // A mesh is one geometry, draw range and material; morph targets make it unique to its item.
  const meshIndex = new Map<Geometry, Map<string, number>>();
  let index = -1;
  for (const item of items) {
    index += 1;
    if (options.filter && !options.filter(item, index)) continue;
    const path = `items[${index}]`;
    if (!item?.geometry) throw new TypeError(`${path} has no geometry`);
    if (item.geometry.disposed) throw new Error(`${path}.geometry is disposed`);
    if (item.geometry.vertexBuffer.format.hasAttribute("lineStart")) {
      // Screen-space lines are quads the vertex shader expands toward the camera; their vertices are not a shape.
      warn("CAMERA_FACING_GEOMETRY_SKIPPED", `${path}.geometry`, "Screen-space line geometry is expanded per camera in the vertex shader and has no fixed shape to export.");
      continue;
    }
    let material: number | undefined;
    if (item.material) {
      material = materialIndex.get(item.material as Material);
      if (material === undefined) {
        material = materials.length;
        materials.push(materialOf(item.material as Material, `materials[${material}]`, warn));
        materialIndex.set(item.material as Material, material);
      }
    }
    const key = `${material ?? -1}|${item.drawRange?.start ?? 0}|${item.drawRange?.count ?? -1}`;
    const bakePositionPose = options.bakePositionPose === true;
    const shareable = !item.morphTargets?.length && !(bakePositionPose && item.skinning);
    let mesh = shareable ? meshIndex.get(item.geometry)?.get(key) : undefined;
    const name = options.name ? options.name(item, index) : item.label;
    if (mesh === undefined) {
      const primitive = primitiveOf(item, path, warn, bakePositionPose);
      mesh = meshes.length;
      meshes.push({ ...(name ? { name } : {}), primitives: [material === undefined ? primitive : { ...primitive, material }], ...(!bakePositionPose && item.morphWeights?.length ? { weights: [...item.morphWeights] } : {}) });
      if (shareable) {
        let byKey = meshIndex.get(item.geometry);
        if (!byKey) { byKey = new Map(); meshIndex.set(item.geometry, byKey); }
        byKey.set(key, mesh);
      }
    }
    if (item.skinning && !bakePositionPose) warn("SKINNING_POSE_LOST", `${path}.skinning`, "A render item carries a posed joint palette without its skeleton; the bind-pose geometry was exported.");
    // The renderer draws model * instance * geometry * position.
    const model = matrixOf(item.modelMatrix, `${path}.modelMatrix`) ?? [...IDENTITY];
    const local = matrixOf(item.geometryMatrix, `${path}.geometryMatrix`);
    let instances: AuraExportInstances | undefined;
    let matrix = model;
    if (item.instanceTransforms !== undefined) {
      const source = item.instanceTransforms;
      const count = Math.min(item.instanceCount ?? Math.floor(source.length / 16), Math.floor(source.length / 16));
      const transforms = new Float32Array(count * 16);
      for (let instance = 0; instance < count; instance += 1) {
        const one = Array.from({ length: 16 }, (_, element) => source[instance * 16 + element]!);
        transforms.set(local && !isIdentity(local) ? multiply(one, local) : one, instance * 16);
      }
      if (options.instances === "expand") {
        const colors = options.bakeInstanceColors && item.instanceColors && item.instanceColors.length >= count * 4 ? item.instanceColors : undefined;
        if (item.instanceColors && !colors) warn("INSTANCE_COLOR_LOST", `${path}.instanceColors`, "Per-instance colours are not kept when instances are expanded into separate nodes.");
        if (colors && count > 0) replacedMeshes.add(mesh);
        for (let instance = 0; instance < count; instance += 1) {
          const world = multiply(model, transforms.subarray(instance * 16, instance * 16 + 16));
          let instanceMesh = mesh;
          if (colors) {
            const tint = Array.from({ length: 4 }, (_, component) => colors[instance * 4 + component]!);
            if (!tint.every(Number.isFinite)) throw new RangeError(`${path}.instanceColors must be finite`);
            instanceMesh = meshes.length;
            meshes.push(tintMesh(meshes[mesh]!, tint));
          }
          nodes.push({ ...(name ? { name: `${name}-${instance}` } : {}), ...(isIdentity(world) ? {} : { matrix: world }), mesh: instanceMesh });
        }
        continue;
      }
      const colors = item.instanceColors && item.instanceColors.length >= count * 4 ? Float32Array.from({ length: count * 4 }, (_, element) => item.instanceColors![element]!) : undefined;
      instances = { transforms, ...(colors ? { colors } : {}) };
    } else if (local && !isIdentity(local)) matrix = multiply(model, local);
    nodes.push({ ...(name ? { name } : {}), ...(isIdentity(matrix) ? {} : { matrix }), mesh, ...(instances ? { instances } : {}) });
  }
  if (replacedMeshes.size > 0) {
    const used = new Set(nodes.map(node => node.mesh));
    const remap = new Map<number, number>();
    let write = 0;
    for (const [index, mesh] of meshes.entries()) {
      if (replacedMeshes.has(index) && !used.has(index)) continue;
      remap.set(index, write);
      meshes[write++] = mesh;
    }
    meshes.length = write;
    for (const [index, node] of nodes.entries()) nodes[index] = { ...node, mesh: remap.get(node.mesh!)! };
  }
  return {
    nodes, roots: nodes.map((_, node) => node), meshes, materials, sourceWarnings,
    metersPerUnit: options.metersPerUnit ?? 1, upAxis: "Y", uvOrigin: "top-left"
  };
}
