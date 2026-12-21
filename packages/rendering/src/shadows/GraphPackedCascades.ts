/**
 * Portable graph receivers of a packed `shadows.vsm` clipmap (5..8 levels, two per cascade texture,
 * `VirtualShadowClipmap.ts` `vsmLevelLayout`): levels 4..7 keep their far splits in `u_graphCascadeSplits2`. Emitted
 * only inside the graph's `cascadepacked` shadow block, so graph programs with four or fewer cascades are unchanged.
 */
export const GRAPH_PACKED_CASCADE_SELECT_GLSL = `float auraGraphCascadeFar(int cascade) {
  return cascade < 4 ? u_graphCascadeSplits[cascade] : u_graphCascadeSplits2[cascade - 4];
}
int auraGraphCascadeIndex8(float depth, int count) {
  int cascade = 0;
  for (int i = 0; i < 7; ++i) {
    if (i + 1 >= count || depth <= auraGraphCascadeFar(i)) break;
    cascade += 1;
  }
  return cascade;
}`;

export const GRAPH_PACKED_CASCADE_SELECT_WGSL = `fn auraGraphCascadeFar(cascade: u32) -> f32 {
  if (cascade < 4u) { return aura.u_graphCascadeSplits[cascade]; }
  return aura.u_graphCascadeSplits2[cascade - 4u];
}
fn auraGraphCascadeIndex8(depth: f32, count: i32) -> u32 {
  var cascade = 0u;
  for (var i = 0u; i < 7u; i++) {
    if (i32(i + 1u) >= count || depth <= auraGraphCascadeFar(i)) { break; }
    cascade += 1u;
  }
  return cascade;
}`;
