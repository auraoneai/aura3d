import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { LoadContext } from "../../../packages/assets/src/LoadContext";
import { decodeCrate } from "../../../packages/assets/src/loaders/USDCrate";
import { USDLoader } from "../../../packages/assets/src/loaders/USDLoader";
import { parseImageFormat } from "../../../packages/assets/src/loaders/ImageFormatLoaders";
import { applyUltraHDRGainMap } from "../../../packages/assets/src/loaders/UltraHDRGainMap";

const ONE_PX_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);
// 1x1 RGBA PNG with R=64, G=128, B=192, A=255
const COLOR_PX_PNG = (() => {
  // Build valid 1x1 uncompressed RGBA PNG
  const crcTable = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crcTable[i] = c >>> 0;
  }
  const crc32 = (buf: Uint8Array) => {
    let c = 0xffffffff;
    for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]!) & 0xff]! ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const adler32 = (buf: Uint8Array) => {
    let a = 1, b = 0;
    for (let i = 0; i < buf.length; i++) { a = (a + buf[i]!) % 65521; b = (b + a) % 65521; }
    return ((b << 16) | a) >>> 0;
  };
  const chunk = (type: string, data: Uint8Array) => {
    const out = new Uint8Array(12 + data.length);
    const view = new DataView(out.buffer);
    view.setUint32(0, data.length, false);
    for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
    out.set(data, 8);
    view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)), false);
    return out;
  };
  const ihdr = new Uint8Array(13);
  const iv = new DataView(ihdr.buffer);
  iv.setUint32(0, 1, false); iv.setUint32(4, 1, false); ihdr[8] = 8; ihdr[9] = 6;
  const raw = Uint8Array.from([0, 64, 128, 192, 255]);
  const zlib = new Uint8Array(2 + 5 + raw.length + 4);
  zlib[0] = 0x78; zlib[1] = 0x01; zlib[2] = 0x01;
  zlib[3] = raw.length; zlib[4] = 0; zlib[5] = (~raw.length) & 0xff; zlib[6] = 0xff;
  zlib.set(raw, 7);
  new DataView(zlib.buffer).setUint32(7 + raw.length, adler32(raw), false);
  return Buffer.concat([
    Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", ihdr),
    chunk("IDAT", zlib),
    chunk("IEND", new Uint8Array(0)),
  ]);
})();

/** Build an uncompressed stored USDZ ZIP archive with valid CRCs. */
function buildStoredZip(entries: Array<[string, Uint8Array]>): Uint8Array {
  const crc32 = (bytes: Uint8Array) => {
    let crc = 0xffffffff;
    for (const byte of bytes) {
      crc ^= byte;
      for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
    return (crc ^ 0xffffffff) >>> 0;
  };
  const locals: Uint8Array[] = [];
  const centrals: Uint8Array[] = [];
  let offset = 0;
  for (const [name, data] of entries) {
    const nameBytes = new TextEncoder().encode(name);
    const crc = crc32(data);
    const local = new Uint8Array(30 + nameBytes.length + data.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, data.length, true);
    lv.setUint32(22, data.length, true);
    lv.setUint16(26, nameBytes.length, true);
    local.set(nameBytes, 30);
    local.set(data, 30 + nameBytes.length);
    locals.push(local);

    const central = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(central.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, data.length, true);
    cv.setUint32(24, data.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint32(42, offset, true);
    central.set(nameBytes, 46);
    centrals.push(central);
    offset += local.length;
  }
  const dirSize = centrals.reduce((sum, c) => sum + c.length, 0);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, dirSize, true);
  ev.setUint32(16, offset, true);
  return Buffer.concat([...locals, ...centrals, eocd]);
}

/** Encode a raw byte slice as a single literal-only LZ4 block. */
function encodeLz4LiteralBlock(raw: Uint8Array): Uint8Array {
  const out: number[] = [];
  if (raw.length < 15) {
    out.push(raw.length << 4);
  } else {
    out.push(15 << 4);
    let rem = raw.length - 15;
    while (rem >= 255) { out.push(255); rem -= 255; }
    out.push(rem);
  }
  for (let i = 0; i < raw.length; i++) out.push(raw[i]!);
  return Uint8Array.from(out);
}

/** Repack the TOKENS section of an OpenUSD PXR-USDC crate into a 2-chunk multiblock TfFastCompression stream. */
function repackTokensMultiblock(crateBytes: Uint8Array): Uint8Array {
  const view = new DataView(crateBytes.buffer, crateBytes.byteOffset, crateBytes.byteLength);
  const tocOffset = Number(view.getBigUint64(16, true));
  const entryCount = Number(view.getBigUint64(tocOffset, true));
  let tokEntryIdx = -1;
  let tokStart = 0;
  let tokSize = 0;
  for (let i = 0; i < entryCount; i++) {
    const off = tocOffset + 8 + i * 32;
    const name = new TextDecoder().decode(crateBytes.subarray(off, off + 16)).split("\0")[0]!;
    if (name === "TOKENS") {
      tokEntryIdx = i;
      tokStart = Number(view.getBigUint64(off + 16, true));
      tokSize = Number(view.getBigUint64(off + 24, true));
      break;
    }
  }
  expect(tokEntryIdx).toBeGreaterThanOrEqual(0);
  // TOKENS section layout: u64 tokenCount, u64 uncompressedBytes, u64 compressedBytes, [compressed payload]
  const tokenCount = view.getBigUint64(tokStart, true);
  const uncompressedSize = Number(view.getBigUint64(tokStart + 8, true));
  const compressedSize = Number(view.getBigUint64(tokStart + 16, true));
  const compPayload = crateBytes.subarray(tokStart + 24, tokStart + 24 + compressedSize);
  expect(compPayload[0]).toBe(0); // original single-block marker

  // Decompress original single-block LZ4 payload
  const raw = new Uint8Array(uncompressedSize);
  let rpos = 1, wpos = 0;
  const readLen = (init: number) => {
    let n = init;
    if (n === 15) {
      let b: number;
      do { b = compPayload[rpos++]!; n += b; } while (b === 255);
    }
    return n;
  };
  while (rpos < compPayload.length) {
    const ctrl = compPayload[rpos++]!;
    const lit = readLen(ctrl >> 4);
    raw.set(compPayload.subarray(rpos, rpos + lit), wpos);
    rpos += lit; wpos += lit;
    if (rpos >= compPayload.length) break;
    const dist = compPayload[rpos++]! + compPayload[rpos++]! * 256;
    const match = readLen(ctrl & 15) + 4;
    for (let k = 0; k < match; k++, wpos++) raw[wpos] = raw[wpos - dist]!;
  }
  expect(wpos).toBe(uncompressedSize);

  // Split into 2 independent TfFastCompression chunks: [chunkCount=2][u32 size0][block0][u32 size1][block1]
  const mid = Math.floor(raw.length / 2);
  const block0 = encodeLz4LiteralBlock(raw.subarray(0, mid));
  const block1 = encodeLz4LiteralBlock(raw.subarray(mid));
  const multiPayload = new Uint8Array(1 + 4 + block0.length + 4 + block1.length);
  const mv = new DataView(multiPayload.buffer);
  multiPayload[0] = 2; // 2 chunks!
  mv.setUint32(1, block0.length, true);
  multiPayload.set(block0, 5);
  mv.setUint32(5 + block0.length, block1.length, true);
  multiPayload.set(block1, 9 + block0.length);

  // Append new TOKENS section right before relocated TOC
  const newSection = new Uint8Array(24 + multiPayload.length);
  const sv = new DataView(newSection.buffer);
  sv.setBigUint64(0, tokenCount, true);
  sv.setBigUint64(8, BigInt(uncompressedSize), true);
  sv.setBigUint64(16, BigInt(multiPayload.length), true);
  newSection.set(multiPayload, 24);

  const tocBytes = Uint8Array.from(crateBytes.subarray(tocOffset));
  const newTokStart = tocOffset;
  const newTocOffset = newTokStart + newSection.length;
  const tocView = new DataView(tocBytes.buffer);
  tocView.setBigUint64(8 + tokEntryIdx * 32 + 16, BigInt(newTokStart), true);
  tocView.setBigUint64(8 + tokEntryIdx * 32 + 24, BigInt(newSection.length), true);

  // Zero out old TOKENS range so no overlap check trips, and rebuild crate buffer
  const prefix = Uint8Array.from(crateBytes.subarray(0, tocOffset));
  new DataView(prefix.buffer).setBigUint64(16, BigInt(newTocOffset), true);
  // Also keep non-overlapping section ranges: old tokStart is unused since TOC now points to newTokStart
  void tokSize;
  return Buffer.concat([prefix, newSection, tocBytes]);
}

/** Synthesize a spec-compliant lossless baseline DCT JPEG (8x8 solid color) with optional APP1/APP2 segments. */
function encodeSolidBaselineJpeg(
  rgbOrGray: [number] | [number, number, number],
  extraSegments: Uint8Array[] = [],
): Uint8Array {
  const seg = (marker: number, payload: Uint8Array) => {
    const out = new Uint8Array(4 + payload.length);
    out[0] = 0xff; out[1] = marker;
    out[2] = ((payload.length + 2) >> 8) & 0xff;
    out[3] = (payload.length + 2) & 0xff;
    out.set(payload, 4);
    return out;
  };
  const comps = rgbOrGray.length;
  // Lossless all-1 quantization table 0
  const dqt = new Uint8Array(65);
  dqt[0] = 0;
  dqt.fill(1, 1);

  // SOF0: 8x8, 8-bit, 1 or 3 components with 1x1 sampling
  const sof = new Uint8Array(6 + comps * 3);
  sof[0] = 8; // precision
  sof[1] = 0; sof[2] = 8; // height = 8
  sof[3] = 0; sof[4] = 8; // width = 8
  sof[5] = comps;
  for (let i = 0; i < comps; i++) {
    sof[6 + i * 3] = i + 1; // component id
    sof[7 + i * 3] = 0x11;  // h=1, v=1
    sof[8 + i * 3] = 0;     // quant table 0
  }

  // DHT DC table 0: 16 symbols (0..15) all with 4-bit canonical codes 0000..1111
  const dhtDc = new Uint8Array(1 + 16 + 16);
  dhtDc[0] = 0x00; // class 0 (DC), id 0
  dhtDc[1 + 3] = 16; // 16 symbols of bit-length 4
  for (let i = 0; i < 16; i++) dhtDc[17 + i] = i;

  // DHT AC table 0: 1 symbol (0x00 = EOB) with 1-bit code 0
  const dhtAc = new Uint8Array(1 + 16 + 1);
  dhtAc[0] = 0x10; // class 1 (AC), id 0
  dhtAc[1] = 1;    // 1 symbol of bit-length 1
  dhtAc[17] = 0x00;

  // SOS header
  const sos = new Uint8Array(1 + comps * 2 + 3);
  sos[0] = comps;
  for (let i = 0; i < comps; i++) {
    sos[1 + i * 2] = i + 1;
    sos[2 + i * 2] = 0x00; // dc=0, ac=0
  }
  sos[1 + comps * 2] = 0;
  sos[2 + comps * 2] = 63;
  sos[3 + comps * 2] = 0;

  // Convert RGB -> YCbCr if 3 components, else single Y channel
  let channels: number[];
  if (comps === 1) {
    channels = [rgbOrGray[0]];
  } else {
    const [r, g, b] = rgbOrGray as [number, number, number];
    const y = Math.round(0.299 * r + 0.587 * g + 0.114 * b);
    const cb = Math.round(128 - 0.168736 * r - 0.331264 * g + 0.5 * b);
    const cr = Math.round(128 + 0.5 * r - 0.418688 * g - 0.081312 * b);
    channels = [y, cb, cr];
  }

  // Bitstream writer with JPEG 0xFF byte stuffing
  const scanBytes: number[] = [];
  let bitBuf = 0, bitCount = 0;
  const writeBits = (value: number, count: number) => {
    for (let i = count - 1; i >= 0; i--) {
      bitBuf = (bitBuf << 1) | ((value >>> i) & 1);
      bitCount++;
      if (bitCount === 8) {
        scanBytes.push(bitBuf);
        if (bitBuf === 0xff) scanBytes.push(0x00);
        bitBuf = 0;
        bitCount = 0;
      }
    }
  };
  for (const val of channels) {
    const dc = (val - 128) * 8;
    const abs = Math.abs(dc);
    const cat = abs === 0 ? 0 : Math.floor(Math.log2(abs)) + 1;
    writeBits(cat, 4); // 4-bit DC Huffman symbol
    if (cat > 0) {
      const code = dc >= 0 ? dc : dc + ((1 << cat) - 1);
      writeBits(code, cat);
    }
    writeBits(0, 1); // AC EOB
  }
  if (bitCount > 0) {
    const pad = 8 - bitCount;
    writeBits((1 << pad) - 1, pad);
  }

  return Buffer.concat([
    Uint8Array.from([0xff, 0xd8]),
    ...extraSegments,
    seg(0xdb, dqt),
    seg(0xc0, sof),
    seg(0xc4, dhtDc),
    seg(0xc4, dhtAc),
    seg(0xda, sos),
    Uint8Array.from(scanBytes),
    Uint8Array.from([0xff, 0xd9]),
  ]);
}

function makeAppSegment(marker: number, prefix: string, payload: Uint8Array): Uint8Array {
  const preBytes = new TextEncoder().encode(prefix);
  const totalLen = 2 + preBytes.length + payload.length;
  const out = new Uint8Array(2 + totalLen);
  out[0] = 0xff; out[1] = marker;
  out[2] = (totalLen >> 8) & 0xff;
  out[3] = totalLen & 0xff;
  out.set(preBytes, 4);
  out.set(payload, 4 + preBytes.length);
  return out;
}

/** Package a primary SDR JPEG + secondary gain-map JPEG into a valid MPF UltraHDR JPEG. */
function buildMpfUltraHdr(
  primaryRgb: [number, number, number],
  gainGray: number,
  gainMetadata: { xmp?: string; iso?: Uint8Array },
): Uint8Array {
  const gainSegments: Uint8Array[] = [];
  if (gainMetadata.xmp) {
    gainSegments.push(makeAppSegment(0xe1, "http://ns.adobe.com/xap/1.0/\0", new TextEncoder().encode(gainMetadata.xmp)));
  }
  if (gainMetadata.iso) {
    gainSegments.push(makeAppSegment(0xe2, "urn:iso:std:iso:ts:21496:-1\0", gainMetadata.iso));
  }
  const gainJpeg = encodeSolidBaselineJpeg([gainGray], gainSegments);

  // Build MPF APP2 segment pointing to primary (offset 0) and gain-map (offset relative to MPF TIFF header)
  const buildMpfPayload = (primarySize: number, gainRelOffset: number, gainSize: number) => {
    // Little-endian TIFF header (8B) + IFD count=2 (2B) + 2 entries (24B) + nextIFD (4B) + 2 MPEntries (32B) = 70B
    const buf = new Uint8Array(70);
    const v = new DataView(buf.buffer);
    buf.set([0x49, 0x49, 0x2a, 0x00], 0); // "II*\0"
    v.setUint32(4, 8, true);  // IFD offset = 8
    v.setUint16(8, 2, true);  // 2 tags
    // Tag 0: 0xB001 NumberOfImages = 2
    v.setUint16(10, 0xb001, true); v.setUint16(12, 4, true); v.setUint32(14, 1, true); v.setUint32(18, 2, true);
    // Tag 1: 0xB002 MPEntry, 32 bytes at offset 38
    v.setUint16(22, 0xb002, true); v.setUint16(24, 7, true); v.setUint32(26, 32, true); v.setUint32(30, 38, true);
    v.setUint32(34, 0, true); // next IFD
    // Entry 0 (primary)
    v.setUint32(38, 0x030000, true); v.setUint32(42, primarySize, true); v.setUint32(46, 0, true);
    // Entry 1 (gain map)
    v.setUint32(54, 0x000000, true); v.setUint32(58, gainSize, true); v.setUint32(62, gainRelOffset, true);
    return makeAppSegment(0xe2, "MPF\0", buf);
  };

  // First pass to measure exact primary JPEG length
  const dummyMpf = buildMpfPayload(0, 0, gainJpeg.length);
  const measuredPrimary = encodeSolidBaselineJpeg(primaryRgb, [dummyMpf]);
  // MPF TIFF header starts at byte 2 (SOI) + 4 (FF E2 len) + 4 ("MPF\0") = offset 10
  const gainRelOffset = measuredPrimary.length - 10;
  const finalMpf = buildMpfPayload(measuredPrimary.length, gainRelOffset, gainJpeg.length);
  const primaryJpeg = encodeSolidBaselineJpeg(primaryRgb, [finalMpf]);
  return Buffer.concat([primaryJpeg, gainJpeg]);
}

describe("Workstream B2 Batch 4: USDLoader & UltraHDRLoader parity closures", () => {
  it("#49 USDLoader: decodes multiblock TfFastCompression LZ4 PXR-USDC crates", () => {
    const singleBlock = new Uint8Array(
      readFileSync(new URL("../../assets/usd-data/fixture.usdc", import.meta.url)),
    );
    const multiBlock = repackTokensMultiblock(singleBlock);
    const limits = {
      maxFileBytes: 64 << 20,
      maxExpandedBytes: 128 << 20,
      maxArchiveEntries: 256,
      maxPrims: 100_000,
      maxVertices: 1_000_000,
      maxFaceIndices: 6_000_000,
      maxTokens: 4_000_000,
    };
    const decodedSingle = decodeCrate(singleBlock, limits);
    const decodedMulti = decodeCrate(multiBlock, limits);
    expect(decodedMulti.stage.prims.length).toBe(decodedSingle.stage.prims.length);
    expect(decodedMulti.stage.prims[0]?.name).toBe(decodedSingle.stage.prims[0]?.name);
    expect(decodedMulti.stage.prims[0]?.children.map((c) => c.name)).toEqual(
      decodedSingle.stage.prims[0]?.children.map((c) => c.name),
    );
  });

  it("#49 USDLoader: resolves composition arcs (subLayers, over, class/inherits, variantSets, references/payload) and emissive/AO/opacity maps", async () => {
    const subLayerUsda = `#usda 1.0
(
  upAxis = "Y"
  metersPerUnit = 1
)
def Xform "SubMeshRoot" {
  def Mesh "SubTri" {
    int[] faceVertexCounts = [3]
    int[] faceVertexIndices = [0, 1, 2]
    point3f[] points = [(0, 0, 0), (1, 0, 0), (0, 1, 0)]
  }
}
`;
    const propUsda = `#usda 1.0
(
  defaultPrim = "PropRoot"
  upAxis = "Y"
  metersPerUnit = 1
)
def Xform "PropRoot" {
  def Mesh "PropTri" {
    int[] faceVertexCounts = [3]
    int[] faceVertexIndices = [0, 1, 2]
    point3f[] points = [(0, 0, 0), (2, 0, 0), (0, 2, 0)]
    texCoord2f[] primvars:st = [(0, 0), (1, 0), (0, 1)] (interpolation = "vertex")
    rel material:binding = </PropRoot/Mat>
  }
  def Material "Mat" {
    token outputs:surface.connect = </PropRoot/Mat/Surf.outputs:surface>
    def Shader "Surf" {
      uniform token info:id = "UsdPreviewSurface"
      color3f inputs:diffuseColor.connect = </PropRoot/Mat/DiffTex.outputs:rgb>
      color3f inputs:emissiveColor.connect = </PropRoot/Mat/EmisTex.outputs:rgb>
      float inputs:occlusion.connect = </PropRoot/Mat/AoTex.outputs:g>
      float inputs:opacity.connect = </PropRoot/Mat/OpTex.outputs:r>
      float inputs:opacityThreshold = 0.5
    }
    def Shader "DiffTex" {
      uniform token info:id = "UsdUVTexture"
      asset inputs:file = @color.png@
      token outputs:rgb
    }
    def Shader "EmisTex" {
      uniform token info:id = "UsdUVTexture"
      asset inputs:file = @white.png@
      token outputs:rgb
    }
    def Shader "AoTex" {
      uniform token info:id = "UsdUVTexture"
      asset inputs:file = @color.png@
      token outputs:g
    }
    def Shader "OpTex" {
      uniform token info:id = "UsdUVTexture"
      asset inputs:file = @color.png@
      token outputs:r
    }
  }
}
`;
    const rootUsda = `#usda 1.0
(
  upAxis = "Y"
  metersPerUnit = 1
  subLayers = [@sub.usda@]
)
class "_ScaleTemplate" {
  float3 xformOp:scale = (3, 3, 3)
  uniform token[] xformOpOrder = ["xformOp:scale"]
}
over "SubMeshRoot" {
  double3 xformOp:translate = (5, 0, 0)
  uniform token[] xformOpOrder = ["xformOp:translate"]
}
def Xform "PlacedProp" (
  inherits = </_ScaleTemplate>
  prepend references = @prop.usda@
  variants = {
    string mode = "tall"
  }
) {
  variantSet "mode" = {
    "short" {
      def Mesh "VariantMesh" {
        int[] faceVertexCounts = [3]
        int[] faceVertexIndices = [0, 1, 2]
        point3f[] points = [(0, 0, 0), (1, 0, 0), (0, 0.5, 0)]
      }
    }
    "tall" {
      def Mesh "VariantMesh" {
        int[] faceVertexCounts = [3]
        int[] faceVertexIndices = [0, 1, 2]
        point3f[] points = [(0, 0, 0), (1, 0, 0), (0, 4, 0)]
      }
    }
  }
}
`;
    const usdz = buildStoredZip([
      ["root.usda", new TextEncoder().encode(rootUsda)],
      ["sub.usda", new TextEncoder().encode(subLayerUsda)],
      ["prop.usda", new TextEncoder().encode(propUsda)],
      ["color.png", COLOR_PX_PNG],
      ["white.png", ONE_PX_PNG],
    ]);
    const loader = new USDLoader();
    const url = `data:application/octet-stream;base64,${Buffer.from(usdz).toString("base64")}`;
    const asset = await loader.load({ url, type: "usdz" }, new LoadContext());
    try {
      // Zero USD_COMPOSITION_UNSUPPORTED or USD_SHADER_CONNECTION_UNSUPPORTED diagnostics!
      expect(asset.usdDiagnostics.filter((d) => d.code === "USD_COMPOSITION_UNSUPPORTED")).toEqual([]);
      expect(asset.usdDiagnostics.filter((d) => d.code === "USD_SHADER_CONNECTION_UNSUPPORTED")).toEqual([]);

      // Abstract class prim `_ScaleTemplate` is NOT emitted in scene graph; `SubMeshRoot` + `PlacedProp` ARE!
      const scene = asset.createScene();
      expect(scene.findByName("_ScaleTemplate")).toHaveLength(0);
      expect(scene.findByName("SubTri")).toHaveLength(1);
      expect(scene.findByName("PropTri")).toHaveLength(1);
      expect(scene.findByName("VariantMesh")).toHaveLength(1);

      // Selected variant `"tall"` has vertex Y = 4 (not `"short"` Y = 0.5)
      const variantMesh = asset.meshes.find((m) => m.name === "VariantMesh")!;
      expect(variantMesh.positions[2]?.[1]).toBeCloseTo(4, 4);

      // Material from referenced `prop.usda` has emissiveTexture, occlusionTexture, opacity MASK & baseColorTexture!
      const mat = asset.materials.find((m) => m.name === "Mat")!;
      expect(mat.emissiveTexture).toBeDefined();
      expect(mat.occlusionTexture).toBeDefined();
      expect(mat.baseColorTexture).toBeDefined();
      expect(mat.alphaMode).toBe("MASK");
      expect(mat.alphaCutoff).toBeCloseTo(0.5);
    } finally {
      loader.dispose(asset);
    }
  });

  it("#52 UltraHDRLoader: natively decodes MPF+XMP and MPF+ISO-21496-1 UltraHDR JPEGs without options.codecs.ultrahdr", async () => {
    const xmpPacket =
      '<rdf:Description xmlns:hdrgm="http://ns.adobe.com/hdr-gain-map/1.0/" hdrgm:Version="1.0" hdrgm:GainMapMax="2" hdrgm:HDRCapacityMax="2" hdrgm:OffsetSDR="0" hdrgm:OffsetHDR="0"/>';
    const isoBytes = new Uint8Array(61);
    isoBytes[4] = 64; // 1-channel base-color-space SDR gain map
    const iv = new DataView(isoBytes.buffer);
    [0, 2, 0, 2, 1, 0, 0].forEach((val, idx) => {
      iv.setUint32(5 + idx * 8, val, false);
      iv.setUint32(9 + idx * 8, 1, false);
    });

    // Primary SDR white (255,255,255 -> linear 1.0) + gain map = 128 (~0.502) at displayHeadroom = 4
    const xmpUltra = buildMpfUltraHdr([255, 255, 255], 128, { xmp: xmpPacket });
    const isoUltra = buildMpfUltraHdr([255, 255, 255], 128, { iso: isoBytes });

    const decodedXmp = await parseImageFormat(xmpUltra, "ultrahdr", { displayHeadroom: 4 });
    const decodedIso = await parseImageFormat(isoUltra, "ultrahdr", { displayHeadroom: 4 });

    expect(decodedXmp.width).toBe(8);
    expect(decodedXmp.height).toBe(8);
    expect(decodedXmp.colorSpace).toBe("linear");
    expect(decodedXmp.metadata.codec).toBe("native-ultrahdr");
    expect(decodedXmp.metadata.gainMapApplied).toBe(true);
    expect(decodedXmp.metadata.gainMapFormat).toBe("xmp");
    expect(decodedXmp.levels[0]!.encoding).toBe("rgba32f");

    expect(decodedIso.metadata.codec).toBe("native-ultrahdr");
    expect(decodedIso.metadata.gainMapFormat).toBe("iso-21496-1");

    // Expected linear radiance: 1.0 * 2^(1 * (2 * 128/255)) = 4^(128/255) ~= 2.00544
    const expected = applyUltraHDRGainMap(
      new Float32Array([1, 1, 1, 1]),
      1,
      1,
      { width: 1, height: 1, data: Uint8Array.of(128), metadata: xmpPacket },
      4,
    );
    const xmpData = decodedXmp.levels[0]!.data as Float32Array;
    const isoData = decodedIso.levels[0]!.data as Float32Array;
    expect(xmpData[0]).toBeCloseTo(expected[0]!, 3);
    expect(xmpData[1]).toBeCloseTo(expected[1]!, 3);
    expect(xmpData[2]).toBeCloseTo(expected[2]!, 3);
    expect(xmpData[3]).toBeCloseTo(1, 5);
    expect(isoData[0]).toBeCloseTo(xmpData[0]!, 5);

    // Default displayHeadroom (omitted) also works without throwing
    const defaultHeadroom = await parseImageFormat(xmpUltra, "ultrahdr");
    expect(defaultHeadroom.metadata.displayHeadroom).toBe(4);
    expect((defaultHeadroom.levels[0]!.data as Float32Array)[0]).toBeCloseTo(expected[0]!, 3);
  });
});
