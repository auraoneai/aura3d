import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { parseImageFormat } from "../../../packages/assets/src/loaders/ImageFormatLoaders";
import { exportEXR } from "../../../packages/assets/src/exporters/EXRExporter";
import { decodeExrEnvironment } from "../../../packages/engine/src/agent-api/exrEnvironment";

const fixture = (name: string) => Uint8Array.from(readFileSync(new URL("../../fixtures/exr/" + name + ".exr", import.meta.url))).buffer;

test("selected EXR layers retain signed, overbright and top-down samples", async () => {
  const file = fixture("layered_channels");
  const image = await decodeExrEnvironment(file, { layer: "beauty.specular" });
  for (let y = 0; y < 4; y++) for (let x = 0; x < 8; x++) {
    const i = (y * 8 + x) * 4;
    expect([...image.data.subarray(i, i + 4)]).toEqual([-1 - x / 4, 0.75, 1.5 + y / 4, 1]);
  }
  const rg = await decodeExrEnvironment(file, { layer: "beauty", outputFormat: "rg" });
  expect([...rg.data.slice(0, 4)]).toEqual([1, 2, 0, 1]);
  await expect(decodeExrEnvironment(file.slice(0, -1))).rejects.toThrow();
  await expect(decodeExrEnvironment(file, { layer: "missing" })).rejects.toThrow();
});

test("multipart EXR requires explicit deep compositing and obeys sample budgets", async () => {
  const file = fixture("deep_multipart");
  await expect(decodeExrEnvironment(file, { part: 1 })).rejects.toThrow(/deep/i);
  await expect(decodeExrEnvironment(file, { part: 2, deep: { maxSamples: 1 } })).rejects.toThrow();
  const tiled = await decodeExrEnvironment(file, { part: 2, deep: { maxSamples: 512 } });
  expect(tiled.data.length).toBe(7 * 5 * 4);
  const flat = await decodeExrEnvironment(file, { part: 0, outputFormat: "r" });
  expect([...flat.data.slice(4, 8)]).toEqual([1 / 16, 1 / 16, 1 / 16, 1]);
  for (let y = 0; y < 5; y++) for (let x = 0; x < 7; x++) expect(flat.data[(y * 7 + x) * 4]).toBe(x / 16 + y / 32);
});

test.each(["zip", "zips"] as const)("round trips signed float %s EXR across partial blocks", async compression => {
  const data = Float32Array.from({ length: 64 * 19 }, (_, i) => Math.floor(i / 64) - 4.5);
  const result = exportEXR({ attachments: [{ name: "env", width: 64, height: 19, layers: [
    { name: "sky", channels: [{ name: "R", type: "float", data }] }
  ] }] }, { attachment: "env", layer: "sky", compression });
  const image = await decodeExrEnvironment(Uint8Array.from(result.data as Uint8Array).buffer, { layer: "sky" });
  expect(image.data.filter((_, i) => i % 4 === 0)).toEqual(data);
});

const xmp = '<rdf:Description xmlns:hdrgm="http://ns.adobe.com/hdr-gain-map/1.0/" hdrgm:Version="1.0" hdrgm:GainMapMax="2" hdrgm:HDRCapacityMax="2" hdrgm:OffsetSDR="0" hdrgm:OffsetHDR="0"/>';
const iso = new Uint8Array(61);
iso[4] = 64;
[0, 2, 0, 2, 1, 0, 0].forEach((v, i) => {
  const view = new DataView(iso.buffer);
  view.setUint32(5 + i * 8, v);
  view.setUint32(9 + i * 8, 1);
});
const ramp = Uint8Array.from({ length: 256 }, (_, i) => i);
function decode(metadata: string | Uint8Array, displayHeadroom: number) {
  return parseImageFormat(Uint8Array.of(255, 216, 255, 217), "ultrahdr", {
    displayHeadroom,
    codecs: { ultrahdr: () => ({
      width: 256, height: 1, data: new Float32Array(256 * 4).fill(1), colorSpace: "linear",
      gainMap: { metadata, width: 256, height: 1, data: ramp }
    }) }
  });
}

test.each([1, 2, 4, 8])("equivalent XMP/ISO ramps at display headroom %d", async headroom => {
  const a = await decode(xmp, headroom), b = await decode(iso, headroom);
  expect(a.levels).toEqual(b.levels);
  const level = a.levels[0]!;
  expect(level.encoding).toBe("rgba32f");
  for (let i = 0; i < 256; i++) {
    expect(level.data[i * 4]).toBeCloseTo(Math.min(headroom, 4) ** (i / 255), 5);
    expect(level.data[i * 4 + 3]).toBe(1);
  }
});
test("rejects malformed metadata and headroom", async () => {
  await expect(decode(iso.slice(0, -1), 2)).rejects.toThrow(/Truncated/);
  await expect(decode(xmp.replace("Max=\"2", "Max=\"bad"), 2)).rejects.toThrow(/Invalid/);
  await expect(decode(iso, NaN)).rejects.toThrow(/headroom/);
});
