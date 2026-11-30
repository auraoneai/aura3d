/**
 * `KHR_xmp_json_ld`: XMP metadata (title, creator, licence, provenance) carried in a glTF file as JSON-LD packets.
 *
 * The extension keeps a list of packets at the document root and lets the asset, a scene, a node, a mesh, a material,
 * an image or an animation point at one of them. The packets do not affect rendering; this module reads them so an
 * application can show or check a model's metadata. Values are returned as parsed from the file and are untrusted data.
 */

/** One JSON-LD packet: an `@context` of namespace prefixes plus the metadata terms, for example `dc:title`. */
export type GLTFXmpPacket = Readonly<Record<string, unknown>>;

/** The kinds of glTF object that may reference a packet. */
export type GLTFXmpTargetKind = "asset" | "scene" | "node" | "mesh" | "material" | "image" | "animation";

/** One reference from a glTF object to a packet. */
export interface GLTFXmpReference {
  readonly kind: GLTFXmpTargetKind;
  /** Index of the object in its glTF array; 0 for the single `asset` object. */
  readonly index: number;
  /** The object's `name`, when it has one. */
  readonly name?: string;
  /** Index into `packets`. */
  readonly packet: number;
}

/**
 * The XMP metadata of a loaded glTF document.
 *
 * @example
 * import { GLTFLoader, LoadContext } from "@aura3d/assets";
 *
 * const asset = await new GLTFLoader().load({ url: "/models/chair.glb" }, new LoadContext());
 * const xmp = asset.xmpMetadata;
 * if (xmp) {
 *   const packet = xmp.forAsset();
 *   console.log(packet?.["dc:title"], packet?.["dc:rights"]);
 *   for (const reference of xmp.references) console.log(reference.kind, reference.name, xmp.packets[reference.packet]);
 * }
 */
export interface GLTFXmpMetadata {
  /** Every packet of the document, in file order. */
  readonly packets: readonly GLTFXmpPacket[];
  /** Every object that references a packet. */
  readonly references: readonly GLTFXmpReference[];
  /** The packet the document's `asset` object references: the metadata of the file as a whole. */
  forAsset(): GLTFXmpPacket | undefined;
  /** The packet an object references, by kind and glTF index. */
  for(kind: GLTFXmpTargetKind, index: number): GLTFXmpPacket | undefined;
}

interface XmpCarrier {
  readonly name?: unknown;
  readonly extensions?: { readonly KHR_xmp_json_ld?: { readonly packet?: unknown } };
}

/** The parts of a glTF document this module reads. */
export interface GLTFXmpSource {
  readonly extensions?: { readonly KHR_xmp_json_ld?: { readonly packets?: unknown } };
  readonly asset?: XmpCarrier;
  readonly scenes?: readonly XmpCarrier[];
  readonly nodes?: readonly XmpCarrier[];
  readonly meshes?: readonly XmpCarrier[];
  readonly materials?: readonly XmpCarrier[];
  readonly images?: readonly XmpCarrier[];
  readonly animations?: readonly XmpCarrier[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** A deep, frozen copy of parsed JSON, detached from the document. */
function freezeJson(value: unknown): unknown {
  if (Array.isArray(value)) return Object.freeze(value.map(freezeJson));
  if (isRecord(value)) return Object.freeze(Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, freezeJson(entry)])));
  return value;
}

/**
 * Reads the `KHR_xmp_json_ld` packets and references of a glTF document.
 *
 * Returns `undefined` when the document has no packet list. A malformed list or reference is an error that names the
 * object, because a reference to a packet that does not exist means the file's metadata cannot be trusted.
 *
 * @example
 * import { readGLTFXmpMetadata } from "@aura3d/assets";
 *
 * const xmp = readGLTFXmpMetadata({
 *   extensions: { KHR_xmp_json_ld: { packets: [{ "@context": { dc: "http://purl.org/dc/elements/1.1/" }, "dc:title": "Chair" }] } },
 *   asset: { extensions: { KHR_xmp_json_ld: { packet: 0 } } }
 * });
 * console.log(xmp?.forAsset()?.["dc:title"]); // "Chair"
 */
export function readGLTFXmpMetadata(json: GLTFXmpSource): GLTFXmpMetadata | undefined {
  const root = json.extensions?.KHR_xmp_json_ld;
  if (root === undefined) return undefined;
  if (!isRecord(root) || !Array.isArray(root.packets)) {
    throw new Error("glTF KHR_xmp_json_ld.packets must be an array");
  }
  const packets = root.packets.map((packet, index) => {
    if (!isRecord(packet)) throw new Error(`glTF KHR_xmp_json_ld packet ${index} must be an object`);
    return freezeJson(packet) as GLTFXmpPacket;
  });
  const references: GLTFXmpReference[] = [];
  const collect = (kind: GLTFXmpTargetKind, carriers: readonly XmpCarrier[] | undefined): void => {
    for (const [index, carrier] of (carriers ?? []).entries()) {
      const extension: unknown = carrier?.extensions?.KHR_xmp_json_ld;
      if (extension === undefined) continue;
      const packet = isRecord(extension) ? extension.packet : undefined;
      if (typeof packet !== "number" || !Number.isInteger(packet) || packet < 0) {
        throw new RangeError(`glTF ${kind} ${index} KHR_xmp_json_ld.packet must be a non-negative integer`);
      }
      if (packet >= packets.length) {
        throw new Error(`glTF ${kind} ${index} references missing KHR_xmp_json_ld packet ${packet}`);
      }
      references.push(Object.freeze({ kind, index, ...(typeof carrier.name === "string" ? { name: carrier.name } : {}), packet }));
    }
  };
  collect("asset", json.asset ? [json.asset] : undefined);
  collect("scene", json.scenes);
  collect("node", json.nodes);
  collect("mesh", json.meshes);
  collect("material", json.materials);
  collect("image", json.images);
  collect("animation", json.animations);
  const lookup = (kind: GLTFXmpTargetKind, index: number): GLTFXmpPacket | undefined => {
    const reference = references.find((entry) => entry.kind === kind && entry.index === index);
    return reference ? packets[reference.packet] : undefined;
  };
  return Object.freeze({
    packets: Object.freeze(packets),
    references: Object.freeze(references),
    forAsset: () => lookup("asset", 0),
    for: lookup
  });
}
