// three.js r187 parity, step s04: material flags that select a program variant and are not render state.
//
// `flatShading` (three.js `Material.flatShading`): the generated lit programs already have a flat-normal variant on
// both back ends (GLSL `a3dFlatNormal`, WGSL `cross(dpdy, dpdx)`), selected by the `u_flatShading` material
// parameter. This module carries the spec flag to that parameter for the material a primitive is drawn with.

import { PortableShaderMaterial, setMaterialWireframe, type Material } from "@aura3d/rendering";
import type { AuraMaterialSpec } from "../nodes/types.js";

/** The material parameter the program generator reads to select the flat-normal variant. */
export const MATERIAL_FLAT_SHADING_PARAM = "u_flatShading";

/**
 * Writes the spec's `flatShading` flag onto `material` (only on change, so it is cheap to call every frame).
 * Unlit materials are left alone, since they have no lighting normal, and so are custom-shader materials, which
 * compute their own normal. Returns true when a parameter was written.
 */
export function applyMaterialShadingFlags(material: Material | undefined, spec: AuraMaterialSpec | undefined): boolean {
  if (!material || material.disposed) return false;
  // r187 parity (s04b): `wireframe` (three.js `Material.wireframe`) applies to every material class, custom-shader
  // materials included (their spec carries it under `custom`).
  const wireframe = setMaterialWireframe(material, spec?.wireframe === true || spec?.custom?.wireframe === true);
  if (material instanceof PortableShaderMaterial) return wireframe;
  const wanted = spec?.flatShading === true && spec.unlit !== true;
  const current = material.getParameter(MATERIAL_FLAT_SHADING_PARAM) === 1;
  if (wanted === current) return wireframe;
  material.setParameter(MATERIAL_FLAT_SHADING_PARAM, wanted ? 1 : 0);
  return true;
}
