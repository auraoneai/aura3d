/**
 * PRD-03 §8.8 — S7 motion blur, McGuire 2012 tile reconstruction (WebGL2).
 *
 *   Pass 1 MB_TILE_MAX_GLSL   — per MB_TILE_SIZE tile: the velocity with the
 *                               largest magnitude (direction preserved). The
 *                               driver runs it twice, along the rows and then
 *                               along the columns (MB_TILE_SPAN).
 *   Pass 2 MB_NEIGHBOR_GLSL   — max of the 3×3 tile neighborhood so a fast
 *                               object bleeds onto still pixels beside it.
 *   Pass 3 MB_RECONSTRUCT_GLSL — per pixel: taps along the neighbor-max
 *                               direction. A tap in front of the pixel counts
 *                               as far as its own motion reaches (a mover
 *                               smears over still background), a tap behind it
 *                               as far as the pixel's motion reaches (the
 *                               background shows through a moving edge), with
 *                               a 0.05 m soft depth compare between the two.
 *
 * Velocity enters in UV units per frame; the driver scales it by
 * `shutter · (targetFrameTime / actualFrameTime)` (C-23 timeScale goes into
 * the authored shutter before it reaches this pass) and clamps to
 * `maxBlurPx`.
 */

const HEADER = `#version 300 es
precision highp float;
precision highp int;
`;

export const MB_TILE_MAX_GLSL = /* glsl */ `${HEADER}
#ifndef MB_TILE_SPAN
#define MB_TILE_SPAN ivec2(MB_TILE_SIZE)
#endif
uniform highp sampler2D u_velocity; // dilated velocity (.rg), render res
out vec4 o_color;

void main() {
  ivec2 tile = ivec2(gl_FragCoord.xy);
  ivec2 size = textureSize(u_velocity, 0);
  vec4 best = vec4(0.0);
  float mag = 0.0;
  const ivec2 span = MB_TILE_SPAN;
  for (int y = 0; y < span.y; y += 1) for (int x = 0; x < span.x; x += 1) {
    ivec2 p = tile * span + ivec2(x, y);
    if (p.x >= size.x || p.y >= size.y) continue;
    vec2 v = texelFetch(u_velocity, p, 0).rg;
    float m = dot(v.xy, v.xy);
    if (m > mag) { mag = m; best = vec4(v, vec2(p)); }
  }
  o_color = best;
}
`;

export const MB_NEIGHBOR_GLSL = /* glsl */ `${HEADER}
uniform highp sampler2D u_tileMax;
out vec4 o_color;

void main() {
  ivec2 tile = ivec2(gl_FragCoord.xy);
  ivec2 size = textureSize(u_tileMax, 0);
  vec4 best = vec4(0.0);
  float mag = 0.0;
  for (int y = -1; y <= 1; y += 1) for (int x = -1; x <= 1; x += 1) {
    vec4 v = texelFetch(u_tileMax, clamp(tile + ivec2(x, y), ivec2(0), size - 1), 0);
    float m = dot(v.xy, v.xy);
    if (m > mag) { mag = m; best = v; }
  }
  o_color = best;
}
`;

export const MB_RECONSTRUCT_GLSL = /* glsl */ `${HEADER}
uniform highp sampler2D u_color;
uniform highp sampler2D u_velocity;     // dilated velocity (.rg)
uniform highp sampler2D u_neighbor;     // 3x3 tile max
uniform highp sampler2D u_linearDepth;  // .r = viewZ metres
uniform float u_shutter;                // authored shutter · frameTime scale
uniform float u_maxBlurPx;
uniform int u_samples;                  // bounded to [1, 16]
uniform int u_tileSize;
uniform int u_frameIndex;               // reserved for binding compatibility
out vec4 o_color;

// Velocity is UV/frame; clamp its magnitude in actual pixels, so the cap
// also holds on non-square targets. Scale via the largest component to avoid
// overflow while normalizing very large, finite velocities.
vec2 mbPixels(vec2 velocity, ivec2 size) {
  vec2 px = clamp(velocity, vec2(-1e10), vec2(1e10)) * clamp(u_shutter, -1e10, 1e10) * vec2(size);
  float component = max(abs(px.x), abs(px.y));
  if (component == 0.0) return vec2(0.0);
  vec2 direction = px / component;
  float maxLen = clamp(u_maxBlurPx, 0.0, 2.0 * length(vec2(size)));
  return direction * min(component, maxLen / length(direction));
}
float mbCone(float d, float reach) { return clamp(1.0 - d / max(reach, 1e-4), 0.0, 1.0); }
float mbCylinder(float d, float reach) { return 1.0 - smoothstep(0.95 * reach, 1.05 * reach + 1e-4, d); }

void main() {
  ivec2 size = textureSize(u_color, 0);
  ivec2 pixel = clamp(ivec2(gl_FragCoord.xy), ivec2(0), size - 1);
  vec4 src = texelFetch(u_color, pixel, 0);
  ivec2 depthSize = textureSize(u_linearDepth, 0);
  ivec2 depthMax = depthSize - 1;
  // Multiply by the bounded scale, avoiding the pixel × dimension intermediate.
  vec2 depthScale = vec2(depthSize) / vec2(size);
  ivec2 depthPixel = clamp(ivec2((vec2(pixel) + 0.5) * depthScale), ivec2(0), depthMax);
  ivec2 neighborMax = textureSize(u_neighbor, 0) - 1;
  ivec2 tile = clamp(depthPixel / max(u_tileSize, 1), ivec2(0), neighborMax);
  vec2 neighbor = mbPixels(texelFetch(u_neighbor, tile, 0).rg, size);
  float blurLength = length(neighbor);
  // One tap per pixel of the blur is enough: a short blur takes fewer than the authored count.
  int samples = min(clamp(u_samples, 1, 16), int(ceil(blurLength)) + 1);
  // Avoid a zero denominator, extra reads, and any change to a one-tap image.
  if (blurLength < 0.5 || samples == 1) { o_color = src; return; }
  float zSelf = texelFetch(u_linearDepth, depthPixel, 0).r;
  float reachSelf = 0.5 * length(mbPixels(texelFetch(u_velocity, depthPixel, 0).rg, size));

  float wsum = 1.0 / max(reachSelf, 0.5);
  vec4 sum = src * wsum;
  for (int i = 0; i < samples; i += 1) {
    // Midpoints form symmetric pairs around zero for odd and even counts.
    float t = (float(i) + 0.5) / float(samples) - 0.5;
    float d = blurLength * abs(t);
    // The colour is filtered at the tap's own place; its motion and depth are those of the pixel it lies in.
    vec2 pos = clamp(vec2(pixel) + neighbor * t, vec2(0.0), vec2(size - 1));
    ivec2 depthTap = clamp(ivec2((floor(pos + 0.5) + 0.5) * depthScale), ivec2(0), depthMax);
    float reachTap = 0.5 * length(mbPixels(texelFetch(u_velocity, depthTap, 0).rg, size));
    // Neither motion reaches this tap: its weight is zero whatever its depth and colour are.
    if (d >= 1.05 * max(reachTap, reachSelf) + 1e-4) continue;
    float ahead = (zSelf - texelFetch(u_linearDepth, depthTap, 0).r) / 0.05;
    float w = clamp(1.0 + ahead, 0.0, 1.0) * mbCone(d, reachTap) + clamp(1.0 - ahead, 0.0, 1.0) * mbCone(d, reachSelf)
      + 2.0 * mbCylinder(d, reachTap) * mbCylinder(d, reachSelf);
    vec4 sampleColor = textureLod(u_color, (pos + 0.5) / vec2(size), 0.0);
    if (src.a <= 1.0) sampleColor.a = clamp(sampleColor.a, 0.0, 1.0);
    sum += sampleColor * w;
    wsum += w;
  }
  // Values above one carry the renderer's indirect-light tag, not opacity.
  // Keep that tag at the center while filtering ordinary premultiplied alpha.
  vec4 filtered = sum / wsum;
  o_color = src.a > 1.0 ? vec4(filtered.rgb, src.a) : filtered;
}
`;
