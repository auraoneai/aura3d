import { describe, expect, it, vi } from "vitest";
import { texture, setTextureAssetManager } from "../../../packages/engine/src/agent-api/nodes/texture";
import { refreshTextureSlots, trackTextureSlot } from "../../../packages/engine/src/agent-api/compiler/textures";
import { TexturedPBRMaterial, TexturedUnlitMaterial, TextureBinding } from "../../../packages/rendering/src";

describe("source views and live mapping", () => {
  it("loads one manager lease and releases it after the last sampled view", async () => {
    const image = { width: 3, height: 5 };
    const load = vi.fn(async () => ({ value: { ...image, colorSpace: "srgb", source: image } }));
    const release = vi.fn();
    setTextureAssetManager({ load, release } as unknown as Parameters<typeof setTextureAssetManager>[0]);
    try {
      const source = await texture.loadSource("checker.png");
      const color = source.view(), linear = source.view({ colorSpace: "linear" });
      source.dispose();
      expect(load).toHaveBeenCalledTimes(1);
      expect(color.texture.source).toBe(linear.texture.source);
      color.dispose();
      expect(release).not.toHaveBeenCalled();
      linear.dispose();
      expect(release).toHaveBeenCalledTimes(1);
    } finally {
      setTextureAssetManager(null);
    }
  });

  it("holds a single decoded image until all consumers release it", () => {
    const close = vi.fn();
    const image = { width: 3, height: 5, close } as unknown as ImageBitmap;
    const source = texture.source({ image, ownership: "close" });
    const color = source.view({ colorSpace: "srgb" });
    const data = source.view({ colorSpace: "linear", wrapS: "repeat" });
    expect(color.texture.source).toBe(image);
    expect(data.texture.source).toBe(image);
    expect(color.wrapS).toBe("clamp");
    expect(color.colorSpace).toBe("srgb");
    expect(data.colorSpace).toBe("linear");
    source.update();
    source.update();
    expect(source.version).toBe(2);
    expect(color.sourceVersion).toBe(2);
    expect(data.sourceVersion).toBe(2);
    color.needsUpdate = true;
    expect(data.sourceVersion).toBe(3);
    source.dispose();
    color.dispose();
    expect(close).not.toHaveBeenCalled();
    data.dispose();
    source.dispose();
    expect(close).toHaveBeenCalledTimes(1);
  });

  it("updates atomically, and unpacks one view without writing through to another", () => {
    const source = texture.source({ width: 3, height: 5, data: new Uint8Array(60) });
    const straight = source.view(), premultiplied = source.view({ premultiplyAlpha: true });
    expect(() => source.update(new Uint8Array(59))).toThrow();
    expect(source.version).toBe(0);
    const pixels = new Uint8Array(60).fill(128);
    source.update(pixels);
    expect(premultiplied.texture.uploadPixels(premultiplied.texture.data!).slice(0, 4)).toEqual(new Uint8Array([64,64,64,128]));
    expect(straight.texture.data).toEqual(pixels);
    straight.dispose();
    premultiplied.dispose();
    source.dispose();
  });

  it("rebinds a mounted PBR material on UV, sampler, projection and alpha edits", () => {
    const handle = texture.data({ width: 3, height: 5, data: new Uint8Array(60) });
    const material = new TexturedPBRMaterial({ baseColorTexture: handle.texture });
    trackTextureSlot(material, "baseColor", handle);
    const revision = material.getRevision();
    refreshTextureSlots(material);
    expect(material.getRevision()).toBe(revision);
    handle.channel = 1;
    handle.matrix = [1, 0.5, 0, 0.25, 1, 0, 0.5, 1, 1];
    handle.wrapT = "repeat";
    handle.premultiplyAlpha = true;
    handle.mapping = texture.mapping({ mode: "refraction", projection: "cube-uv", refractionRatio: 0.8 });
    refreshTextureSlots(material);
    expect(material.getParameter("u_baseColorTextureTexCoord")).toBe(1);
    expect(material.getParameter("u_baseColorLinear")).toEqual([0,0.5,0.25,0]);
    expect(material.getParameter("u_baseColorTextureOffset")).toEqual([0.5,1]);
    expect(material.getParameter("u_baseColorMapping")).toEqual([2,1,0,0.8]);
    expect((material.getParameter("u_baseColorTexture") as TextureBinding).sampler.addressV).toBe("repeat");
    expect(handle.texture.needsUpdate).toBe(true);
    material.dispose();
    handle.dispose();
  });

  it("refreshes a mounted unlit checker and clears authored shear when the override is removed", () => {
    const handle = texture.data({ width: 3, height: 5, data: new Uint8Array(60) });
    const material = new TexturedUnlitMaterial({ texture: handle.texture });
    trackTextureSlot(material, "baseColor", handle);
    handle.channel = 1;
    handle.matrix = [1, 0.25, 0, -0.5, 1, 0, 0.125, 0.75, 1];
    handle.mapping = { mode: "reflection", projection: "cube-uv" };
    refreshTextureSlots(material);
    expect(material.getParameter("u_baseColorTextureTexCoord")).toBe(1);
    expect(material.getParameter("u_baseColorLinear")).toEqual([0, 0.25, -0.5, 0]);
    expect(material.getParameter("u_baseColorMapping")).toEqual([1, 1, 0, 0.98]);
    handle.channel = undefined;
    handle.matrix = undefined;
    handle.mapping = { mode: "uv" };
    refreshTextureSlots(material);
    expect(material.getParameter("u_baseColorTextureTexCoord")).toBe(0);
    expect(material.getParameter("u_baseColorLinear")).toEqual([0, 0, 0, 0]);
    expect(material.getParameter("u_baseColorMapping")).toEqual([0, 0, 0, 0]);
    material.dispose(); handle.dispose();
  });

  it("projects six reflected axes, orients longitude and applies Snell's ratio", () => {
    const axes = [[1,0,0],[0,1,0],[0,0,1],[-1,0,0],[0,-1,0],[0,0,-1]] as const;
    axes.forEach((axis, i) => {
      const uv = texture.mappingUV({ mode: "reflection", projection: "cube-uv" }, [0,0], [-axis[0],-axis[1],-axis[2]], axis);
      expect(uv).toEqual([(i%3 + 0.5)/3, i < 3 ? 0.25 : 0.75]);
    });
    const refracted = texture.mappingUV({ mode: "refraction", projection: "equirectangular", refractionRatio: 0.5 }, [0,0], [0.6,-0.8,0], [0,1,0]);
    expect(refracted[1]).toBeCloseTo(Math.asin(0.3)/Math.PI);
    expect(texture.mappingUV({ mode: "reflection", projection: "equirectangular", orientation: Math.PI / 2 }, [0,0], [-1,0,0], [1,0,0])[0]).toBeCloseTo(0.25);
  });
});
