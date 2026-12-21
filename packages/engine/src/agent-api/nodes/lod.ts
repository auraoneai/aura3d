import { lodOctahedralImpostor } from "../world/livingWorlds.js";
import { lodMeshlets } from "../packs/virtualGeometry.js";

/** Aura3D 6.4.2 — `lod.*` namespace: octahedral impostor billboards & Nanite-class meshlet DAG LODs. */
export const lod = Object.freeze({
  octahedralImpostor: lodOctahedralImpostor,
  meshlets: lodMeshlets
});
