/** JPEG codecs supply the decoded gain plane and the secondary image's metadata. */
export interface UltraHDRGainMap {
  readonly width: number;
  readonly height: number;
  /** Normalized gain samples as interleaved gray, RGB or RGBA bytes. */
  readonly data: Uint8Array;
  /** Adobe hdrgm XMP packet or ISO 21496-1 binary metadata after its APP2 identifier. */
  readonly metadata: string | Uint8Array;
}

interface Channel {
  min: number;
  max: number;
  gamma: number;
  sdrOffset: number;
  hdrOffset: number;
}

function iso(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < 5 || view.getUint16(0) !== 0) throw new Error("Invalid ISO 21496-1 version");
  const flags = bytes[4]!;
  const count = flags & 128 ? 3 : 1;
  if (flags & 63 || !(flags & 64)) throw new Error("Only base-color-space ISO 21496-1 SDR gain maps are supported");
  if (bytes.length < 21 + 40 * count) throw new Error("Truncated ISO 21496-1 gain map");
  let cursor = 5;
  function value(signed = false) {
    const numerator = signed ? view.getInt32(cursor) : view.getUint32(cursor);
    const denominator = view.getUint32(cursor + 4);
    cursor += 8;
    if (!denominator) throw new Error("Invalid ISO 21496-1 denominator");
    return numerator / denominator;
  }
  const low = value(), high = value();
  const channels: Channel[] = Array.from({ length: count }, () => ({
    min: value(true), max: value(true), gamma: value(), sdrOffset: value(true), hdrOffset: value(true)
  }));
  return { low, high, channels };
}

function xmp(packet: string) {
  if (packet.length > 65536 || !packet.includes("http://ns.adobe.com/hdr-gain-map/1.0/")) throw new Error("Invalid gain map XMP");
  const text = (key: string) => {
    const attr = packet.match(new RegExp(String.raw`\b[\w.-]+:${key}\s*=\s*["']([^"']*)["']`));
    if (attr) return attr[1]!.trim();
    return packet.match(new RegExp(String.raw`<[\w.-]+:${key}\s*>([\s\S]*?)<\/[\w.-]+:${key}\s*>`))?.[1]?.trim();
  };
  if (text("Version") !== "1.0" || !/^false$/i.test(text("BaseRenditionIsHDR") ?? "False")) {
    throw new Error("Expected XMP version 1.0 with an SDR base");
  }
  function values(key: string, fallback?: number) {
    const raw = text(key);
    if (raw === undefined && fallback !== undefined) return [fallback];
    if (!raw) throw new Error("Missing gain map " + key);
    const items = Array.from(raw.matchAll(/<[\w.-]+:li\s*>([^<>]+)<\/[\w.-]+:li>/g), match => match[1]!.trim());
    if (items.length && items.length !== 3) throw new Error("Expected three gain map values");
    return (items.length ? items : [raw]).map(item => {
      if (!item || !Number.isFinite(Number(item))) throw new Error("Invalid gain map " + key);
      return Number(item);
    });
  }
  const min = values("GainMapMin", 0), max = values("GainMapMax"), gamma = values("Gamma", 1);
  const sdr = values("OffsetSDR", 1 / 64), hdr = values("OffsetHDR", 1 / 64);
  const channels: Channel[] = [0, 1, 2].map(i => ({
    min: min[i] ?? min[0]!, max: max[i] ?? max[0]!, gamma: gamma[i] ?? gamma[0]!,
    sdrOffset: sdr[i] ?? sdr[0]!, hdrOffset: hdr[i] ?? hdr[0]!
  }));
  return { low: values("HDRCapacityMin", 0)[0]!, high: values("HDRCapacityMax")[0]!, channels };
}

/** Base pixels are scene-linear SDR RGBA. Display headroom is a ratio to SDR white. */
export function applyUltraHDRGainMap(base: Float32Array, width: number, height: number, map: UltraHDRGainMap, headroom: number) {
  const { width: w, height: h, data, metadata } = map;
  if (!Number.isSafeInteger(w) || !Number.isSafeInteger(h) || w < 1 || h < 1 || w > width || h > height || !(data instanceof Uint8Array)) {
    throw new Error("Invalid gain plane");
  }
  const stride = data.length / (w * h);
  if (![1, 3, 4].includes(stride)) throw new Error("Invalid gain plane length");
  const { low, high, channels } = typeof metadata === "string" ? xmp(metadata) : iso(metadata);
  if (!(headroom >= 1 && Number.isFinite(headroom) && low >= 0 && high > low)) throw new Error("Invalid display or gain map headroom");
  if (channels.some(c => c.gamma <= 0 || c.max < c.min || c.sdrOffset < 0 || c.hdrOffset < 0)) throw new Error("Invalid gain map channel");
  const weight = Math.min(1, Math.max(0, (Math.log2(headroom) - low) / (high - low)));
  const output = base.slice();
  if (!weight) return output;
  for (let y = 0; y < height; y++) {
    const v = Math.max(0, (y + 0.5) * h / height - 0.5);
    const y0 = Math.floor(v), y1 = Math.min(y0 + 1, h - 1), dy = v - y0;
    for (let x = 0; x < width; x++) {
      const u = Math.max(0, (x + 0.5) * w / width - 0.5);
      const x0 = Math.floor(u), x1 = Math.min(x0 + 1, w - 1), dx = u - x0;
      for (let c = 0; c < 3; c++) {
        const k = stride === 1 ? 0 : c;
        const p = channels[c] ?? channels[0]!;
        const top = data[(y0 * w + x0) * stride + k]! * (1 - dx) + data[(y0 * w + x1) * stride + k]! * dx;
        const bottom = data[(y1 * w + x0) * stride + k]! * (1 - dx) + data[(y1 * w + x1) * stride + k]! * dx;
        const sample = (top * (1 - dy) + bottom * dy) / 255;
        const gain = p.min + (p.max - p.min) * sample ** (1 / p.gamma);
        const i = (y * width + x) * 4 + c;
        output[i] = (base[i]! + p.sdrOffset) * 2 ** (weight * gain) - p.hdrOffset;
        if (!Number.isFinite(output[i])) throw new Error("Gain map produced non-finite radiance");
      }
    }
  }
  return output;
}
