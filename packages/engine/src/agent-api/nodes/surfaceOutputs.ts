// Render-item outputs of a material spec, used by the compiler.
import type { AuraMaterialSpec } from "./types.js";
import type { RenderItem } from "@aura3d/rendering";

const NO_OUTPUTS = Object.freeze({});

/** Leave geometry and source textures on their native renderer paths. */
export function surfaceOutputs(spec?: AuraMaterialSpec): Pick<RenderItem, "depthOutput" | "shadowLightIds"> {
  if (spec?.kind === "depth-preview" && spec.depthPreview) {
    const { near, far, packing = "normalized" } = spec.depthPreview;
    return { depthOutput: { near, far, packing, ...(spec.alphaCutoff === undefined ? {} : { alphaCutoff: spec.alphaCutoff }) } };
  }
  return spec?.shadowLightIds ? { shadowLightIds: spec.shadowLightIds } : NO_OUTPUTS;
}
