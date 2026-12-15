import { instanceTint, multiply, tintedMaterial } from "./StaticInstances";
import type { Geometry, Material, RenderItem, Texture } from "@aura3d/rendering";
import type {
  AuraExportAttribute, AuraExportDependency, AuraExportTextureSettings, AuraExportInstances, AuraExportMaterial, AuraExportMesh, AuraExportNode, AuraExportPrimitive, AuraExportScene, AuraExportWarning
} from "./ExportContext.js";

/** Options of {@link sceneFromRenderItems}. */
export interface RenderItemExportOptions {
  /** Resolve CPU-readable or retained texture images without fetching URLs. */
  readonly encodeTexture?: (texture: Texture) => AuraExportDependency | undefined;
  /** Length of one scene unit in metres. Aura3D scenes are in metres, so the default is 1. */
  readonly metersPerUnit?: number;
  /** Name each node from this function instead of the item's `label`. */
  readonly name?: (item: RenderItem, index: number) => string | undefined;
  /** Skip items for which this returns false (for example helpers and gizmos). */
  readonly filter?: (item: RenderItem, index: number) => boolean;
  /**
   * `keep` (default) writes an instanced item as one node with per-instance transforms, which glTF stores as
   * `EXT_mesh_gpu_instancing`. `expand` writes one node per instance. OBJ, STL, PLY and USDZ automatically
   * expand retained instances. Use `expand` for writers without instance traversal.
   */
  readonly instances?: "keep" | "expand";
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

function primitiveOf(item: RenderItem, path: string, warn: (code: string, path: string, message: string) => void): AuraExportPrimitive {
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
    if (target.colors) {
      if (target.colors.length !== vertexCount) throw new RangeError(`${path}.morphTargets[${targetIndex}].colors must have one delta per vertex`);
      const itemSize = target.colors.some((delta) => delta.length >= 4) ? 4 : 3;
      const values = new Float32Array(vertexCount * itemSize);
      target.colors.forEach((delta, vertex) => {
        values[vertex * itemSize] = delta[0];
        values[vertex * itemSize + 1] = delta[1];
        values[vertex * itemSize + 2] = delta[2];
        if (itemSize === 4) values[vertex * itemSize + 3] = delta[3] ?? 0;
      });
      record.COLOR_0 = { values, itemSize };
    }
    return record;
  });
  return { attributes, ...(indices ? { indices } : {}), mode: geometry.topology, ...(targets.length ? { targets } : {}) };
}

function vector(value: unknown, length: number): number[] | undefined {
  if (!value || typeof value !== "object" || typeof (value as ArrayLike<number>).length !== "number") return undefined;
  const numbers = Array.from(value as ArrayLike<number>);
  return numbers.length >= length && numbers.slice(0, length).every((item) => typeof item === "number" && Number.isFinite(item)) ? numbers.slice(0, length) : undefined;
}

/** Read the core PBR factors and resolved texture bindings. */
function materialOf(material: Material, encode: (texture: Texture) => string | undefined, path: string, warn: (code: string, path: string, message: string) => void): AuraExportMaterial {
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
  const slots = ["baseColorTexture", "normalTexture", "metallicRoughnessTexture", "occlusionTexture", "emissiveTexture"] as const;
  const textures: Partial<Record<typeof slots[number], AuraExportTextureSettings>> = {};
  const names: Partial<Record<typeof slots[number], string>> = {};
  const missing: string[] = [];
  for (const binding of surfaceTextures) {
    const slot = slots.find(slot => binding.name === `u_${slot}`);
    const name = slot && encode(binding.texture!);
    if (!name || !slot) { missing.push(binding.name); continue; }
    names[slot] = name;
    const { offset, scale, rotation, sampler: { minFilter, magFilter, addressU, addressV } } = binding;
    const texCoord = parameter(`${binding.name}TexCoord`);
    textures[slot] = {
      ...(typeof texCoord === "number" ? { texCoord } : {}),
      ...(offset[0] || offset[1] || scale[0] !== 1 || scale[1] !== 1 || rotation
        ? { transform: { offset: [...offset], scale: [...scale], rotation } } : {}),
      sampler: { minFilter, magFilter, addressU, addressV }
    };
  }
  if (missing.length) warn("MATERIAL_TEXTURES_LOST", path, `Material "${material.name}" lacks exportable images for ${missing.join(", ")}.`);
  const scaled = emissive && typeof strength === "number" ? emissive.map((value) => value * strength) : emissive;
  return {
    name: material.name, ...names, ...(Object.keys(names).length ? { gltf: { textures } } : {}),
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
 * texture images without an encodeTexture callback, the node hierarchy (items are already in world space),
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
  const dependencies: AuraExportDependency[] = [];
  const images = new Map<Texture, string>();
  const encode = (texture: Texture) => {
    if (images.has(texture)) return images.get(texture);
    const dependency = options.encodeTexture?.(texture);
    if (!dependency) return undefined;
    if (dependencies.some(other => other.name === dependency.name)) throw new Error("Duplicate encoded texture name");
    dependencies.push({ ...dependency, data: Uint8Array.from(dependency.data) });
    images.set(texture, dependency.name);
    return dependency.name;
  };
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
        materials.push(materialOf(item.material as Material, encode, `materials[${material}]`, warn));
        materialIndex.set(item.material as Material, material);
      }
    }
    const key = `${material ?? -1}|${item.drawRange?.start ?? 0}|${item.drawRange?.count ?? -1}`;
    const shareable = !item.morphTargets?.length;
    let mesh = shareable ? meshIndex.get(item.geometry)?.get(key) : undefined;
    const name = options.name ? options.name(item, index) : item.label;
    if (mesh === undefined) {
      const primitive = primitiveOf(item, path, warn);
      mesh = meshes.length;
      meshes.push({ ...(name ? { name } : {}), primitives: [material === undefined ? primitive : { ...primitive, material }], ...(item.morphWeights?.length ? { weights: [...item.morphWeights] } : {}) });
      if (shareable) {
        let byKey = meshIndex.get(item.geometry);
        if (!byKey) { byKey = new Map(); meshIndex.set(item.geometry, byKey); }
        byKey.set(key, mesh);
      }
    }
    if (item.skinning) warn("SKINNING_POSE_LOST", `${path}.skinning`, "A render item carries a posed joint palette without its skeleton; the bind-pose geometry was exported.");
    // The renderer draws model * instance * geometry * position.
    const model = matrixOf(item.modelMatrix, `${path}.modelMatrix`) ?? [...IDENTITY];
    const local = matrixOf(item.geometryMatrix, `${path}.geometryMatrix`);
    let instances: AuraExportInstances | undefined;
    let matrix = model;
    if (item.instanceTransforms !== undefined) {
      const source = item.instanceTransforms;
      const count = Math.min(item.instanceCount ?? Math.floor(source.length / 16), Math.floor(source.length / 16));
      if (!Number.isSafeInteger(count) || count < 0 || count > 1_000_000 || source.length % 16 || count !== (item.instanceCount ?? count)) throw new RangeError(`${path} has invalid instance transforms or count`);
      if (item.instanceColors && item.instanceColors.length < count * 4) throw new RangeError(`${path} requires one RGBA per instance`);
      const transforms = new Float32Array(count * 16);
      for (let instance = 0; instance < count; instance += 1) {
        const one = Array.from({ length: 16 }, (_, element) => source[instance * 16 + element]!);
        transforms.set(local && !isIdentity(local) ? multiply(one, local) : one, instance * 16);
      }
      if (options.instances === "expand") {
        const tintedMeshes = new Map<string, number>();
        for (let instance = 0; instance < count; instance += 1) {
          const world = multiply(model, transforms.subarray(instance * 16, instance * 16 + 16));
          let expandedMesh = mesh;
          if (item.instanceColors) {
            const tint = instanceTint(item.instanceColors, instance * 4);
            const key = tint.join(",");
            expandedMesh = tintedMeshes.get(key) ?? meshes.length;
            if (!tintedMeshes.has(key)) {
              const sourceMesh = meshes[mesh]!;
              const variant = tintedMaterial(material === undefined ? undefined : materials[material], tint, materials.length);
              // PLY has no materials. Retain the separate multiplier for its COLOR_0 stream.
              const materialId = materials.push({ ...variant, metadata: { aura3dInstanceTint: tint } }) - 1;
              meshes.push({ ...sourceMesh, primitives: sourceMesh.primitives.map((p) => ({ ...p, material: materialId })) });
              tintedMeshes.set(key, expandedMesh);
            }
          }
          nodes.push({ ...(name ? { name: `${name}-${instance}` } : {}), ...(isIdentity(world) ? {} : { matrix: world }), mesh: expandedMesh });
        }
        continue;
      }
      const colors = item.instanceColors && item.instanceColors.length >= count * 4 ? Float32Array.from({ length: count * 4 }, (_, element) => item.instanceColors![element]!) : undefined;
      instances = { transforms, ...(colors ? { colors } : {}) };
    } else if (local && !isIdentity(local)) matrix = multiply(model, local);
    nodes.push({ ...(name ? { name } : {}), ...(isIdentity(matrix) ? {} : { matrix }), mesh, ...(instances ? { instances } : {}) });
  }
  return {
    nodes, roots: nodes.map((_, node) => node), meshes, materials, sourceWarnings, ...(dependencies.length ? { dependencies } : {}),
    metersPerUnit: options.metersPerUnit ?? 1, upAxis: "Y", uvOrigin: "top-left"
  };
}
