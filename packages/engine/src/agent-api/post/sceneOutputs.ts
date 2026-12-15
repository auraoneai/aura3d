import { sceneGuideHistory } from "./sceneGuides.js";
import type { RenderItem, RenderMaterial, Renderer, RenderTarget, Texture } from "@aura3d/rendering";
import type { drawScenePass, ScenePassOptions } from "./scenePass.js";

/**
 * ID is little-endian RGBA8. Normal stores view-space N * (1 + metallic) and
 * positive view depth (zero = uncovered). Material stores linear RGB F0 and
 * roughness. Velocity is current minus previous in signed texture pixels.
 */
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
  /** Defaults to a stable nonzero uint32 per temporal object key and instance. */
  readonly objectId?: (item: RenderItem, instance: number) => number;
  /** Optional custom MRT writer. Without it, use the original masked or opaque PBR draw for each guide. */
  readonly material?: (attachments: readonly SceneAttachment[]) => RenderMaterial;
  readonly onCost?: (cost: { sceneDraws: number; auxiliaryDraws: number; bytesPerPixel: number; auxiliaryItemDraws?: number; submittedAuxiliaryDraws?: number }) => void;
}

export function sceneAttachments(options: SceneOutputOptions): SceneAttachment[] {
  const { channels, maxAttachments = 4 } = options;
  if (!Number.isInteger(maxAttachments) || maxAttachments < 1 || maxAttachments > 4 ||
      channels.length < 1 || channels.length > 4 || new Set(channels).size !== channels.length ||
      channels.some(c => !["id", "normal", "velocity", "material"].includes(c))) throw new Error("POST_SCENE_CHANNELS");
  return channels.map(channel => ({ channel, format: channel === "id" ? "rgba8" : "rgba16f" }));
}

/** Owned by one live registration. No stale planes escape a failed or skipped frame. */
export function createSceneOutputs(renderer: Pick<Renderer, "device">, options: SceneOutputOptions, scopedViewport = false) {
  const channels = sceneAttachments(options);
  const device = renderer.device;
  // WebGPU's scissored clear is a single-output draw.
  const history = sceneGuideHistory();
  const limits = device.getDiagnostics?.().deviceCapabilities?.limits;
  const limit = !options.material || (scopedViewport && device.kind === "webgpu") ? 1 : Math.min(
    options.maxAttachments ?? 4, limits?.maxColorAttachments ?? 4, limits?.MAX_DRAW_BUFFERS ?? 4,
    Math.floor((limits?.maxColorAttachmentBytesPerSample ?? 32) / 8));
  if (!Number.isInteger(limit) || limit < 1) throw new Error("POST_SCENE_ATTACHMENT_BUDGET");
  const published: { target: RenderTarget; index: number }[] = [];
  const groups: { attachments: SceneAttachment[]; material: RenderMaterial | undefined; target?: RenderTarget }[] = [];
  for (const { format } of channels) {
    const support = device.getRenderTargetFormatSupport?.(format);
    if (support && (!support.renderable || !support.filterable)) throw new Error(`POST_SCENE_FORMAT:${format}`);
  }
  for (let i = 0; i < channels.length; i += limit) {
    const attachments = channels.slice(i, i + limit);
    const material = options.material?.(attachments);
    if (options.material && !material) throw new Error("POST_SCENE_MATERIAL");
    groups.push({ attachments, material });
  }
  const reset = () => {
    published.length = 0;
    history.reset();
  };
  const dispose = () => {
    reset();
    for (const group of groups) {
      if (group.target && !group.target.disposed) group.target.dispose();
      delete group.target;
    }
  };
  return {
    dispose, reset,
    planes: () => published,
    draw(scene: ScenePassOptions, color: RenderTarget, render: typeof drawScenePass) {
      const textures: Record<string, Texture> = {};
      published.length = 0;
      try {
        if (scene.stencilWriter) throw new Error("POST_SCENE_STENCIL_OUTPUTS");
        const prepared = options.material ? undefined : history.prepare({ ...scene, outputs: options }, color);
        let submitted: number | undefined;
        let pending = false;
        for (const group of groups) {
          const { attachments } = group;
          let target = group.target;
          if (!target || target.disposed || target.width !== color.width || target.height !== color.height) {
            if (target && !target.disposed) target.dispose();
            target = group.target = device.createRenderTarget({
              width: color.width, height: color.height, depth: true, label: `post-scene:${scene.viewKey}:${attachments[0]!.channel}`,
              format: attachments[0]!.format, colorAttachments: attachments.map(({ format }) => ({ format }))
            });
          }
          const planes = target.colorTextures ?? [target.colorTexture];
          if (planes.length !== attachments.length || planes.some((t, i) => t.disposed || t.format !== attachments[i]!.format)) {
            throw new Error("POST_SCENE_ATTACHMENT_MISMATCH");
          }
          const { override, inputSpace: _space, loadOp: _load, ...settings } = scene;
          const channel = attachments[0]!.channel;
          const { scene: graph, collectRenderItems, ...explicit } = scene.scene;
          const source = prepared ? {
            ...explicit, environmentBackground: false as const, staticBatching: false as const, staticMeshConsolidation: false as const,
            renderItems: prepared.objects.map(item => ({ ...item, sceneGuide: { ...item.sceneGuide!, channel } }))
          } : scene.scene;
          render({ ...settings, scene: source, destination: target, ...(group.material ? { override: group.material } : {}),
            clear: { color: "clear", depth: "clear", clearColor: [0, 0, 0, 0] } }, frame => {
            submitted = (submitted ?? 0) + frame.drawCalls;
            if (frame.pendingProgramDraws?.count) pending = true;
          });
          attachments.forEach(({ channel }, index) => { published.push({ target, index }); textures[`a3d_scene_${channel}`] = planes[index]!; });
        }
        options.onCost?.({ ...(submitted !== undefined ? { submittedAuxiliaryDraws: submitted } : {}), ...(prepared ? { auxiliaryItemDraws: prepared.objects.length * groups.length } : {}), sceneDraws: 1 + groups.length, auxiliaryDraws: groups.length,
          bytesPerPixel: channels.reduce((sum, c) => sum + (c.format === "rgba8" ? 4 : 8), 0) });
        // Pending programs may leave the previous image untouched. Never publish a partial set.
        if (pending) { reset(); return {}; }
        prepared?.commit();
        return textures;
      } catch (error) {
        dispose();
        throw error;
      }
    }
  };
}
