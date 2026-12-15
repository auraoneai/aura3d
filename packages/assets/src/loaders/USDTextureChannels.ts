// glTF uses G for roughness and B for metalness. Only decode images when USD
// selects other channels or stores these two maps in separate files.
export interface ScalarMap {
  bytes: Uint8Array;
  channel: number;
  scale: number;
  bias: number;
}

async function channel(map: ScalarMap, limit: number) {
  const { bytes, channel } = map;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  const stride = [1,0,3,0,2,0,4][bytes[25]!] ?? 0;
  // The caller has already checked the PNG dimensions, chunk ranges and CRCs.
  if (bytes[0] === 137 && stride && bytes[24] === 8 && !bytes[28]) {
    const width = view.getUint32(16), height = view.getUint32(20);
    const row = width * stride + 1;
    if (row * height > limit) throw new Error("PNG expansion limit exceeded");
    const compressed: Uint8Array<ArrayBuffer>[] = [];
    for (let offset = 8; offset < bytes.length;) {
      const length = view.getUint32(offset);
      if (view.getUint32(offset + 4) === 0x49444154) compressed.push(bytes.slice(offset + 8, offset + 8 + length));
      offset += length + 12;
    }
    const stream = new Blob(compressed).stream().pipeThrough(new DecompressionStream("deflate")).getReader();
    const data = new Uint8Array(row * height);
    let pos = 0;
    while (true) {
      const chunk = await stream.read();
      if (chunk.done) break;
      if (chunk.value.length > data.length - pos) {
        await stream.cancel();
        throw new Error("oversized PNG");
      }
      data.set(chunk.value, pos);
      pos += chunk.value.length;
    }
    if (pos !== data.length) throw new Error("truncated PNG");
    const pixels = new Uint8Array(width * height);
    const c = stride <= 2 ? channel === 3 ? stride === 2 ? 1 : -1 : 0 : channel < stride ? channel : -1;
    for (let y = 0; y < height; y++) {
      const filter = data[y * row]!;
      if (filter > 4) throw new Error("invalid PNG filter");
      for (let x = 0; x < width; x++) {
        const i = y * row + 1 + x * stride + c;
        const a = x ? data[i - stride]! : 0, b = y ? data[i - row]! : 0, d = x && y ? data[i - row - stride]! : 0;
        const pa = Math.abs(b - d), pb = Math.abs(a - d), pc = Math.abs(a + b - 2*d);
        const paeth = pa <= pb && pa <= pc ? a : pb <= pc ? b : d;
        const delta = [0,a,b,(a+b)>>1,paeth][filter]!;
        pixels[y * width + x] = c === -1 ? 255 : (data[i] = (data[i]! + delta) & 255);
      }
    }
    return { pixels, width, height };
  }
  if (typeof createImageBitmap !== "function" || typeof OffscreenCanvas !== "function") throw new Error("browser image decoding required");
  const bitmap = await createImageBitmap(new Blob([bytes.slice()]), { colorSpaceConversion: "none", premultiplyAlpha: "none" });
  try {
    const { width, height } = bitmap;
    if (width * height * 4 > limit) throw new Error("image expansion limit exceeded");
    const ctx = new OffscreenCanvas(width,height).getContext("2d");
    if (!ctx) throw new Error("2D image decoding unavailable");
    ctx.drawImage(bitmap, 0, 0);
    const rgba = ctx.getImageData(0,0,width,height).data;
    return { width, height, pixels: Uint8Array.from({length:width*height}, (_,i) => rgba[4*i+channel]!) };
  } finally { bitmap.close(); }
}

export async function packScalarMaps(roughness: ScalarMap | undefined, metallic: ScalarMap | undefined, limit: number, crc: (bytes: Uint8Array) => number): Promise<Uint8Array> {
  const maps = [roughness, metallic];
  const inputs = await Promise.all(maps.map(map => map && channel(map, limit)));
  const width = Math.max(...inputs.map(input => input?.width ?? 0)), height = Math.max(...inputs.map(input => input?.height ?? 0));
  if (!width || !height || width*height > 16_777_216 || (3*width+1)*height > limit) throw new Error("packed texture expansion limit exceeded");
  const rows = new Uint8Array((3*width+1)*height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const offset = y*(3*width+1)+1+3*x;
      rows[offset] = 255;
      for (let i = 0; i < 2; i++) {
        const src = inputs[i], map = maps[i];
        if (!src || !map) { rows[offset+1+i] = 255; continue; }
        const u = Math.floor((x+0.5)*src.width/width), v = Math.floor((y+0.5)*src.height/height);
        const value = src.pixels[v*src.width+u]! * map.scale + map.bias*255;
        rows[offset+1+i] = Math.round(Math.max(0, Math.min(255, value)));
      }
    }
  }
  const compressed = await new Response(new Blob([rows]).stream().pipeThrough(new CompressionStream("deflate"))).arrayBuffer();
  const out = new Uint8Array(57 + compressed.byteLength), view = new DataView(out.buffer);
  out.set([137,80,78,71,13,10,26,10]);
  let start = 8;
  function chunk(type: string, data: Uint8Array): void {
    view.setUint32(start, data.length);
    out.set(new TextEncoder().encode(type),start+4);
    out.set(data,start+8);
    view.setUint32(start+8+data.length,crc(out.subarray(start+4,start+8+data.length)));
    start += 12+data.length;
  }
  const header = new Uint8Array(13), fields = new DataView(header.buffer);
  fields.setUint32(0,width); fields.setUint32(4,height); header.set([8,2],8);
  chunk("IHDR",header); chunk("IDAT",new Uint8Array(compressed)); chunk("IEND",new Uint8Array());
  return out;
}
