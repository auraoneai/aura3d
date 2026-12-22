import { storedZlib } from "../../tools/formats-fixtures/stored-zlib.mjs";

/**
 * three.js r187 parity, loading step: synthetic glTF 2.0 documents for the extension checks.
 *
 * Every document here is authored in this file from the glTF 2.0 specification and the extension's own specification:
 * a few triangles, the extension JSON under test, and textures encoded on the spot. Nothing is downloaded and no
 * repository asset is read. A document is returned as `.gltf` JSON whose single buffer is an embedded base64 data URI,
 * so one request serves it.
 */
export type Rgba = readonly [number, number, number, number];

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Buffer): number {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = CRC_TABLE[(crc ^ byte) & 0xff]! ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
  const out = Buffer.alloc(body.length + 8);
  out.writeUInt32BE(data.length, 0);
  body.copy(out, 4);
  out.writeUInt32BE(crc32(body), body.length + 4);
  return out;
}

/** Encode 8-bit RGBA texels (row 0 is the top row) as a PNG file. */
export function encodePng(width: number, height: number, texels: readonly Rgba[]): Buffer {
  if (texels.length !== width * height) throw new Error(`encodePng: expected ${width * height} texels, got ${texels.length}`);
  const raw = Buffer.alloc(height * (1 + width * 4));
  for (let y = 0; y < height; y += 1) {
    // Filter type 0 (none) at the start of every scanline.
    const row = y * (1 + width * 4) + 1;
    for (let x = 0; x < width; x += 1) for (let c = 0; c < 4; c += 1) raw[row + x * 4 + c] = texels[y * width + x]![c]!;
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8; // bit depth
  header[9] = 6; // colour type RGBA
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk("IHDR", header),
    pngChunk("IDAT", storedZlib(raw)),
    pngChunk("IEND", Buffer.alloc(0))
  ]);
}

type Typed = Float32Array | Uint8Array | Int8Array | Uint16Array | Int16Array | Uint32Array;
type AccessorType = "SCALAR" | "VEC2" | "VEC3" | "VEC4" | "MAT4";

const COMPONENT_TYPE = new Map<string, number>([
  ["Int8Array", 5120], ["Uint8Array", 5121], ["Int16Array", 5122], ["Uint16Array", 5123], ["Uint32Array", 5125], ["Float32Array", 5126]
]);
const COMPONENTS: Readonly<Record<AccessorType, number>> = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };

/** Collects binary data into one buffer and hands out accessor, buffer-view and image indices for a glTF document. */
export class GltfBuilder {
  private readonly chunks: Buffer[] = [];
  private length = 0;
  readonly bufferViews: Record<string, unknown>[] = [];
  readonly accessors: Record<string, unknown>[] = [];
  readonly images: Record<string, unknown>[] = [];

  private view(bytes: Buffer, extra: Record<string, unknown> = {}): number {
    const byteOffset = this.length;
    this.chunks.push(bytes);
    this.length += bytes.length;
    // Every view starts on a 4-byte boundary, which satisfies the alignment rule of every component type.
    const padding = (4 - (this.length % 4)) % 4;
    if (padding) { this.chunks.push(Buffer.alloc(padding)); this.length += padding; }
    this.bufferViews.push({ buffer: 0, byteOffset, byteLength: bytes.length, ...extra });
    return this.bufferViews.length - 1;
  }

  /**
   * Add one accessor. `minMax` writes the bounds the specification requires for POSITION and animation input.
   * `byteStride` pads every element to that many bytes and records it on the buffer view: glTF requires each vertex
   * attribute element to start on a 4-byte boundary, so byte and short vectors need it.
   */
  accessor(data: Typed, type: AccessorType, options: { readonly normalized?: boolean; readonly minMax?: boolean; readonly byteStride?: number } = {}): number {
    const componentType = COMPONENT_TYPE.get(data.constructor.name);
    if (componentType === undefined) throw new Error(`GltfBuilder: unsupported array ${data.constructor.name}`);
    const width = COMPONENTS[type];
    const count = data.length / width;
    if (!Number.isInteger(count)) throw new Error(`GltfBuilder: ${data.length} values do not fill ${type}`);
    const source = Buffer.from(data.buffer, data.byteOffset, data.byteLength);
    const elementBytes = width * data.BYTES_PER_ELEMENT;
    let view: number;
    if (options.byteStride !== undefined) {
      if (options.byteStride < elementBytes || options.byteStride % 4 !== 0) throw new Error(`GltfBuilder: byteStride ${options.byteStride} cannot hold a ${elementBytes}-byte element`);
      const padded = Buffer.alloc(count * options.byteStride);
      for (let index = 0; index < count; index += 1) source.copy(padded, index * options.byteStride, index * elementBytes, (index + 1) * elementBytes);
      view = this.view(padded, { byteStride: options.byteStride });
    } else {
      view = this.view(source);
    }
    const bounds: { min?: number[]; max?: number[] } = {};
    if (options.minMax) {
      bounds.min = Array.from({ length: width }, (_, c) => Math.min(...Array.from({ length: count }, (__, i) => data[i * width + c]!)));
      bounds.max = Array.from({ length: width }, (_, c) => Math.max(...Array.from({ length: count }, (__, i) => data[i * width + c]!)));
    }
    this.accessors.push({ bufferView: view, componentType, count, type, ...(options.normalized ? { normalized: true } : {}), ...bounds });
    return this.accessors.length - 1;
  }

  /** Add an image stored in the buffer. Returns the image index. */
  image(bytes: Buffer, mimeType: string): number {
    this.images.push({ bufferView: this.view(bytes), mimeType });
    return this.images.length - 1;
  }

  /** Finish the document: `json` supplies everything except buffers, buffer views, accessors and images. */
  build(json: Record<string, unknown>): Buffer {
    const buffer = Buffer.concat(this.chunks);
    return Buffer.from(JSON.stringify({
      asset: { version: "2.0", generator: "Aura3D parity loading test (synthetic)" },
      scene: 0,
      ...json,
      buffers: [{ byteLength: buffer.length, uri: `data:application/octet-stream;base64,${buffer.toString("base64")}` }],
      bufferViews: this.bufferViews,
      accessors: this.accessors,
      ...(this.images.length ? { images: this.images } : {})
    }));
  }
}

/** Sampler that reads texels exactly: nearest filtering, repeat wrapping (glTF constants 9728 and 10497). */
export const NEAREST_REPEAT = { magFilter: 9728, minFilter: 9728, wrapS: 10497, wrapT: 10497 } as const;

export const RED: Rgba = [255, 0, 0, 255];
export const GREEN: Rgba = [0, 255, 0, 255];
export const BLUE: Rgba = [0, 0, 255, 255];
export const YELLOW: Rgba = [255, 255, 0, 255];
export const WHITE: Rgba = [255, 255, 255, 255];
export const BLACK: Rgba = [0, 0, 0, 255];

export const MAGENTA: Rgba = [255, 0, 255, 255];

/**
 * A 16 x 16 image, one colour per 8 x 8 quadrant: top-left red, top-right green, bottom-left blue, bottom-right
 * yellow. The quads below map it upright, so an untransformed quad shows the same four quadrants on screen. Each
 * quadrant is 8 texels wide, so a sample at a quadrant centre is one pure colour under any texture filter.
 */
export function quadrantPng(): Buffer {
  const texels: Rgba[] = [];
  for (let y = 0; y < 16; y += 1) for (let x = 0; x < 16; x += 1) texels.push(y < 8 ? (x < 8 ? RED : GREEN) : (x < 8 ? BLUE : YELLOW));
  return encodePng(16, 16, texels);
}

/** A 4 x 4 image of one colour. */
export function solidPng(color: Rgba): Buffer {
  return encodePng(4, 4, Array.from({ length: 16 }, () => color));
}

/**
 * The quadrant image as lossless WebP (62 bytes) and lossless AVIF (323 bytes). Both were encoded once from
 * `quadrantPng()` with ffmpeg (`-c:v libwebp -lossless 1`; `-c:v libaom-av1 -crf 0 -pix_fmt gbrp -still-picture 1`) and
 * decode back to exactly the four quadrant colours. They are inlined because the repository has no WebP or AVIF encoder.
 */
export const QUADRANT_WEBP_BASE64 = "UklGRjYAAABXRUJQVlA4TCoAAAAvD8ADAB8gEEjaH3qN+RcQFPk/2vwHXySAMNtokpOc5L3PIKL/sekH9QE=";
export const QUADRANT_AVIF_BASE64 = "AAAAIGZ0eXBhdmlmAAAAAGF2aWZtaWYxbWlhZk1BMUEAAAD5bWV0YQAAAAAAAAAvaGRscgAAAAAAAAAAcGljdAAAAAAAAAAAAAAAAFBpY3R1cmVIYW5kbGVyAAAAAA5waXRtAAAAAAABAAAAHmlsb2MAAAAARAAAAQABAAAAAQAAASEAAAAiAAAAKGlpbmYAAAAAAAEAAAAaaW5mZQIAAAAAAQAAYXYwMUNvbG9yAAAAAGppcHJwAAAAS2lwY28AAAAUaXNwZQAAAAAAAAAQAAAAEAAAABBwaXhpAAAAAAMICAgAAAAMYXYxQ4EgAAAAAAATY29scm5jbHgAAgACAACAAAAAF2lwbWEAAAAAAAAAAQABBAECgwQAAAAqbWRhdAoIOAz/20BDQAgyFkQAAIbDQ3pyoE8F6SnGeiBjbkWUp8g=";

export interface QuadOptions {
  /** Half extent of the quad in x and y. */
  readonly half?: number;
  /** Second UV set (TEXCOORD_1), in the same vertex order as the first. */
  readonly uv1?: readonly number[];
  /** Third and fourth UV sets (TEXCOORD_2, TEXCOORD_3). */
  readonly uv2?: readonly number[];
  readonly uv3?: readonly number[];
  /**
   * Bind the quad to one joint (weight 1) that sits `SKIN_SHIFT` to the right of its bind pose, so a mesh that is
   * really skinned is drawn that far to the right and one that ignores its skin stays centred.
   */
  readonly skinned?: boolean;
}

/** World-space x translation of the joint of a `skinned` quad. */
export const SKIN_SHIFT = 0.5;

/** Vertex order: bottom-left, bottom-right, top-right, top-left. UV (0, 0) is the top-left of the image, as glTF defines it. */
export const QUAD_UV: readonly number[] = [0, 1, 1, 1, 1, 0, 0, 0];
/** `QUAD_UV` mirrored left to right: a texture read through this set shows its left and right halves swapped. */
export const QUAD_UV_MIRRORED: readonly number[] = [1, 1, 0, 1, 0, 0, 1, 0];
/** `QUAD_UV` mirrored top to bottom. */
export const QUAD_UV_FLIPPED: readonly number[] = [0, 0, 1, 0, 1, 1, 0, 1];

/** Add a camera-facing quad in the z = 0 plane, with normals facing +z, and return its primitive attributes and index accessor. */
export function addQuad(builder: GltfBuilder, options: QuadOptions = {}): { readonly attributes: Record<string, number>; readonly indices: number } {
  const h = options.half ?? 1;
  const attributes: Record<string, number> = {
    POSITION: builder.accessor(new Float32Array([-h, -h, 0, h, -h, 0, h, h, 0, -h, h, 0]), "VEC3", { minMax: true }),
    NORMAL: builder.accessor(new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1]), "VEC3"),
    TEXCOORD_0: builder.accessor(new Float32Array(QUAD_UV), "VEC2")
  };
  if (options.uv1) attributes.TEXCOORD_1 = builder.accessor(new Float32Array(options.uv1), "VEC2");
  if (options.uv2) attributes.TEXCOORD_2 = builder.accessor(new Float32Array(options.uv2), "VEC2");
  if (options.uv3) attributes.TEXCOORD_3 = builder.accessor(new Float32Array(options.uv3), "VEC2");
  if (options.skinned) {
    attributes.JOINTS_0 = builder.accessor(new Uint8Array(16), "VEC4");
    attributes.WEIGHTS_0 = builder.accessor(new Float32Array([1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0]), "VEC4");
  }
  return { attributes, indices: builder.accessor(new Uint16Array([0, 1, 2, 0, 2, 3]), "SCALAR") };
}

/** Scene, node and skin entries for one quad mesh: a plain node, or a skinned node plus its translated joint. */
function quadScene(builder: GltfBuilder, skinned: boolean | undefined): Record<string, unknown> {
  if (!skinned) return { scenes: [{ nodes: [0] }], nodes: [{ name: "Quad", mesh: 0 }] };
  const identity = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
  return {
    scenes: [{ nodes: [0, 1] }],
    nodes: [{ name: "Quad", mesh: 0, skin: 0 }, { name: "Joint", translation: [SKIN_SHIFT, 0, 0] }],
    skins: [{ name: "QuadSkin", joints: [1], inverseBindMatrices: builder.accessor(identity, "MAT4") }]
  };
}

const UNLIT = { KHR_materials_unlit: {} } as const;

export interface TexturedQuadOptions {
  /** `"unlit"`: the image is the base colour of a `KHR_materials_unlit` material. `"emissive"`: it is the emissive map of a black PBR material. */
  readonly slot: "unlit" | "emissive";
  /** Extra fields of the texture info: `texCoord`, or `extensions.KHR_texture_transform`. */
  readonly info?: Record<string, unknown>;
  readonly quad?: QuadOptions;
  /** `"emissive"` only: the emissive factor (default 1, 1, 1) and a `KHR_materials_emissive_strength` value. */
  readonly emissiveFactor?: readonly [number, number, number];
  readonly emissiveStrength?: number;
  /** A second encoding of the image, referenced through a texture extension; the plain source is then solid magenta. */
  readonly alternate?: { readonly extension: "EXT_texture_webp" | "EXT_texture_avif"; readonly bytes: Buffer; readonly mimeType: string };
}

/** One quad showing the quadrant image. */
export function texturedQuad(options: TexturedQuadOptions): Buffer {
  const builder = new GltfBuilder();
  const { attributes, indices } = addQuad(builder, options.quad);
  // With an alternate encoding, a loader that ignores the extension draws magenta instead of the quadrants.
  builder.image(options.alternate ? solidPng(MAGENTA) : quadrantPng(), "image/png");
  if (options.alternate) builder.image(options.alternate.bytes, options.alternate.mimeType);
  const info = { index: 0, ...(options.info ?? {}) };
  const used = [
    ...(options.slot === "unlit" ? ["KHR_materials_unlit"] : []),
    ...(JSON.stringify(info).includes("KHR_texture_transform") ? ["KHR_texture_transform"] : []),
    ...(options.emissiveStrength !== undefined ? ["KHR_materials_emissive_strength"] : []),
    ...(options.alternate ? [options.alternate.extension] : [])
  ];
  return builder.build({
    ...(used.length ? { extensionsUsed: used } : {}),
    ...quadScene(builder, options.quad?.skinned),
    meshes: [{ name: "QuadMesh", primitives: [{ attributes, indices, material: 0 }] }],
    materials: [options.slot === "unlit"
      ? { name: "Textured", pbrMetallicRoughness: { baseColorTexture: info }, extensions: UNLIT }
      : {
          name: "Textured",
          pbrMetallicRoughness: { baseColorFactor: [0, 0, 0, 1], metallicFactor: 0, roughnessFactor: 1 },
          emissiveFactor: options.emissiveFactor ?? [1, 1, 1],
          emissiveTexture: info,
          ...(options.emissiveStrength !== undefined ? { extensions: { KHR_materials_emissive_strength: { emissiveStrength: options.emissiveStrength } } } : {})
        }],
    textures: [options.alternate ? { sampler: 0, source: 0, extensions: { [options.alternate.extension]: { source: 1 } } } : { sampler: 0, source: 0 }],
    samplers: [NEAREST_REPEAT]
  });
}

/** One quad with a single untextured material. `used` lists the extensions the material needs declared. */
export function materialQuad(material: Record<string, unknown>, used: readonly string[] = [], quad: QuadOptions = {}): Buffer {
  const builder = new GltfBuilder();
  const { attributes, indices } = addQuad(builder, quad);
  return builder.build({
    ...(used.length ? { extensionsUsed: used } : {}),
    ...quadScene(builder, quad.skinned),
    meshes: [{ name: "QuadMesh", primitives: [{ attributes, indices, material: 0 }] }],
    materials: [{ name: "Surface", ...material }]
  });
}

/**
 * A UV sphere of radius 1 at the origin with one untextured material: 48 segments around, 24 from pole to pole, with
 * normals and texture coordinates (u around, v from the top pole down). `used` lists the extensions the material needs.
 */
export function materialSphere(material: Record<string, unknown>, used: readonly string[] = []): Buffer {
  const around = 48;
  const down = 24;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  for (let row = 0; row <= down; row += 1) {
    const polar = (row / down) * Math.PI;
    for (let column = 0; column <= around; column += 1) {
      const azimuth = (column / around) * 2 * Math.PI;
      positions.push(Math.sin(polar) * Math.sin(azimuth), Math.cos(polar), Math.sin(polar) * Math.cos(azimuth));
      uvs.push(column / around, row / down);
    }
  }
  for (let row = 0; row < down; row += 1) for (let column = 0; column < around; column += 1) {
    const a = row * (around + 1) + column;
    const b = a + around + 1;
    indices.push(a, b, a + 1, a + 1, b, b + 1);
  }
  const builder = new GltfBuilder();
  // On a unit sphere at the origin the normal of a vertex is its position.
  const attributes = {
    POSITION: builder.accessor(new Float32Array(positions), "VEC3", { minMax: true }),
    NORMAL: builder.accessor(new Float32Array(positions), "VEC3"),
    TEXCOORD_0: builder.accessor(new Float32Array(uvs), "VEC2")
  };
  return builder.build({
    ...(used.length ? { extensionsUsed: used } : {}),
    scenes: [{ nodes: [0] }],
    nodes: [{ name: "Ball", mesh: 0 }],
    meshes: [{ name: "BallMesh", primitives: [{ attributes, indices: builder.accessor(new Uint16Array(indices), "SCALAR"), material: 0 }] }],
    materials: [{ name: "Surface", ...material }]
  });
}

/** An unlit material of one colour (linear RGBA factors). */
export function unlitColor(color: readonly number[]): Record<string, unknown> {
  return { pbrMetallicRoughness: { baseColorFactor: color }, extensions: UNLIT };
}

/**
 * `KHR_mesh_quantization`: the textured quad with SHORT positions in -1000..1000 (scaled back by the node), normalized
 * BYTE normals and normalized UNSIGNED_BYTE texture coordinates. The extension is listed as required, as its
 * specification demands.
 */
export function quantizedQuad(): Buffer {
  const builder = new GltfBuilder();
  const attributes = {
    POSITION: builder.accessor(new Int16Array([-1000, -1000, 0, 1000, -1000, 0, 1000, 1000, 0, -1000, 1000, 0]), "VEC3", { minMax: true, byteStride: 8 }),
    NORMAL: builder.accessor(new Int8Array([0, 0, 127, 0, 0, 127, 0, 0, 127, 0, 0, 127]), "VEC3", { normalized: true, byteStride: 4 }),
    TEXCOORD_0: builder.accessor(new Uint8Array(QUAD_UV.map((value) => value * 255)), "VEC2", { normalized: true, byteStride: 4 })
  };
  const indices = builder.accessor(new Uint16Array([0, 1, 2, 0, 2, 3]), "SCALAR");
  builder.image(quadrantPng(), "image/png");
  return builder.build({
    extensionsUsed: ["KHR_mesh_quantization", "KHR_materials_unlit"],
    extensionsRequired: ["KHR_mesh_quantization"],
    scenes: [{ nodes: [0] }],
    nodes: [{ name: "Quad", mesh: 0, scale: [0.001, 0.001, 0.001] }],
    meshes: [{ name: "QuadMesh", primitives: [{ attributes, indices, material: 0 }] }],
    materials: [{ name: "Textured", pbrMetallicRoughness: { baseColorTexture: { index: 0 } }, extensions: UNLIT }],
    textures: [{ sampler: 0, source: 0 }],
    samplers: [NEAREST_REPEAT]
  });
}

/**
 * `EXT_mesh_gpu_instancing`: one white unlit tile (half extent 0.3) drawn four times.
 * Instance 0 at (-1, 1); instance 1 at (1, 1) scaled 1.5; instance 2 at (-1, -1) rotated 45 degrees about z;
 * instance 3 at (1, -1) scaled 0.5. With `colors`, `_COLOR_0` tints them red, green, blue and yellow.
 * `material` replaces the white unlit material (and the unlit extension is then not declared).
 */
export function instancedTiles(colors: boolean, material?: { readonly definition: Record<string, unknown>; readonly used: readonly string[] }): Buffer {
  const builder = new GltfBuilder();
  const { attributes, indices } = addQuad(builder, { half: 0.3 });
  const eighth = Math.PI / 8;
  const instancing: Record<string, number> = {
    TRANSLATION: builder.accessor(new Float32Array([-1, 1, 0, 1, 1, 0, -1, -1, 0, 1, -1, 0]), "VEC3"),
    ROTATION: builder.accessor(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0, 0, Math.sin(eighth), Math.cos(eighth), 0, 0, 0, 1]), "VEC4"),
    SCALE: builder.accessor(new Float32Array([1, 1, 1, 1.5, 1.5, 1, 1, 1, 1, 0.5, 0.5, 1]), "VEC3")
  };
  if (colors) instancing._COLOR_0 = builder.accessor(new Float32Array([1, 0, 0, 0, 1, 0, 0, 0, 1, 1, 1, 0]), "VEC3");
  return builder.build({
    extensionsUsed: ["EXT_mesh_gpu_instancing", ...(material ? material.used : ["KHR_materials_unlit"])],
    extensionsRequired: ["EXT_mesh_gpu_instancing"],
    scenes: [{ nodes: [0] }],
    nodes: [{ name: "Field", mesh: 0, extensions: { EXT_mesh_gpu_instancing: { attributes: instancing } } }],
    meshes: [{ name: "Tile", primitives: [{ attributes, indices, material: 0 }] }],
    materials: [material ? { name: "Surface", ...material.definition } : { name: "White", ...unlitColor([1, 1, 1, 1]) }]
  });
}

/**
 * `EXT_mesh_gpu_instancing` with more instances than one uniform batch holds: a 15 x 10 grid of 150 tiles (half extent
 * 0.04) spaced 0.12 apart and centred on the origin, coloured by `_COLOR_0`: red in even columns, green in odd ones.
 */
export const GRID = { columns: 15, rows: 10, spacing: 0.12, half: 0.04 } as const;
export function instancedGrid(): Buffer {
  const builder = new GltfBuilder();
  const { attributes, indices } = addQuad(builder, { half: GRID.half });
  const count = GRID.columns * GRID.rows;
  const translations = new Float32Array(count * 3);
  const colors = new Float32Array(count * 3);
  for (let row = 0; row < GRID.rows; row += 1) for (let column = 0; column < GRID.columns; column += 1) {
    const index = row * GRID.columns + column;
    translations.set([(column - (GRID.columns - 1) / 2) * GRID.spacing, (row - (GRID.rows - 1) / 2) * GRID.spacing, 0], index * 3);
    colors.set(column % 2 === 0 ? [1, 0, 0] : [0, 1, 0], index * 3);
  }
  const instancing: Record<string, number> = {
    TRANSLATION: builder.accessor(translations, "VEC3"),
    _COLOR_0: builder.accessor(colors, "VEC3")
  };
  return builder.build({
    extensionsUsed: ["EXT_mesh_gpu_instancing", "KHR_materials_unlit"],
    extensionsRequired: ["EXT_mesh_gpu_instancing"],
    scenes: [{ nodes: [0] }],
    nodes: [{ name: "Grid", mesh: 0, extensions: { EXT_mesh_gpu_instancing: { attributes: instancing } } }],
    meshes: [{ name: "Tile", primitives: [{ attributes, indices, material: 0 }] }],
    materials: [{ name: "White", ...unlitColor([1, 1, 1, 1]) }]
  });
}

/** `KHR_materials_variants`: a red quad with two variants, `"green"` and `"blue"`, each mapped to its own material. */
export function variantQuad(): Buffer {
  const builder = new GltfBuilder();
  const { attributes, indices } = addQuad(builder);
  return builder.build({
    extensionsUsed: ["KHR_materials_variants", "KHR_materials_unlit"],
    extensions: { KHR_materials_variants: { variants: [{ name: "green" }, { name: "blue" }] } },
    scenes: [{ nodes: [0] }],
    nodes: [{ name: "Quad", mesh: 0 }],
    meshes: [{ name: "QuadMesh", primitives: [{
      attributes, indices, material: 0,
      extensions: { KHR_materials_variants: { mappings: [{ material: 1, variants: [0] }, { material: 2, variants: [1] }] } }
    }] }],
    materials: [
      { name: "Red", ...unlitColor([1, 0, 0, 1]) },
      { name: "Green", ...unlitColor([0, 1, 0, 1]) },
      { name: "Blue", ...unlitColor([0, 0, 1, 1]) }
    ]
  });
}

/**
 * `KHR_animation_pointer`: a black quad whose emissive strength is animated by the clip `"glow"` from 0.25 at 0 s to 3
 * at 1 s, through the JSON pointer `/materials/0/extensions/KHR_materials_emissive_strength/emissiveStrength`.
 * The emissive factor is (0.2, 0.1, 0.05), so the two ends differ by a factor of 12 in linear light.
 */
export function pointerAnimatedQuad(): Buffer {
  const builder = new GltfBuilder();
  const { attributes, indices } = addQuad(builder);
  const input = builder.accessor(new Float32Array([0, 1]), "SCALAR", { minMax: true });
  const output = builder.accessor(new Float32Array([0.25, 3]), "SCALAR");
  return builder.build({
    extensionsUsed: ["KHR_animation_pointer", "KHR_materials_emissive_strength"],
    scenes: [{ nodes: [0] }],
    nodes: [{ name: "Quad", mesh: 0 }],
    meshes: [{ name: "QuadMesh", primitives: [{ attributes, indices, material: 0 }] }],
    materials: [{
      name: "Glow",
      pbrMetallicRoughness: { baseColorFactor: [0, 0, 0, 1], metallicFactor: 0, roughnessFactor: 1 },
      emissiveFactor: [0.2, 0.1, 0.05],
      extensions: { KHR_materials_emissive_strength: { emissiveStrength: 1 } }
    }],
    animations: [{
      name: "glow",
      samplers: [{ input, output, interpolation: "LINEAR" }],
      channels: [{ sampler: 0, target: { path: "pointer", extensions: { KHR_animation_pointer: { pointer: "/materials/0/extensions/KHR_materials_emissive_strength/emissiveStrength" } } } }]
    }]
  });
}

/**
 * `KHR_lights_punctual`: a white matte quad (base colour 1, metallic 0, roughness 1) and one light on its own node.
 * `light` is the extension's light definition; `node` places the light node (it shines down its local -z axis).
 */
export function litQuad(light: Record<string, unknown>, node: Record<string, unknown> = {}): Buffer {
  const builder = new GltfBuilder();
  const { attributes, indices } = addQuad(builder);
  return builder.build({
    extensionsUsed: ["KHR_lights_punctual"],
    extensions: { KHR_lights_punctual: { lights: [{ name: "Lamp", ...light }] } },
    scenes: [{ nodes: [0, 1] }],
    nodes: [{ name: "Quad", mesh: 0 }, { name: "LampNode", extensions: { KHR_lights_punctual: { light: 0 } }, ...node }],
    meshes: [{ name: "QuadMesh", primitives: [{ attributes, indices, material: 0 }] }],
    materials: [{ name: "Matte", pbrMetallicRoughness: { baseColorFactor: [1, 1, 1, 1], metallicFactor: 0, roughnessFactor: 1 } }]
  });
}

/**
 * One sphere per physical material extension, next to the same material without it.
 * `dark` is a near-black dielectric (so a specular or sheen term is easy to see), `metal` a light grey metal.
 */
function lobeDocuments(): Record<string, Buffer> {
  const dark = (roughnessFactor: number) => ({ baseColorFactor: [0.02, 0.02, 0.02, 1], metallicFactor: 0, roughnessFactor });
  const metal = (roughnessFactor: number) => ({ baseColorFactor: [0.8, 0.8, 0.8, 1], metallicFactor: 1, roughnessFactor });
  const sphere = (pbr: Record<string, unknown>, extensions?: Record<string, unknown>) =>
    materialSphere({ pbrMetallicRoughness: pbr, ...(extensions ? { extensions } : {}) }, Object.keys(extensions ?? {}));
  return {
    "lobe-rough": sphere(dark(0.9)),
    "lobe-clearcoat": sphere(dark(0.9), { KHR_materials_clearcoat: { clearcoatFactor: 1, clearcoatRoughnessFactor: 0.05 } }),
    "lobe-sheen": sphere(dark(0.9), { KHR_materials_sheen: { sheenColorFactor: [1, 0, 0], sheenRoughnessFactor: 0.5 } }),
    "lobe-gloss": sphere(dark(0.25)),
    "lobe-specular-off": sphere(dark(0.25), { KHR_materials_specular: { specularFactor: 0 } }),
    "lobe-specular-red": sphere(dark(0.25), { KHR_materials_specular: { specularColorFactor: [1, 0, 0] } }),
    "lobe-ior-1": sphere(dark(0.25), { KHR_materials_ior: { ior: 1 } }),
    "lobe-ior-high": sphere(dark(0.25), { KHR_materials_ior: { ior: 2.5 } }),
    "lobe-metal": sphere(metal(0.3)),
    "lobe-iridescence": sphere(metal(0.3), { KHR_materials_iridescence: { iridescenceFactor: 1, iridescenceIor: 1.8, iridescenceThicknessMinimum: 400, iridescenceThicknessMaximum: 400 } }),
    "lobe-metal-satin": sphere(metal(0.35)),
    "lobe-anisotropy-0": sphere(metal(0.35), { KHR_materials_anisotropy: { anisotropyStrength: 1, anisotropyRotation: 0 } }),
    "lobe-anisotropy-90": sphere(metal(0.35), { KHR_materials_anisotropy: { anisotropyStrength: 1, anisotropyRotation: Math.PI / 2 } })
  };
}

/** Every synthetic document of the extension spec, by the file name the spec serves it under. */
export function extensionDocuments(): Readonly<Record<string, Buffer>> {
  const transform = (value: Record<string, unknown>) => ({ extensions: { KHR_texture_transform: value } });
  const black = { baseColorFactor: [0, 0, 0, 1], metallicFactor: 0, roughnessFactor: 1 };
  return {
    "plain": texturedQuad({ slot: "unlit" }),
    "transform-offset": texturedQuad({ slot: "unlit", info: transform({ offset: [0.5, 0] }) }),
    "transform-scale": texturedQuad({ slot: "unlit", info: transform({ scale: [2, 2] }) }),
    "transform-rotation": texturedQuad({ slot: "unlit", info: transform({ rotation: Math.PI / 2, offset: [0, 1] }) }),
    "transform-emissive-offset": texturedQuad({ slot: "emissive", info: transform({ offset: [0.5, 0] }) }),
    "transform-texcoord": texturedQuad({ slot: "emissive", info: transform({ texCoord: 1 }), quad: { uv1: QUAD_UV_MIRRORED } }),
    "emissive-plain": texturedQuad({ slot: "emissive" }),
    "uv-set-1": texturedQuad({ slot: "emissive", info: { texCoord: 1 }, quad: { uv1: QUAD_UV_MIRRORED } }),
    "uv-set-2": texturedQuad({ slot: "emissive", info: { texCoord: 2 }, quad: { uv1: QUAD_UV_FLIPPED, uv2: QUAD_UV_MIRRORED } }),
    "uv-set-3": texturedQuad({ slot: "emissive", info: { texCoord: 3 }, quad: { uv1: QUAD_UV_FLIPPED, uv2: QUAD_UV_FLIPPED, uv3: QUAD_UV_MIRRORED } }),
    "unlit-uv-set-1": texturedQuad({ slot: "unlit", info: { texCoord: 1 }, quad: { uv1: QUAD_UV_MIRRORED } }),
    "unlit-transform-texcoord": texturedQuad({ slot: "unlit", info: transform({ texCoord: 1 }), quad: { uv1: QUAD_UV_MIRRORED } }),
    "emissive-strength-1": materialQuad({ pbrMetallicRoughness: black, emissiveFactor: [0.2, 0.1, 0.05] }),
    "emissive-strength-4": materialQuad({ pbrMetallicRoughness: black, emissiveFactor: [0.2, 0.1, 0.05], extensions: { KHR_materials_emissive_strength: { emissiveStrength: 4 } } }, ["KHR_materials_emissive_strength"]),
    "emissive-none": materialQuad({ pbrMetallicRoughness: black }),
    "emissive-map-strength-1": texturedQuad({ slot: "emissive", emissiveFactor: [0.2, 0.2, 0.2] }),
    "emissive-map-strength-4": texturedQuad({ slot: "emissive", emissiveFactor: [0.2, 0.2, 0.2], emissiveStrength: 4 }),
    "unlit-colour": materialQuad(unlitColor([0.5, 0.25, 0.125, 1]), ["KHR_materials_unlit"]),
    "lit-colour": materialQuad({ pbrMetallicRoughness: { baseColorFactor: [0.5, 0.25, 0.125, 1], metallicFactor: 0, roughnessFactor: 1 } }),
    "quantized": quantizedQuad(),
    "instanced": instancedTiles(false),
    "instanced-colour": instancedTiles(true),
    "instanced-grid": instancedGrid(),
    "instanced-emissive-strength-4": instancedTiles(false, {
      definition: { pbrMetallicRoughness: black, emissiveFactor: [0.2, 0.1, 0.05], extensions: { KHR_materials_emissive_strength: { emissiveStrength: 4 } } },
      used: ["KHR_materials_emissive_strength"]
    }),
    "skinned-unlit": texturedQuad({ slot: "unlit", quad: { skinned: true } }),
    "skinned-unlit-colour": materialQuad(unlitColor([0.5, 0.25, 0.125, 1]), ["KHR_materials_unlit"], { skinned: true }),
    "skinned-transform-texcoord": texturedQuad({ slot: "emissive", info: transform({ texCoord: 1 }), quad: { uv1: QUAD_UV_MIRRORED, skinned: true } }),
    "skinned-unlit-transform-texcoord": texturedQuad({ slot: "unlit", info: transform({ texCoord: 1 }), quad: { uv1: QUAD_UV_MIRRORED, skinned: true } }),
    "skinned-emissive-offset": texturedQuad({ slot: "emissive", info: transform({ offset: [0.5, 0] }), quad: { skinned: true } }),
    "skinned-emissive-strength-4": materialQuad({ pbrMetallicRoughness: black, emissiveFactor: [0.2, 0.1, 0.05], extensions: { KHR_materials_emissive_strength: { emissiveStrength: 4 } } }, ["KHR_materials_emissive_strength"], { skinned: true }),
    "variants": variantQuad(),
    "webp": texturedQuad({ slot: "unlit", alternate: { extension: "EXT_texture_webp", bytes: Buffer.from(QUADRANT_WEBP_BASE64, "base64"), mimeType: "image/webp" } }),
    "avif": texturedQuad({ slot: "unlit", alternate: { extension: "EXT_texture_avif", bytes: Buffer.from(QUADRANT_AVIF_BASE64, "base64"), mimeType: "image/avif" } }),
    "pointer": pointerAnimatedQuad(),
    // Directional light of 0.5 irradiance, straight at the quad, tinted (1, 0.5, 0.25).
    "light-directional": litQuad({ type: "directional", intensity: 0.5, color: [1, 0.5, 0.25] }, { translation: [0, 0, 3] }),
    // The same light turned 60 degrees about y: the quad receives cos(60) = half as much.
    "light-directional-tilted": litQuad({ type: "directional", intensity: 0.5, color: [1, 0.5, 0.25] },
      { translation: [0, 0, 3], rotation: [0, Math.sin(Math.PI / 6), 0, Math.cos(Math.PI / 6)] }),
    // Point lights with no range (infinite, by the specification): 2 units away, and 4 units away with 4 times the
    // intensity. Both put intensity / distance squared = 0.5 on the centre of the quad.
    "light-point-near": litQuad({ type: "point", intensity: 2 }, { translation: [0, 0, 2] }),
    "light-point-far": litQuad({ type: "point", intensity: 8 }, { translation: [0, 0, 4] }),
    // 20 units away, twice the default bound of 10 that scene lights use: an infinite range still reaches the quad.
    "light-point-distant": litQuad({ type: "point", intensity: 200 }, { translation: [0, 0, 20] }),
    // A range of 1.5 with the light 2 units away: nothing reaches the quad.
    "light-point-short-range": litQuad({ type: "point", intensity: 2, range: 1.5 }, { translation: [0, 0, 2] }),
    // A spot 2 units away with a 0.3 radian cone: it lights a disc of radius 2 tan(0.3) = 0.62 at the quad's centre.
    "light-spot": litQuad({ type: "spot", intensity: 2, spot: { innerConeAngle: 0.25, outerConeAngle: 0.3 } }, { translation: [0, 0, 2] }),
    "light-none": litQuad({ type: "directional", intensity: 0 }, { translation: [0, 0, 3] }),
    ...lobeDocuments()
  };
}
