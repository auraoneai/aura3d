export const GRAPH_CLIPPING_GLSL = `
uniform vec4 u_a3dClipPlanes[8];
uniform vec4 u_a3dClipGroups[8];
uniform float u_a3dClipGroupCount;
bool auraGraphIsClipped(vec3 localPosition, vec3 worldPosition) {
  for (int g = 0; g < 8; g++) {
    if (float(g) >= u_a3dClipGroupCount) break;
    vec4 group = u_a3dClipGroups[g];
    vec3 point = group.w > 0.5 ? localPosition : worldPosition;
    bool anyMode = group.z > 0.5;
    bool retained = !anyMode;
    for (int p = 0; p < 8; p++) {
      if (float(p) < group.x || float(p) >= group.x + group.y) continue;
      bool inside = dot(u_a3dClipPlanes[p], vec4(point, 1.0)) >= 0.0;
      retained = anyMode ? (retained || inside) : (retained && inside);
    }
    if (!retained) return true;
  }
  return false;
}`;

export const GRAPH_CLIPPING_WGSL = `
fn auraGraphIsClipped(localPosition: vec3<f32>, worldPosition: vec3<f32>) -> bool {
  for (var g = 0u; g < 8u; g++) {
    if (f32(g) >= aura.u_a3dClipGroupCount) { break; }
    let group = aura.u_a3dClipGroups[g];
    let point = select(worldPosition, localPosition, group.w > 0.5);
    let anyMode = group.z > 0.5;
    var retained = !anyMode;
    for (var p = 0u; p < 8u; p++) {
      if (f32(p) < group.x || f32(p) >= group.x + group.y) { continue; }
      let inside = dot(aura.u_a3dClipPlanes[p], vec4<f32>(point, 1.0)) >= 0.0;
      if (anyMode) { retained = retained || inside; } else { retained = retained && inside; }
    }
    if (!retained) { return true; }
  }
  return false;
}`;
