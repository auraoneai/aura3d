/**
 * Whether a primitive material is built with sheen factors.
 *
 * The renderer selects the sheen lobe (`KHR_materials_sheen`: 5.5 KB of fragment shader with a 256-entry albedo table,
 * 10.6 KB with the shared lobe state a plain material needs for nothing else) for any material that is given a sheen
 * colour factor, or a sheen roughness above zero, whatever their values.
 * The compiler used to pass both for every `material.pbr`, a black colour and the 0.3 roughness default included, so a
 * material that authors no sheen compiled and ran the lobe to add exactly nothing: both of its shader blocks are guarded
 * by `max3(sheenColor) > 0.0`, and the colour is the factor times the map.
 *
 * False only when the resolved sheen colour is black and no `sheenRoughness` is authored: the material is then built
 * without sheen factors and its program carries no sheen lobe. An authored `sheenRoughness` keeps the factors (and the
 * lobe), so the authored value still reaches `u_sheenRoughnessFactor`. A primitive's sheen changes only by replacing
 * its material spec, which builds a new material, so a later sheen selects the lobe as before.
 */
export function primitiveCarriesSheen(sheenColor: readonly [number, number, number], authoredSheenRoughness: number | undefined): boolean {
  return authoredSheenRoughness !== undefined || sheenColor[0] > 0 || sheenColor[1] > 0 || sheenColor[2] > 0;
}
