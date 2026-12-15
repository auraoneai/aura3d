/**
 * three.js r187 parity (s11): a region update of a data texture uploads only that region on WebGL2
 * (`texSubImage2D` of the rectangle). This counts the bytes the device hands to the driver.
 */
import { describe, expect, it, vi } from "vitest";
import { Sampler, Texture, TextureBinding } from "../../../packages/rendering/src";
import { createFormatGlDouble } from "./parity-format-gl-double";

describe("partial texture upload on WebGL2", () => {
  it("reuses clean handles, polls before reuse and rejects invalid updates before writing", () => {
    const { device, calls, named } = createFormatGlDouble();
    const texture = new Texture({ width: 2, height: 2, format: "rgba8", data: new Uint8Array(16), dynamic: true, generateMipmaps: false });
    const registry = (device as unknown as { host: { textureRegistry: { getTextureHandle(texture: Texture): unknown } } }).host.textureRegistry;
    const handle = registry.getTextureHandle(texture);
    const mip = vi.spyOn(texture, "getMipLevel");
    calls.length = 0;
    expect(registry.getTextureHandle(texture)).toBe(handle);
    expect(mip).not.toHaveBeenCalled();
    texture.pollContentRevision = () => {
      texture.pollContentRevision = undefined;
      texture.update(new Uint8Array(16).fill(7));
    };
    mip.mockReturnValueOnce({ width: 2, height: 2, data: new Uint8Array(15) });
    expect(() => registry.getTextureHandle(texture)).toThrow(/invalid dimensions, type, or byte length/);
    expect(named("texSubImage2D")).toHaveLength(0);
    expect(named("deleteTexture")).toHaveLength(0);
    expect(registry.getTextureHandle(texture)).toBe(handle);
    expect(named("texSubImage2D")).toHaveLength(1);
    expect(registry.getTextureHandle(texture)).toBe(handle);
    expect(named("texSubImage2D")).toHaveLength(1);
    texture.dispose();
  });

  it("uploads the whole texture once, then only the updated rectangle", () => {
    const { device, calls, named } = createFormatGlDouble();
    const texture = new Texture({ width: 64, height: 64, format: "r8", data: new Uint8Array(64 * 64), dynamic: true, generateMipmaps: false });
    const binding = new TextureBinding({ name: "u_tex", texture, sampler: new Sampler({ minFilter: "nearest", magFilter: "nearest" }), required: true });
    const registry = (device as unknown as { host: { textureRegistry: { getTextureHandle(texture: Texture): unknown } } }).host.textureRegistry;
    const bytesOf = (name: string): number[] => named(name).map((call) => (call.args.find((arg) => ArrayBuffer.isView(arg)) as ArrayBufferView | undefined)?.byteLength ?? 0);

    registry.getTextureHandle(texture);
    // First use: one full upload of 64 x 64 one-byte texels.
    expect(bytesOf("texSubImage2D")).toEqual([4096]);

    calls.length = 0;
    texture.update(new Uint8Array(16 * 16).fill(255), { x: 32, y: 8, width: 16, height: 16 });
    registry.getTextureHandle(texture);
    const region = named("texSubImage2D");
    expect(region).toHaveLength(1);
    // x, y, width, height of the rectangle, and 256 bytes instead of 4096.
    expect(region[0]!.args.slice(2, 6)).toEqual([32, 8, 16, 16]);
    expect(bytesOf("texSubImage2D")).toEqual([256]);
    expect(named("texImage2D")).toHaveLength(0);
    expect(named("texStorage2D")).toHaveLength(0);
    void binding;
  });
});
