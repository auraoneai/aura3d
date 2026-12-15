import { Texture } from "@aura3d/rendering";

export function createTextureView(original: Texture): Texture {
  return new Texture({
    width: original.width, height: original.height, colorSpace: original.colorSpace,
    ...(original.source ? { source: original.source } : { data: original.data!, copyCpuData: false }),
    dynamic: true, flipY: original.flipY, generateMipmaps: original.generateMipmaps, label: "texture.source.view"
  });
}
