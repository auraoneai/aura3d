import { expect, it } from "vitest";
import { texture } from "../../../packages/engine/src/public/index";

it("R187-472: round-trips every finite half pattern and only saturates in compatibility mode", () => {
  for (let bits = 0; bits <= 0xffff; bits++) {
    if ((bits & 0x7c00) === 0x7c00) continue;
    const value = texture.fromHalfFloat(bits);
    const roundTrip = texture.toHalfFloat(value);
    if (roundTrip !== bits) throw new Error(`Half-float pattern 0x${bits.toString(16)} became 0x${roundTrip.toString(16)}`);
  }
  expect(Object.is(texture.fromHalfFloat(0x8000), -0)).toBe(true);
  expect(texture.toHalfFloat(1)).toBe(0x3c00);
  expect(texture.toHalfFloat(70_000)).toBe(0x7c00);
  expect(texture.toHalfFloat(70_000, { overflow: "saturate" })).toBe(0x7bff);
  expect(texture.toHalfFloat(-70_000, { overflow: "saturate" })).toBe(0xfbff);
  expect(() => texture.toHalfFloat(70_000, { rejectNonFinite: true })).toThrow(/finite half-float range/);
  expect(() => texture.toHalfFloat(Number.NaN, { rejectNonFinite: true })).toThrow(/finite HDR sample/);
  expect(texture.toHalfFloat(70_000, { overflow: "saturate", rejectNonFinite: true })).toBe(0x7bff);
});

it("R187-475: fits 2:1 imagery, optionally retaining the authored rotation and pivot", () => {
  const image = texture.data({ width: 2, height: 1, data: new Uint8Array(8) });
  try {
    image.rotation = 0.3;
    image.center = [0.25, 0.75];
    const options = { preserveRotationAndCenter: true };
    expect(texture.cover(image, 1, options)).toBe(image);
    expect([image.repeat, image.offset]).toEqual([[0.5, 1], [0.25, 0]]);
    texture.contain(image, 1, options);
    expect([image.repeat, image.offset]).toEqual([[1, 2], [0, -0.5]]);
    texture.fill(image, options);
    expect([image.repeat, image.offset, image.rotation, image.center]).toEqual([[1, 1], [0, 0], 0.3, [0.25, 0.75]]);
    texture.fill(image);
    expect([image.repeat, image.offset, image.rotation, image.center]).toEqual([[1, 1], [0, 0], 0, [0, 0]]);
    expect(texture.byteLength(255, 255, "bc7-rgba-unorm")).toBe(65_536);
  } finally {
    image.dispose();
  }
});
