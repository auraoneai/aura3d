// three.js r187 parity, step s04b: `Material.wireframe`.
//
// A material carries the flag the way it carries flat shading (`u_flatShading`): as the parameter `u_a3dWireframe`
// (1 = on), which no program declares, so the program and its uniforms are the ones the material had. A
// custom-shader material accepts only the uniforms its program declares, so for those the flag is kept beside the
// material. The forward pass asks this module for the item to draw: with the flag on it is the same item with the
// edge-line geometry of its mesh (`geometry/WireframeGeometry.ts`), which shares the mesh's vertex streams and is
// drawn as a line list by both back ends with the material's own program. Culling is turned off for it, since a
// line has no facing, and a polygon offset is dropped, since it applies to filled triangles only. Shadow passes
// keep the solid mesh.

import { wireframeGeometryFor } from "../geometry/WireframeGeometry";
import type { Material, RenderState } from "../Material";
import { PortableShaderMaterial } from "../PortableShaderMaterial";
import type { RenderItem } from "../ForwardPass";

/** The material parameter that turns wireframe drawing on (1) or off (0 or unset). */
export const MATERIAL_WIREFRAME_PARAM = "u_a3dWireframe";

/** Custom-shader materials drawn as wireframe (they have no place for an undeclared parameter). */
const wireframeShaderMaterials = new WeakSet<object>();

/** Turns wireframe drawing of `material` on or off. Returns true when the flag changed. */
export function setMaterialWireframe(material: Material, wireframe: boolean): boolean {
  if (material instanceof PortableShaderMaterial) {
    if (wireframeShaderMaterials.has(material) === wireframe) return false;
    if (wireframe) wireframeShaderMaterials.add(material);
    else wireframeShaderMaterials.delete(material);
    return true;
  }
  if ((material.getParameter(MATERIAL_WIREFRAME_PARAM) === 1) === wireframe) return false;
  material.setParameter(MATERIAL_WIREFRAME_PARAM, wireframe ? 1 : 0);
  return true;
}

/** True when `material` (a material, or an instance of one) is drawn as wireframe. */
export function materialDrawsWireframe(material: RenderItem["material"]): boolean {
  if (material === undefined) return false;
  if (material.getParameter(MATERIAL_WIREFRAME_PARAM) === 1) return true;
  const base = (material as { readonly baseMaterial?: object }).baseMaterial ?? material;
  return wireframeShaderMaterials.has(base);
}

const lineStates = new WeakMap<RenderState, RenderState>();

/**
 * The render state the edge lines of a material are drawn with: the material's own state without culling (a line
 * has no facing) and without polygon offset (it applies to filled triangles; WebGPU rejects a depth bias on lines).
 * One state per material state, so the pipeline it selects is created once.
 */
export function wireframeLineState(state: RenderState): RenderState {
  let lines = lineStates.get(state);
  if (!lines) {
    const { polygonOffset: _polygonOffset, ...rest } = state;
    lines = { ...rest, cullMode: "none" };
    lineStates.set(state, lines);
  }
  return lines;
}

const wireframeItems = new WeakMap<RenderItem, RenderItem>();

/**
 * The item to draw for `item`: `undefined` when its material does not ask for wireframe or its geometry has no
 * triangles, else a copy of the item with the edge-line geometry. The copy is cached per source item while the
 * edge-line geometry stays the same, so a steady frame allocates nothing.
 */
export function wireframeRenderItem(item: RenderItem): RenderItem | undefined {
  if (!materialDrawsWireframe(item.material)) return undefined;
  const geometry = wireframeGeometryFor(item.geometry);
  if (!geometry) return undefined;
  const cached = wireframeItems.get(item);
  if (cached && cached.geometry === geometry) return cached;
  // A draw range counts triangle corners of the solid mesh; the lines are a different index list.
  const { drawRange: _drawRange, shadowGeometry: _shadowGeometry, ...rest } = item;
  const lines: RenderItem = { ...rest, geometry };
  wireframeItems.set(item, lines);
  return lines;
}
