// Tree-shakeable ESM public `geometry` namespace for `@aura3d/engine`.
//
// `load` and `parse` use the asset loaders. They come from their leaf module here, so every bundle has them exactly
// when it uses them; the lookup in `nodes/geometry.ts` only finds them once `fullSurface.ts` has run, which a bundler
// leaves out (until 6.5.2 both threw there).

import { geometry as core } from "../../agent-api/nodes/geometry.js";
import { geometry as loaders } from "@aura3d/assets/runtime";

type G = typeof core;

export const load: G["load"] = /* @__PURE__ */ (() => loaders.load)();
export const parse: G["parse"] = /* @__PURE__ */ (() => loaders.parse)();
export const define: G["define"] = ((...args: Parameters<G["define"]>) => core.define(...args)) as G["define"];
export const custom: G["custom"] = ((...args: Parameters<G["custom"]>) => core.custom(...args)) as G["custom"];
export const dynamic: G["dynamic"] = ((...args: Parameters<G["dynamic"]>) => core.dynamic(...args)) as G["dynamic"];
export const computeBounds: G["computeBounds"] = ((...args: Parameters<G["computeBounds"]>) => core.computeBounds(...args)) as G["computeBounds"];
export const computeNormals: G["computeNormals"] = ((...args: Parameters<G["computeNormals"]>) => core.computeNormals(...args)) as G["computeNormals"];
export const applyMatrix4: G["applyMatrix4"] = ((...args: Parameters<G["applyMatrix4"]>) => core.applyMatrix4(...args)) as G["applyMatrix4"];
export const edges: G["edges"] = ((...args: Parameters<G["edges"]>) => core.edges(...args)) as G["edges"];
export const wireframe: G["wireframe"] = ((...args: Parameters<G["wireframe"]>) => core.wireframe(...args)) as G["wireframe"];
export const convex: G["convex"] = ((...args: Parameters<G["convex"]>) => core.convex(...args)) as G["convex"];
export const toNonIndexed: G["toNonIndexed"] = ((...args: Parameters<G["toNonIndexed"]>) => core.toNonIndexed(...args)) as G["toNonIndexed"];
export const merge: G["merge"] = ((...args: Parameters<G["merge"]>) => core.merge(...args)) as G["merge"];
export const splitGroups: G["splitGroups"] = ((...args: Parameters<G["splitGroups"]>) => core.splitGroups(...args)) as G["splitGroups"];
export const multiMaterial: G["multiMaterial"] = ((...args: Parameters<G["multiMaterial"]>) => core.multiMaterial(...args)) as G["multiMaterial"];
export const translate: G["translate"] = ((...args: Parameters<G["translate"]>) => core.translate(...args)) as G["translate"];
export const scale: G["scale"] = ((...args: Parameters<G["scale"]>) => core.scale(...args)) as G["scale"];
export const rotate: G["rotate"] = ((...args: Parameters<G["rotate"]>) => core.rotate(...args)) as G["rotate"];
export const center: G["center"] = ((...args: Parameters<G["center"]>) => core.center(...args)) as G["center"];
export const computeBoundingSphere: G["computeBoundingSphere"] = ((...args: Parameters<G["computeBoundingSphere"]>) => core.computeBoundingSphere(...args)) as G["computeBoundingSphere"];
export const computeTangents: G["computeTangents"] = ((...args: Parameters<G["computeTangents"]>) => core.computeTangents(...args)) as G["computeTangents"];
export const fromPoints: G["fromPoints"] = ((...args: Parameters<G["fromPoints"]>) => core.fromPoints(...args)) as G["fromPoints"];
export const setIndex: G["setIndex"] = ((...args: Parameters<G["setIndex"]>) => core.setIndex(...args)) as G["setIndex"];
export const addGroup: G["addGroup"] = ((...args: Parameters<G["addGroup"]>) => core.addGroup(...args)) as G["addGroup"];
export const clearGroups: G["clearGroups"] = ((...args: Parameters<G["clearGroups"]>) => core.clearGroups(...args)) as G["clearGroups"];
export const setDrawRange: G["setDrawRange"] = ((...args: Parameters<G["setDrawRange"]>) => core.setDrawRange(...args)) as G["setDrawRange"];
export const sliceSolid: G["sliceSolid"] = ((...args: Parameters<G["sliceSolid"]>) => core.sliceSolid(...args)) as G["sliceSolid"];
export const impactCrumple: G["impactCrumple"] = ((...args: Parameters<G["impactCrumple"]>) => core.impactCrumple(...args)) as G["impactCrumple"];
export const buildUVAtlas: G["buildUVAtlas"] = ((...args: Parameters<G["buildUVAtlas"]>) => core.buildUVAtlas(...args)) as G["buildUVAtlas"];
