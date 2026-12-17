import { lodOctahedralImpostor } from "../world/livingWorlds.js";
import { lodMeshlets } from "./virtualGeometry.js";

/** Aura3D 6.4.0 — `lod.*` namespace: octahedral impostor billboards & Nanite-class meshlet DAG LODs. */
export const lod = Object.freeze({
  octahedralImpostor: lodOctahedralImpostor,
  meshlets: lodMeshlets
});
