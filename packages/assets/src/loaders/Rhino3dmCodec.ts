import { RhinoImportError, type RhinoDecoder, type RhinoMaterialData, type RhinoMeshData, type RhinoObjectData } from "./RhinoLoader.js";

// Minimal structural interface to the optional rhino3dm WASM bindings.
interface Table<T> { count: number; get(index: number): T }
interface Geometry {
  parentIdefId?: string;
  xform: { toFloatArray(rowMajor: boolean): number[] };
  vertices?(): Table<[number,number,number]>;
  normals(): Table<[number,number,number]>;
  textureCoordinates(): Table<[number,number]>;
  faces(): Table<[number,number,number,number]>;
}
interface Document {
  delete(): void;
  settings(): { modelUnitSystem: unknown };
  objects(): Table<{
    geometry(): Geometry;
    attributes(): { name: string; id: string; layerIndex: number; materialIndex: number; isInstanceDefinitionObject: boolean; getGroupList(): number[] };
  }>;
  instanceDefinitions(): Table<{ id: string; name: string; getObjectIds(): string[] }>;
  materials(): Table<{
    name: string; diffuseColor: { r: number; g: number; b: number }; shine: number; transparency: number;
    getBitmapTexture(): { fileName: string } | null;
  }>;
}
interface Codec {
  File3dm: { fromByteArray(bytes: Uint8Array): Document | null };
  UnitSystem: Record<string, unknown>;
}

const scale: Record<string,number> = {
  Angstroms: 1e-10, Nanometers: 1e-9, Microns: 1e-6, Millimeters: .001, Centimeters: .01, Decimeters: .1,
  Meters: 1, Dekameters: 10, Hectometers: 100, Kilometers: 1000, Megameters: 1e6, Gigameters: 1e9,
  Microinches: 2.54e-8, Mils: .0000254, Inches: .0254, Feet: .3048, Yards: .9144, Miles: 1609.344,
  PrinterPoints: .0254/72, PrinterPicas: .0254/6, NauticalMiles: 1852
};
const linear = (channel: number) => channel <= 10 ? channel / 3294.6 : ((channel / 255 + .055) / 1.055) ** 2.4;
const rows = <T>(table: Table<T>) => Array.from({ length: table.count }, (_, i) => table.get(i));

/** The package is optional. Bundled apps can pass () => import("rhino3dm") instead. */
export function createRhino3dmDecoder(load: () => Promise<unknown> = () => {
  const specifier = "rhino3dm";
  return import(/* @vite-ignore */ specifier);
}): RhinoDecoder {
  let pending: Promise<Codec> | undefined;
  async function initialize(): Promise<Codec> {
    const module = await load();
    const factory = (module as { default?: unknown })?.default ?? module;
    const codec = typeof factory === "function" ? await factory() : factory;
    if (typeof codec?.File3dm?.fromByteArray !== "function") throw new Error("Invalid rhino3dm module");
    return codec;
  }
  return { async decode(bytes, { limits, signal }) {
    let codec: Codec;
    try { codec = await (pending ??= initialize()); }
    catch {
      pending = undefined;
      throw new RhinoImportError("RHINO_DECODER_REQUIRED", "Optional rhino3dm decoder unavailable. Install rhino3dm or provide a decoder.");
    }
    signal?.throwIfAborted();
    const doc = codec.File3dm.fromByteArray(bytes);
    if (!doc) throw new RhinoImportError("RHINO_BAD_DECODE", "Invalid 3DM archive.");
    const handles: object[] = [];
    const own = <T extends object>(value: T) => { handles.push(value); return value; };
    try {
      const units = own(doc.settings()).modelUnitSystem;
      const unit = Object.keys(scale).find(key => codec.UnitSystem[key] === units);
      if (!unit) throw new RhinoImportError("RHINO_BAD_UNITS", "Unsupported 3DM document units.");
      const source = own(doc.objects()), definitions = own(doc.instanceDefinitions()), table = own(doc.materials());
      if (source.count > limits.maxObjects || definitions.count > limits.maxObjects || table.count > limits.maxMaterials)
        throw new RhinoImportError("RHINO_OBJECT_LIMIT", "3DM tables exceed configured limits.");
      const materials: RhinoMaterialData[] = [];
      for (let i=0; i<table.count; i++) {
        const material = own(table.get(i)), {r,g,b} = material.diffuseColor;
        const bitmap = material.getBitmapTexture();
        const path = bitmap && own(bitmap).fileName;
        materials.push({ name: material.name, diffuse: [linear(r),linear(g),linear(b)], shininess: material.shine / 255,
          transparency: material.transparency, textureReferences: path ? [path] : [] });
      }
      const blocks = new Map<string, { name: string; ids: string[] }>();
      for (let i=0; i<definitions.count; i++) {
        const def = own(definitions.get(i));
        blocks.set(def.id, { name: def.name, ids: def.getObjectIds() });
      }
      const entries = new Map<string, { object: RhinoObjectData; block?: string }>();
      const roots: string[] = [];
      let vertexCount = 0, faceCount = 0, unsupported = 0;
      for (let i=0; i<source.count; i++) {
        signal?.throwIfAborted();
        const fileObject = own(source.get(i)), attr = own(fileObject.attributes()), geometry = own(fileObject.geometry());
        const groups = attr.getGroupList();
        const object: RhinoObjectData = { id: attr.id, name: attr.name || undefined, layer: String(attr.layerIndex),
          materialIndex: attr.materialIndex >= 0 ? attr.materialIndex : undefined,
          userStrings: groups.length ? { groups: groups.join(",") } : undefined };
        if (!attr.isInstanceDefinitionObject) roots.push(attr.id);
        if (geometry.parentIdefId) {
          const transform = own(geometry.xform).toFloatArray(false);
          entries.set(attr.id, { object: { ...object, transform }, block: geometry.parentIdefId });
        } else if (geometry.vertices && geometry.faces && geometry.textureCoordinates) {
          const positions = own(geometry.vertices()), faces = own(geometry.faces());
          vertexCount += positions.count;
          faceCount += faces.count;
          if (vertexCount > limits.maxVertices || faceCount > limits.maxFaces)
            throw new RhinoImportError("RHINO_GEOMETRY_LIMIT", "Decoded 3DM geometry exceeds limits.");
          const normals = own(geometry.normals()), uv = own(geometry.textureCoordinates());
          const mesh: RhinoMeshData = { positions: rows(positions), faces: rows(faces),
            normals: normals.count === positions.count ? rows(normals) : undefined,
            texcoords: uv.count === positions.count ? rows(uv).map(([u,v]) => [u,1-v] as const) : undefined };
          entries.set(attr.id, { object: { ...object, mesh } });
        } else unsupported++;
      }
      const objects: RhinoObjectData[] = [];
      const active = new Set<string>();
      function visit(id: string, parentIndex?: number): void {
        const entry = entries.get(id);
        if (!entry) return;
        if (active.has(id)) throw new RhinoImportError("RHINO_PARENT_CYCLE", "Cyclic 3DM instance definition.");
        if (active.size >= limits.maxHierarchyDepth || objects.length >= limits.maxObjects)
          throw new RhinoImportError("RHINO_OBJECT_LIMIT", "3DM instance expansion exceeds limits.");
        const block = entry.block ? blocks.get(entry.block) : undefined;
        if (entry.block && !block) throw new RhinoImportError("RHINO_BAD_PARENT", "Missing 3DM instance definition.");
        const index = objects.push({ ...entry.object, parentIndex, name: entry.object.name || block?.name }) - 1;
        if (block) {
          active.add(id);
          for (const child of block.ids) visit(child,index);
          active.delete(id);
        }
      }
      for (const id of roots) visit(id);
      return { document: { metersPerUnit: scale[unit]!, objects, materials,
        unsupportedObjects: unsupported ? [{ type: "non-mesh geometry", count: unsupported }] : [] } };
    } finally {
      // Some embind tables shadow delete() with delete(objectId). Invoke the
      // generic handle destructor directly, releasing children before parents.
      try { for (const handle of handles.reverse()) doc.delete.call(handle); }
      finally { doc.delete(); }
    }
  } };
}
