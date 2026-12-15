import type { RenderMaterial, Renderer, RenderTarget, Texture } from "@aura3d/rendering";
import type { ScenePassOptions } from "./scenePass.js";

/** IDs use the four unorm bytes, normal is view space, velocity is signed in pixels. */
export type SceneChannel = "id" | "normal" | "velocity" | "material";
export interface SceneAttachment {
  readonly channel: SceneChannel;
  readonly format: "rgba8" | "rgba16f";
}

export interface SceneOutputOptions {
  /** Auxiliary planes following the scene colour. Four is the portable total attachment limit. */
  readonly channels: readonly SceneChannel[];
  /** Lower this to split draws for a constrained pipeline or attachment budget. */
  readonly maxAttachments?: number;
  /** Supply the geometry material writing these channels to locations starting at zero. */
  readonly material: (attachments: readonly SceneAttachment[]) => RenderMaterial;
  readonly onCost?: (cost: { sceneDraws: number; auxiliaryDraws: number; bytesPerPixel: number }) => void;
}

export function sceneAttachments(options: SceneOutputOptions): SceneAttachment[] {
  const { channels, maxAttachments = 3 } = options;
  if (!Number.isInteger(maxAttachments) || maxAttachments < 1 || maxAttachments > 4 ||
      channels.length < 1 || channels.length > 3 || new Set(channels).size !== channels.length ||
      channels.some(c => !["id", "normal", "velocity", "material"].includes(c))) throw new Error("POST_SCENE_CHANNELS");
  return channels.map(channel => ({ channel, format: channel === "id" ? "rgba8" : "rgba16f" }));
}

/** Owned by one live registration. No stale planes escape a failed or skipped frame. */
export function createSceneOutputs(renderer: Pick<Renderer, "device">, options: SceneOutputOptions, scopedViewport = false) {
  const channels = sceneAttachments(options);
  const device = renderer.device;
  // WebGPU's scissored clear is a single-output draw.
  const limit = scopedViewport && device.kind === "webgpu" ? 1 : options.maxAttachments ?? 3;
  const groups: { attachments: SceneAttachment[]; material: RenderMaterial; target?: RenderTarget }[] = [];
  for (const { format } of channels) {
    const support = device.getRenderTargetFormatSupport?.(format);
    if (support && (!support.renderable || !support.filterable)) throw new Error(`POST_SCENE_FORMAT:${format}`);
  }
  for (let i = 0; i < channels.length; i += limit) {
    const attachments = channels.slice(i, i + limit);
    const material = options.material(attachments);
    if (!material) throw new Error("POST_SCENE_MATERIAL");
    groups.push({ attachments, material });
  }
  const dispose = () => {
    for (const group of groups) {
      if (group.target && !group.target.disposed) group.target.dispose();
      delete group.target;
    }
  };
  return {
    dispose,
    draw(scene: ScenePassOptions, color: RenderTarget, render: (options: ScenePassOptions) => RenderTarget) {
      const textures: Record<string, Texture> = {};
      try {
        for (const group of groups) {
          const { attachments } = group;
          let target = group.target;
          if (!target || target.disposed || target.width !== color.width || target.height !== color.height) {
            if (target && !target.disposed) target.dispose();
            target = group.target = device.createRenderTarget({
              width: color.width, height: color.height, label: `post-scene:${scene.viewKey}:${attachments[0]!.channel}`,
              format: attachments[0]!.format, colorAttachments: attachments.map(({ format }) => ({ format }))
            });
          }
          const planes = target.colorTextures ?? [target.colorTexture];
          if (planes.length !== attachments.length || planes.some((t, i) => t.disposed || t.format !== attachments[i]!.format)) {
            throw new Error("POST_SCENE_ATTACHMENT_MISMATCH");
          }
          render({ ...scene, destination: target, override: group.material,
            clear: { color: "clear", depth: "clear", clearColor: [0, 0, 0, 0] } });
          attachments.forEach(({ channel }, index) => { textures[`a3d_scene_${channel}`] = planes[index]!; });
        }
        options.onCost?.({ sceneDraws: 1 + groups.length, auxiliaryDraws: groups.length,
          bytesPerPixel: channels.reduce((sum, c) => sum + (c.format === "rgba8" ? 4 : 8), 0) });
        return textures;
      } catch (error) {
        dispose();
        throw error;
      }
    }
  };
}
