import { CallbackLoader, progressEvent } from "./MigrationLoaders";
import { fetchBytes } from "./LoaderFetch";
import { parsePLY, parseSTL, type MeshNumericArray, type NativeMeshData, type PlyScalarProperty } from "./loaders/MeshFormatLoaders";

type Input = ArrayBuffer | string;
const linear = (v: number) => v < 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;

class Attribute {
  readonly count: number;
  constructor(readonly array: MeshNumericArray, readonly itemSize: number, readonly normalized = false) {
    this.count = array.length / itemSize;
  }
  getComponent(i: number, component: number): number {
    const value = this.array[i * this.itemSize + component]!;
    return this.normalized ? value / (2 ** (8 * this.array.BYTES_PER_ELEMENT) - 1) : value;
  }
  getX(i: number) { return this.getComponent(i, 0); }
  getY(i: number) { return this.getComponent(i, 1); }
  getZ(i: number) { return this.getComponent(i, 2); }
}

/** Attribute access for data consumers. The native arrays remain available for geometry.custom. */
class MeshView {
  readonly attributes: Record<string, Attribute> = Object.create(null);
  index: Attribute | null = null;
  groups: { start: number; count: number; materialIndex: number }[] = [];
  userData: { groupNames?: string[] } = {};
  hasColors?: boolean;
  alpha?: number;
  boundingSphere: { center: { x: number; y: number; z: number }; radius: number } | null = null;
  constructor(readonly native: NativeMeshData) {}
  getAttribute(name: string) { return this.attributes[name]; }
  hasAttribute(name: string) { return Object.hasOwn(this.attributes, name); }
  getIndex() { return this.index; }
  computeBoundingSphere() {
    const p = this.attributes.position!;
    let x = Infinity, y = Infinity, z = Infinity;
    let X = -Infinity, Y = -Infinity, Z = -Infinity;
    for (let i = 0; i < p.count; ++i) {
      x = Math.min(x, p.getX(i)); y = Math.min(y, p.getY(i)); z = Math.min(z, p.getZ(i));
      X = Math.max(X, p.getX(i)); Y = Math.max(Y, p.getY(i)); Z = Math.max(Z, p.getZ(i));
    }
    x = (x + X) / 2; y = (y + Y) / 2; z = (z + Z) / 2;
    let squared = 0;
    for (let i = 0; i < p.count; ++i) {
      squared = Math.max(squared, (p.getX(i) - x) ** 2 + (p.getY(i) - y) ** 2 + (p.getZ(i) - z) ** 2);
    }
    this.boundingSphere = { center: { x, y, z }, radius: Math.sqrt(squared) };
  }
}

abstract class MeshLoader extends CallbackLoader<MeshView> {
  abstract parse(input: Input): MeshView;
  load(path: string, onLoad?: (data: MeshView) => void, onProgress?: (event: ProgressEvent) => void, onError?: (error: unknown) => void): void {
    const { manager } = this;
    const url = manager.resolveURL(this.path + path);
    const signal = this.signal();
    manager.itemStart(url);
    void fetchBytes(url, signal, (event) => onProgress?.(progressEvent(event)),
      { ...this.requestOptions(), maxBytes: 64 * 1024 * 1024 }).then((bytes) => {
      signal.throwIfAborted();
      onLoad?.(this.parse(bytes));
    }).catch((error: unknown) => {
      try { onError?.(error); }
      finally { manager.itemError(url); }
    }).finally(() => manager.itemEnd(url));
  }
}

/** PLY point data and indexed triangle/quad geometry, with the source component widths. */
export class MigratedPLYLoader extends MeshLoader {
  parse(input: Input): MeshView {
    const mesh = parsePLY(input);
    const view = new MeshView(mesh);
    const vertex = mesh.elements.vertex!;
    const face = mesh.elements.face;
    if (face?.count) {
      const corners = face.properties.vertex_indices ?? face.properties.vertex_index;
      if (corners?.kind !== "list" || Object.keys(face.properties).length !== 1 ||
          mesh.diagnostics.some((note) => note.includes("non-fan"))) {
        throw new Error("PLY: use parsePLY for face attributes or non-fan polygons");
      }
      for (let i = 0; i < face.count; i++) {
        if (corners.offsets[i + 1]! - corners.offsets[i]! > 4) throw new Error("PLY: use parsePLY for polygons larger than a quad");
      }
      view.index = new Attribute(mesh.indices.some((i) => i >= 65535) ? mesh.indices : Uint16Array.from(mesh.indices), 1);
    }
    function read(name: string, ...channels: string[]) {
      const parts = channels.map((aliases) => aliases.split("|").map((key) => vertex.properties[key])
        .find((p): p is PlyScalarProperty => p?.kind === "scalar"));
      const first = parts[0];
      if (!first || parts.some((p) => !p)) return;
      const ArrayType = first.values.constructor as new (size: number) => MeshNumericArray;
      const data = new ArrayType(vertex.count * parts.length);
      const color = name === "color";
      const floating = data instanceof Float32Array || data instanceof Float64Array;
      if (color && !floating && !(data instanceof Uint8Array || data instanceof Uint16Array)) {
        throw new Error("PLY: use parsePLY for nonstandard integer colors");
      }
      const max = floating ? 1 : 2 ** (8 * data.BYTES_PER_ELEMENT) - 1;
      for (let i = 0; i < data.length; i++) {
        const value = parts[i % parts.length]!.values[Math.floor(i / parts.length)]!;
        data[i] = !color ? value : floating ? linear(value) : Math.round(linear(value / max) * max);
      }
      view.attributes[name] = new Attribute(data, parts.length, color && !floating);
    }
    read("position", "x", "y", "z");
    read("normal", "nx|normalx", "ny|normaly", "nz|normalz");
    read("uv", "s|u|texture_u|tx", "t|v|texture_v|ty");
    read("color", "red|diffuse_red|r|diffuse_r", "green|diffuse_green|g|diffuse_g", "blue|diffuse_blue|b|diffuse_b");
    view.computeBoundingSphere();
    return view;
  }
}

/** STL facet stream. Native normals are repaired for rendering, so retain raw normals separately. */
export class MigratedSTLLoader extends MeshLoader {
  parse(input: Input): MeshView {
    const mesh = parseSTL(input);
    const view = new MeshView(mesh);
    view.attributes.position = new Attribute(mesh.positions, 3);
    const normals = new Float32Array(mesh.positions.length);
    view.attributes.normal = new Attribute(normals, 3);
    if (mesh.format === "ascii") {
      const text = typeof input === "string" ? input : new TextDecoder().decode(input);
      const names: string[] = [];
      let offset = 0;
      for (const line of text.split(/\r?\n/)) {
        const fields = line.trim().split(/\s+/);
        if (fields[0]?.toLowerCase() === "solid") names.push(/solid\s(.+)/i.exec(line)?.[1] ?? "");
        if (fields[0]?.toLowerCase() !== "facet") continue;
        const normal = fields.slice(2).map(Number);
        for (let i = 0; i < 3; ++i) { normals.set(normal, offset); offset += 3; }
      }
      view.userData.groupNames = names;
      view.groups = mesh.groups!.map(({ start, count }, materialIndex) => ({ start, count, materialIndex }));
    } else {
      const bytes = new DataView(input as ArrayBuffer);
      let header = -1;
      for (let i = 0; i <= 70; i++) {
        if (bytes.getUint32(i) === 0x434f4c4f && bytes.getUint16(i + 4) === 0x523d) header = i + 6;
      }
      const colors = header >= 0 ? new Float32Array(normals.length) : undefined;
      if (colors) {
        view.hasColors = true;
        view.alpha = bytes.getUint8(header + 3) / 255;
        view.attributes.color = new Attribute(colors, 3);
      }
      mesh.attributes.forEach((word, facet) => {
        for (let c = 0; c < 3; c++) {
          const normal = bytes.getFloat32(84 + facet * 50 + c * 4, true);
          const color = colors ? linear(word & 0x8000 ? bytes.getUint8(header + c) / 255 : ((word >> (5 * c)) & 31) / 31) : 0;
          for (let j = 0; j < 3; j++) {
            const at = facet * 9 + j * 3 + c;
            normals[at] = normal;
            if (colors) colors[at] = color;
          }
        }
      });
    }
    return view;
  }
}
