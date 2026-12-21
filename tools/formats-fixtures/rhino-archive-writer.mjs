/**
 * Minimal openNURBS (3DM version 80) archive writer used to author fixtures that rhino3dm cannot write:
 * embedded bitmaps, typed material texture slots, text annotations and linear dimensions. Independently
 * written from the openNURBS chunk layout (opennurbs_archive.cpp, opennurbs_material.cpp, opennurbs_bitmap.cpp,
 * opennurbs_annotationbase.cpp, opennurbs_dimension.cpp, opennurbs_dimensionstyle.cpp). CC0.
 */
import { deflateSync } from "node:zlib";

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
export const crc32 = (buf) => { let c = 0xffffffff; for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
export const u32 = (v) => { const b = Buffer.alloc(4); b.writeUInt32LE(v >>> 0); return b; };
export const i32 = (v) => { const b = Buffer.alloc(4); b.writeInt32LE(v); return b; };
export const i64 = (v) => { const b = Buffer.alloc(8); b.writeBigInt64LE(BigInt(v)); return b; };
export const f64 = (...v) => Buffer.concat(v.map((x) => { const b = Buffer.alloc(8); b.writeDoubleLE(x); return b; }));
export const f32 = (...v) => Buffer.concat(v.map((x) => { const b = Buffer.alloc(4); b.writeFloatLE(x); return b; }));
export const byte = (v) => Buffer.of(v);
/** A long chunk; typecodes with the CRC bit carry a trailing CRC32 of their content. */
export const long = (typecode, content) => {
  const body = typecode & 0x8000 ? Buffer.concat([content, u32(crc32(content))]) : content;
  return Buffer.concat([u32(typecode), i64(body.length), body]);
};
export const short = (typecode, value) => Buffer.concat([u32(typecode), i64(value)]);
export const anon = (major, minor, content) => long(0x40008000, Buffer.concat([i32(major), i32(minor), content]));
export const wstr = (s) => s ? Buffer.concat([u32(s.length + 1), Buffer.from(s + "\0", "utf16le")]) : u32(0);
/** A deterministic uuid whose first field is `n`. */
export const uuid = (n) => Buffer.concat([u32(n), Buffer.alloc(12)]);
export const uuidText = (n) => `${n.toString(16).padStart(8, "0")}-0000-0000-0000-000000000000`;
export const object = (classId, data) => {
  const hex = classId.replaceAll("-", "");
  const id = Buffer.concat([u32(parseInt(hex.slice(0, 8), 16)), Buffer.from([...Buffer.from(hex.slice(8, 12), "hex")].reverse()), Buffer.from([...Buffer.from(hex.slice(12, 16), "hex")].reverse()), Buffer.from(hex.slice(16), "hex")]);
  return long(0x00027ffa, Buffer.concat([long(0x0002fffb, id), long(0x0002fffc, data), short(0x80027fff, 0)]));
};
export const compressed = (data, zlib = true) => data.length
  ? Buffer.concat([u32(data.length), u32(crc32(data)), byte(zlib ? 1 : 0), zlib ? long(0x40008000, deflateSync(data)) : data])
  : u32(0);
export const table = (typecode, records) => long(typecode, Buffer.concat([...records, short(0xffffffff, 0)]));
export const plane = (origin = [0, 0, 0], x = [1, 0, 0], y = [0, 1, 0], z = [0, 0, 1]) => f64(...origin, ...x, ...y, ...z, z[0], z[1], z[2], -(z[0] * origin[0] + z[1] * origin[1] + z[2] * origin[2]));

/** ON_Mesh chunk version 3.8 with compressed vertex, normal, texture-coordinate and colour buffers. */
export function mesh(points, faces, { uvs, normals, colors } = {}) {
  const header = Buffer.concat([byte(0x38), i32(points.length), i32(faces.length), f64(0, 1, 0, 1, 0, 1, 0, 1, 1, 1), f32(0, 0, 0, 0, 0, 0), f32(0, 0, 0, 0, 0, 0), f32(0, 0, 0, 0), i32(-1), byte(0), byte(0), byte(0), byte(0), byte(0)]);
  const faceArray = Buffer.concat([i32(4), ...faces.map((f) => Buffer.concat((f.length === 3 ? [...f, f[2]] : f).map(u32)))]);
  return Buffer.concat([header, faceArray,
    compressed(f32(...points.flat())), compressed(normals ? f32(...normals.flat()) : Buffer.alloc(0)), compressed(uvs ? f32(...uvs.flat()) : Buffer.alloc(0)),
    compressed(Buffer.alloc(0)), compressed(colors ? Buffer.concat(colors.map((c) => Buffer.from([...c, 0]))) : Buffer.alloc(0))]);
}
export function attributes(id, name, { layer = 0, material, source } = {}) {
  const items = [byte(1), wstr(name)];
  if (material !== undefined) items.push(byte(4), i32(material));
  if (source !== undefined) items.push(byte(16), byte(source));
  return long(0x02008072, Buffer.concat([byte(0x20), uuid(id), i32(layer), ...items, byte(0)]));
}
export const record = (classId, data, attrs) => long(0x20008070, Buffer.concat([short(0x82000071, 32), object(classId, data), attrs, short(0x8200007f, 0)]));
export const CLASS = {
  mesh: "4ed7d4e4-e947-11d3-bfe5-0010830122f0", texture: "d6ff106d-329b-4f29-97e2-fd282a618020", material: "60b5dbbc-e660-11d3-bfe4-0010830122f0",
  embeddedBitmap: "772e6fc1-b17b-4fc4-8f54-5fda511d76d2", dimStyle: "67aa51a5-791d-4bec-8aed-d23b462b6f87",
  text: "57376349-62a9-4a16-b411-a46bcd544790", dimLinear: "e550882b-f44d-4154-a1ef-6e50cbbbf543"
};
/** ON_ModelComponent attributes in the archive's status-byte layout (serial, id, type, index, name). */
const componentAttributes = (id, name) => long(0x40008002, Buffer.concat([i32(1), i32(0), byte(0), byte(id ? 1 : 0), ...(id ? [uuid(id)] : []), byte(0), byte(0), byte(name ? 1 : 0), ...(name ? [wstr(name)] : [])]));

/** ON_Texture: id, mapping channel, file name, enabled, type (1 diffuse, 2 bump, 3 opacity). */
export const texture = (file, type) => object(CLASS.texture, anon(1, 0, Buffer.concat([uuid(0x7000 + type), i32(1), wstr(file), byte(1), i32(type)])));
/** ON_Material (V6 layout) with a diffuse colour and the given ON_Texture objects. */
export function material(name, diffuse, textures = []) {
  return object(CLASS.material, anon(1, 0, Buffer.concat([
    anon(1, 0, Buffer.concat([u32(8), wstr(name)])), uuid(0),
    Buffer.from([0, 0, 0, 0]), Buffer.from([...diffuse, 0]), Buffer.alloc(16), f64(1, 0, 0, 0),
    anon(1, 0, Buffer.concat([u32(textures.length), ...textures])),
    i32(0), byte(0), byte(0), byte(0), f64(0, 0, 1), uuid(0), byte(0)
  ])));
}
/** ON_EmbeddedBitmap holding the original image file bytes (compressed). */
export const embeddedBitmap = (file, bytes) => object(CLASS.embeddedBitmap, Buffer.concat([byte(0x10), wstr(file), u32(crc32(bytes)), i32(1), compressed(bytes)]));
/** ON_DimStyle (V6 layout): id, name, extension, offset, arrow size, leader arrow, centre mark, text gap, text height. */
export const dimStyle = (id, name, { extension = 0.125, offset = 0.0625, arrow = 1, gap = 0.25, height = 1 } = {}) =>
  object(CLASS.dimStyle, anon(1, 0, Buffer.concat([componentAttributes(id, name), f64(extension, offset, arrow, arrow, 0.25, gap, height)])));
/** ON_Annotation core: text content, dimension style id, plane, type and an empty style override chunk. */
const annotationCore = (text, styleId, at, { hAlign = 0, vAlign = 5, rotation = 0, type = 9 } = {}) => anon(1, 2, Buffer.concat([
  anon(1, 0, Buffer.concat([wstr(text), plane(), f64(0, rotation), i32(hAlign), i32(vAlign), f64(1), byte(0)])),
  uuid(styleId), plane(at), u32(type), anon(1, 0, byte(0))
]));
/** ON_Text class data at `at` on the world XY plane. `text` is stored as RTF, as Rhino 6+ writes it. */
export const text = (value, styleId, at, options) => (anon(1, 0, annotationCore(`{\\rtf1\\deff0{\\fonttbl{\\f0 Arial;}}\\f0 ${value.replaceAll("\n", "\\par ")}\\par}`, styleId, at, options)));
/** ON_DimLinear class data (aligned) from `at` to `at + (length, 0)` with its dimension line `offset` above. */
export const dimLinear = (styleId, at, length, offset, userText = "") => (anon(1, 0, Buffer.concat([
  anon(1, 1, Buffer.concat([annotationCore("", styleId, at, { type: 1 }), wstr(userText), f64(0), byte(1), f64(0, 0, 0), byte(0), byte(0), i32(0), uuid(0), f64(1), i32(0)])),
  f64(length, 0), f64(length / 2, offset)
])));

/** The ON_Dimension wrapper (annotation core + user text and flags) shared by every dimension class. */
const dimensionCore = (styleId, at, type, userText = "") =>
  anon(1, 1, Buffer.concat([annotationCore("", styleId, at, { type }), wstr(userText), f64(0), byte(1), f64(0, 0, 0), byte(0), byte(0), i32(0), uuid(0), f64(1), i32(0)]));
/** ON_DimAngular class data: centre `at`, rays v1 and v2, extension offsets and a point on the arc. */
export const dimAngular = (styleId, at, v1, v2, arcPoint) => anon(1, 0, Buffer.concat([dimensionCore(styleId, at, 2), f64(...v1), f64(...v2), f64(0.1, 0.1), f64(...arcPoint)]));
/** ON_DimRadial class data (type 4 radius, 3 diameter): centre `at`, a point on the circle and the leader end. */
export const dimRadial = (styleId, at, radiusPoint, dimLine, diameter = false) => anon(1, 0, Buffer.concat([dimensionCore(styleId, at, diameter ? 3 : 4), f64(...radiusPoint), f64(...dimLine)]));
/** ON_DimOrdinate class data: measured direction (1 x, 2 y), defining point, leader end and kink offsets. */
export const dimOrdinate = (styleId, at, direction, defPoint, leaderPoint) => anon(1, 0, Buffer.concat([dimensionCore(styleId, at, 6), u32(direction), f64(...defPoint), f64(...leaderPoint), f64(0.3, 0.3)]));
/** ON_Centermark class data: centre `at` and the marked circle's radius. */
export const centermark = (styleId, at, radius) => anon(1, 0, Buffer.concat([dimensionCore(styleId, at, 8), f64(radius)]));
/** ON_Leader class data: annotation core (its text) and the 2D leader points. */
export const leader = (value, styleId, at, points) => anon(1, 1, Buffer.concat([annotationCore(`{\\rtf1 ${value}\\par}`, styleId, at, { type: 10 }), i32(points.length), f64(...points.flat())]));
/** ON_TextDot: centre point, height in points, text, font face, display bits. */
export const textDot = (value, centre) => Buffer.concat([byte(0x10), f64(...centre), i32(14), wstr(value), wstr("Arial"), i32(0)]);

/** A version 80 archive in metres (unit system 4) with the given table chunks. */
export function archive(tables) {
  return Buffer.concat([
    Buffer.from("3D Geometry File Format       80", "ascii"),
    table(0x10000014, [short(0xa0000026, 2420412516)]),
    table(0x10000015, [long(0x20008031, Buffer.concat([i32(102), i32(4), f64(0.001, 0.01, 0), i32(0), i32(3), f64(1), wstr("")]))]),
    ...tables,
    long(0x00007fff, Buffer.alloc(0))
  ]);
}

/** The embedded-texture fixture: a textured tile whose diffuse, bump and opacity maps are embedded PNGs. */
export function embeddedTextureArchive(png, alphaPng) {
  return archive([
    table(0x10000016, [long(0x20008090, embeddedBitmap("C:\\textures\\checker.png", png)), long(0x20008090, embeddedBitmap("C:\\textures\\alpha.png", alphaPng))]),
    table(0x10000010, [long(0x20008040, material("Embedded", [255, 255, 255], [texture("C:\\textures\\checker.png", 1), texture("C:\\textures\\checker.png", 2), texture("C:\\textures\\alpha.png", 3)]))]),
    table(0x10000013, [record(CLASS.mesh, mesh([[0, 0, 0], [2, 0, 0], [2, 2, 0], [0, 2, 0]], [[0, 1, 2, 3]], { uvs: [[0, 0], [1, 0], [1, 1], [0, 1]], normals: [[0, 0, 1], [0, 0, 1], [0, 0, 1], [0, 0, 1]] }), attributes(1, "Tile", { material: 0, source: 1 }))])
  ]);
}

/**
 * The annotation fixture with dimension style "Large" (0.5 m text, 0.3 m arrows): a two-line text label, a 4 m
 * linear dimension, a 90 degree angular dimension, a radius and a diameter dimension, an X ordinate, a centre mark,
 * a leader and a text dot.
 */
export function annotationArchive() {
  return archive([
    table(0x10000020, [long(0x20008075, dimStyle(0x51, "Large", { height: 0.5, arrow: 0.3, gap: 0.1 }))]),
    table(0x10000013, [
      record(CLASS.text, text("AURA 3D\nRhino 8: (ok)", 0x51, [0, 2, 0]), attributes(1, "Label")),
      record(CLASS.dimLinear, dimLinear(0x51, [0, 0, 0], 4, 1), attributes(2, "Width")),
      record("d417786b-f6cd-4f12-9e1f-063f414dbeb6", dimAngular(0x51, [6, 0, 0], [1, 0], [0, 1], [1.414, 1.414]), attributes(3, "Angle")),
      record("fc749c2f-4c00-41fd-9840-26d94f047ad3", dimRadial(0x51, [0, -4, 0], [1.2, 0], [2.4, 0.8]), attributes(4, "Radius")),
      record("fc749c2f-4c00-41fd-9840-26d94f047ad3", dimRadial(0x51, [5, -4, 0], [0, 1], [1.5, 2], true), attributes(5, "Diameter")),
      record("03124828-4c9b-4d28-9a82-664ddde7a14f", dimOrdinate(0x51, [0, -8, 0], 1, [2, 0], [2.5, 1.5]), attributes(6, "Ordinate")),
      record("d46767ba-7e8f-4d9d-9a92-66050219a5b9", centermark(0x51, [5, -8, 0], 1), attributes(7, "Centre")),
      record("945bf594-6ff9-4f5c-bfc0-b3af528f29d2", leader("NOTE", 0x51, [9, -8, 0], [[0, 0], [1, 1], [2, 1]]), attributes(8, "Leader")),
      record("74198302-cdf4-4f95-9609-6d684f22ab37", textDot("DOT", [9, 2, 0]), attributes(9, "Dot"))
    ])
  ]);
}
