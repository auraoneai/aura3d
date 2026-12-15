/** Shared by graph and PBR receivers. Clamp each tap to the selected cube
 * face before snapping to its texel centre, including on comparison samplers. */
export function localFilterGlsl(compare: string, nearest: string) {
  return `
float a3dLocalFilter(vec2 uv, float reference, vec4 rect, float flags) {
  int code = int(flags) / 4;
  if (code == 0) return ${compare};
  vec2 texel = u_localShadowAtlasTexel;
  int side = code == 1 ? 1 : (code % 2 == 1 ? 5 : 3);
  float stepSize = float(code / 2) / (256.0 * float(max(1, side / 2)));
  float visibility = 0.0;
  for (int i = 0; i < side * side; ++i) {
    vec2 offset = (vec2(i % side, i / side) - float(side / 2)) * stepSize;
    vec2 tap = clamp(uv + offset * texel, rect.xy + 0.5 * texel, rect.xy + rect.zw - 0.5 * texel);
    tap = (floor(tap / texel) + 0.5) * texel;
    visibility += ${nearest};
  }
  return visibility / float(side * side);
}
`;
}

export function localFilterWgsl(prefix: string, texel: string) {
  return `
fn a3dLocalFilter(uv: vec2f, reference: f32, rect: vec4f, flags: f32) -> f32 {
  let code = i32(flags) / 4;
  if (code == 0) { return ${prefix}AtlasCompare(uv, reference); }
  let texel = ${texel};
  let side = select(select(3, 5, code % 2 == 1), 1, code == 1);
  let stepSize = f32(code / 2) / (256.0 * f32(max(1, side / 2)));
  var visibility = 0.0;
  for (var i = 0; i < side * side; i += 1) {
    let offset = (vec2f(f32(i % side), f32(i / side)) - vec2f(f32(side / 2))) * stepSize;
    let tap = clamp(uv + offset * texel, rect.xy + 0.5 * texel, rect.xy + rect.zw - 0.5 * texel);
    let center = (floor(tap / texel) + vec2f(0.5)) * texel;
    visibility += a3dShadowVisibility(${prefix}AtlasDepth(center), reference);
  }
  return visibility / f32(side * side);
}
`;
}
