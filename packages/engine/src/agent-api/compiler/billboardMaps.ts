import { Texture, TextureBinding, generateProceduralMaterialTexture, type UnlitMaterial } from "@aura3d/rendering";
import type { SceneCompileContext } from "../../contracts/compiler.js";
import { auraTextureRefTexture, texture } from "../nodes/texture.js";
import { auraTextureRefSampler, auraTextureRefTransform } from "../materials/textureBinding.js";
import type { AuraMaterialTextureInput, AuraTextureRef } from "../nodes/types.js";

/** Borrow live maps, own decoded assets and cancel outstanding work with the draw. */
export function billboardMaps(material: UnlitMaterial, sprite: boolean, nodeId: string, ctx: SceneCompileContext) {
  const slots = new Map<string, { input?: AuraMaterialTextureInput; ref?: AuraTextureRef; owned?: Texture;
    cancel?: AbortController; signature?: string; backing?: Texture }>();
  function release(key: string) {
    const slot = slots.get(key);
    slots.delete(key);
    slot?.cancel?.abort();
    slot?.owned?.dispose();
  }
  function sync(key: string, input: AuraMaterialTextureInput | undefined, mask: boolean) {
    let slot = slots.get(key);
    if (!slot && !input && !(sprite && !mask && slots.has("u_billboardMask"))) return;
    const report = (error: unknown) => ctx.degrade({ code: "option-ignored", nodeId,
      message: `${sprite ? "sprite" : "points"}.${mask ? "alphaMap" : "map"}: ${error instanceof Error ? error.message : String(error)}` });
    if (!slot || slot.input !== input) {
      release(key);
      const current: NonNullable<typeof slot> = { input };
      slots.set(key, current);
      slot = current;
      if (input?.kind === "aura-texture-ref") current.ref = input;
      else if (input?.kind === "aura-asset-ref") {
        const cancel = current.cancel = new AbortController();
        void texture.load(input.url, { signal: cancel.signal, colorSpace: mask ? "linear" : "srgb", flipY: false,
          request: { ...input.request, integrity: input.integrity ?? input.request?.integrity }
        }).then(handle => {
          if (cancel.signal.aborted || material.disposed) { handle.dispose(); return; }
          current.owned?.dispose();
          current.ref = handle;
          current.owned = auraTextureRefTexture(handle) ?? undefined;
          sync(key, input, mask);
        }).catch(error => { if (!cancel.signal.aborted) report(error); });
      } else if (input?.kind === "aura-procedural-texture") {
        try {
          const generated = generateProceduralMaterialTexture(input.texture, input);
          current.owned = new Texture({ width: generated.width, height: generated.height, data: generated.data,
            colorSpace: mask ? "linear" : "srgb", label: nodeId + key });
        } catch (error) { report(error); }
      }
    }
    const ref = slot.ref;
    const live = ref && auraTextureRefTexture(ref);
    const embedded = (ref as { texture?: unknown } | undefined)?.texture;
    const borrowed = embedded instanceof Texture && !embedded.disposed ? embedded : undefined;
    if (ref && !live && !borrowed && slot.signature !== "disposed") {
      report(new Error(`Texture ${ref.id} is disposed or unavailable`));
      slot.signature = "disposed";
    }
    const backing = live ?? borrowed ?? (slot.owned && !slot.owned.disposed ? slot.owned :
      (slot.owned = new Texture({ width: 1, height: 1, data: new Uint8Array([255,255,255,255]), label: nodeId + key })));
    const signature = live && ref ? [ref.wrapS,ref.wrapT,ref.minFilter,ref.magFilter,ref.anisotropy,ref.repeat,ref.offset,
      ref.center,ref.rotation,ref.matrix].join("|") : ref ? "disposed" : "";
    if (slot.backing === backing && slot.signature === signature) return;
    slot.signature = signature;
    slot.backing = backing;
    const transform = live && ref ? auraTextureRefTransform(ref) : undefined;
    const sampler = live && ref ? auraTextureRefSampler(ref) : undefined;
    material.setParameter(key, new TextureBinding({ name: sprite && !mask ? "u_baseColorMap" : key, texture: backing, sampler, transform }));
    material.setParameter(key + "Offset", transform?.offset ?? [0, 0]);
    material.setParameter(key + "Scale", transform?.scale ?? [1, 1]);
    material.setParameter(key + "Rotation", transform?.rotation ?? 0);
    if (key === "u_pointMap") material.setParameter("u_pointTransformed", transform ? 1 : 0);
  }
  return {
    update(map?: AuraMaterialTextureInput, alpha?: AuraMaterialTextureInput) {
      sync("u_billboardMask", alpha, true);
      sync(sprite ? "u_baseColorTexture" : "u_pointMap", map, false);
    },
    dispose() { for (const key of slots.keys()) release(key); }
  };
}
