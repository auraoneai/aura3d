export const toonStyles = ["crosshatch", "stipple", "shaded", "outline"] as const;
export type ToonStyle = typeof toonStyles[number];

/** Keep the pattern in framebuffer pixels, independent of projection and object scale. */
export function toonInk(style: ToonStyle, wgsl: boolean): string {
  const scalar = wgsl ? "let" : "float";
  const vector = wgsl ? "let" : "vec2";
  const rgb = wgsl ? "vec3<f32>" : "vec3";
  const px = wgsl ? "fragCoord.xy / aura.u_clInkSpacing" : "gl_FragCoord.xy / u_clInkSpacing";
  const light = `  ${scalar} clLight = clamp(dot(clDirectDiffuse + clIndirect, ${rgb}(0.2126, 0.7152, 0.0722)), 0.0, 1.0);`;
  if (style === "outline") return `
  ${scalar} clFacing = abs(dot(N, V));
  ${scalar} clEdgeWidth = max(fwidth(clFacing), 0.001);
  outgoingLight = outgoingLight * smoothstep(0.26 - clEdgeWidth, 0.26 + clEdgeWidth, clFacing);`;
  if (style === "shaded") return `${light}
  ${scalar} clSoftness = max(fwidth(clLight), 0.02);
  outgoingLight = diffuseColor.rgb * (0.2 + 0.6 * smoothstep(0.35 - clSoftness, 0.35 + clSoftness, clLight)
    + 0.2 * smoothstep(0.8 - clSoftness, 0.8 + clSoftness, clLight));`;
  const pattern = style === "stipple" ? `
  ${scalar} clRadius = sqrt(1.0 - clLight) * 0.55;
  ${scalar} clDist = length(fract(clCell) - ${wgsl ? "vec2<f32>" : "vec2"}(0.5));
  ${scalar} clPaper = smoothstep(clRadius - clAA, clRadius + clAA, clDist);` : `
  ${scalar} clHatchA = abs(fract(clCell.x + clCell.y) - 0.5);
  ${scalar} clHatchB = abs(fract(clCell.x - clCell.y) - 0.5);
  ${scalar} clWidthA = 0.25 * (1.0 - clLight);
  ${scalar} clWidthB = 0.45 * max(0.6 - clLight, 0.0);
  ${scalar} clPaper = smoothstep(clWidthA - clAA, clWidthA + clAA, clHatchA)
    * mix(1.0, smoothstep(clWidthB - clAA, clWidthB + clAA, clHatchB), smoothstep(0.0, clAA, clWidthB));`;
  return `${light}
  ${vector} clCell = ${px};
  ${scalar} clAA = max(0.5 * fwidth(clCell.x + clCell.y), 0.0001);${pattern}
  outgoingLight = diffuseColor.rgb * mix(clPaper, 1.0, smoothstep(0.85, 1.0, clLight));`;
}
