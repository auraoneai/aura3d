// PRD-07 P3-T5 — C-36 node handler for `kind:"sky"`. Validates the
// AuraSkySpec union, publishes it onto the render source's `atmosphere.sky`
// field (the `prd07.sky` contributor hands it to the C-21 slot each frame),
// records feature("vfx.sky"), and degrades invalid specs with option-ignored.

import type { NodeHandler, RenderSourceContributions, SceneCompileContext } from "../../contracts/compiler";
import type { AuraSkyNode, AuraSkySpec } from "../../contracts/atmosphere";

// "hillaire": `sky.hillaire(...)`, drawn by the Hillaire multi-scattering sky program (WebGL2 + WebGPU); its
// `volumetricClouds` deck and `aerialPerspective` are drawn by the same contributor (`atmosphere/SkyClouds.ts`).
const SKY_MODELS = new Set(["preetham", "gradient", "hillaire", "hdri", "cubemap"]);

function validSkySpec(spec: AuraSkySpec | undefined): spec is AuraSkySpec {
  return Boolean(spec && typeof spec === "object" && "model" in spec && SKY_MODELS.has((spec as { model: string }).model));
}

export const skyNodeHandler: NodeHandler<{ readonly kind: "sky" }> = {
  kind: "sky",
  owner: "prd07",
  flag: "A3D_QR_VFX_SKY",
  compile(node: { readonly kind: "sky" }, ctx: SceneCompileContext, out: RenderSourceContributions) {
    const skyNode = node as unknown as AuraSkyNode;
    if (!validSkySpec(skyNode.spec)) {
      ctx.degrade({ code: "option-ignored", message: `sky node "${skyNode.name}" has an invalid AuraSkySpec (unknown model)` });
      return;
    }
    out.set("atmosphere", { sky: skyNode.spec });
    out.feature("vfx.sky" as never);
    // sky.hillaire({ volumetricClouds }) is drawn by the prd07.sky contributor from the spec (SkyClouds.ts).
    if (skyNode.spec.model === ("hillaire" as never) && (skyNode.spec as { readonly volumetricClouds?: unknown }).volumetricClouds) {
      out.feature("vfx.clouds" as never);
    }
  },
  update(node: { readonly kind: "sky" }, _handle, ctx: SceneCompileContext, out: RenderSourceContributions) {
    const skyNode = node as unknown as AuraSkyNode;
    if (!validSkySpec(skyNode.spec)) {
      ctx.degrade({ code: "option-ignored", message: `sky node "${skyNode.name}" has an invalid AuraSkySpec (unknown model)` });
      return;
    }
    out.set("atmosphere", { sky: skyNode.spec });
  }
};

/** Render-source field the prd07.sky contributor reads the `world.clouds` deck from (`atmosphere/SkyClouds.ts`). */
export const WORLD_CLOUDS_SOURCE_FIELD = "prd07.worldClouds";

interface WorldCloudsNodeLike {
  readonly kind: "world-clouds";
  readonly id?: string;
  readonly name?: string;
  readonly spec?: unknown;
}

function publishWorldClouds(node: WorldCloudsNodeLike, ctx: SceneCompileContext, out: RenderSourceContributions): void {
  if (!node.spec || typeof node.spec !== "object") {
    ctx.degrade({ code: "option-ignored", message: `world.clouds node "${node.name ?? node.id ?? "world-clouds"}" has no resolved spec` });
    return;
  }
  out.set(WORLD_CLOUDS_SOURCE_FIELD, { id: node.id, spec: node.spec });
}

/**
 * C-36 handler for `world.clouds(...)` nodes: publishes the resolved cloud spec on the render source; the prd07.sky
 * contributor raymarches it (lit by the scene's sky, or a neutral daylight sun without one) and applies its ground
 * shadows. One deck per scene: a later `world.clouds` node replaces an earlier one, and it replaces the sky's coupled
 * `sky.hillaire({ volumetricClouds })` deck.
 */
export const worldCloudsNodeHandler: NodeHandler<{ readonly kind: "world-clouds" }> = {
  kind: "world-clouds",
  owner: "prd07",
  compile(node, ctx, out) {
    publishWorldClouds(node as unknown as WorldCloudsNodeLike, ctx, out);
    out.feature("vfx.clouds" as never);
  },
  update(node, _handle, ctx, out) {
    publishWorldClouds(node as unknown as WorldCloudsNodeLike, ctx, out);
  }
};
