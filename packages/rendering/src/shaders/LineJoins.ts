// The sign is the side. Both vertices on each end carry the same segment mask,
// so perspective interpolation never mixes the two end styles.
export const lineJoinVertex = `flat out vec2 v_roundEnds;`;
export const lineJoinFragment = `flat in vec2 v_roundEnds;`;
export const lineJoinExpansion = `
  float mask = abs(a_lineCorner.x) - 1.0;
  vec2 internalEnds = vec2(mod(mask, 2.0), mod(floor(mask / 2.0), 2.0));
  float roundJoin = step(4.0, mask);
  v_roundEnds = mix(vec2(u_lineRoundCaps), vec2(roundJoin), internalEnds);
  float capEnabled = mix(max(u_lineSquareCaps, u_lineRoundCaps), roundJoin, mix(internalEnds.x, internalEnds.y, along));`;
export const lineSide = "sign(a_lineCorner.x)";
export const lineRoundTest = "(v_lineCap.y < 0.0 ? v_roundEnds.x : v_roundEnds.y) > 0.5";
