/**
 * PRD-03 §8.7 — S6 depth of field (WebGL2).
 *
 * Circle of confusion in pixels (thin-lens, all lengths in mm):
 *
 *   cocPx = A · f · (z − zf) / (z · (zf − f)) · (heightPx / sensorMm)
 *
 * with A = f / N (aperture diameter). Worked anchor (PRD): f=50 mm, N=2.8,
 * zf=3 m, z=30 m on a 1080 px frame → |coc| ≈ 12.3 px.
 *
 * Passes:
 *   DOF_PREFILTER_GLSL — half-res: rgb = 2×2 box of the HDR color, a = signed cocPx
 *     (positive = far field, negative = near field), clamped to maxBlurPx.
 *   DOF_NEAR_TILE_GLSL — 8 px tiles of the half-res map: maximum near-field
 *     magnitude (−min(coc)) so the gather can dilate foreground bokeh.
 *   DOF_GATHER_GLSL   — half-res Vogel-disc gather, DOF_RINGS rings ×8 taps;
 *     near tiles bound the search and each foreground disc controls its spread.
 *   DOF_COMPOSITE_GLSL — full-resolution blend with near-edge protection.
 *
 * GU47 E-C (EC-8) tilt-shift band mode (`u_tiltShift.w = 1`): the CoC comes
 * from the screen position instead of depth. `t` is the distance across the
 * band (frame-height units, 0 = top edge, 1 = bottom edge, rotated by
 * `angle` about the frame centre); pixels within `bandWidth / 2` of
 * `bandCenter` stay sharp and the blur ramps linearly to `maxBlurPx` over
 * `max(0.05, (1 − bandWidth) / 2)`. Band-mode CoC is far-field (positive)
 * on both sides, so no near-field dilation bleeds over the sharp band, and
 * the sky blurs like everything else. `u_tiltShift.w = 0` is the thin-lens
 * path above, unchanged.
 */

import { POST_COMMON_GLSL } from "./common.glsl.js";

const HEADER = `#version 300 es
precision highp float;
precision highp int;
`;

export const DOF_PREFILTER_GLSL = /* glsl */ `${HEADER}
uniform highp sampler2D u_color;
uniform highp sampler2D u_linearDepth;
uniform float u_focusDistance;  // metres
uniform float u_focalLengthMm;
uniform float u_fStop;
uniform float u_sensorHeightMm;
uniform float u_frameHeightPx;  // full-res height
uniform float u_maxBlurPx;
uniform vec4 u_tiltShift;       // GU47: x band centre (0 top, 1 bottom), y band width, z angle (rad), w 1 = band mode
out vec4 o_color;

${POST_COMMON_GLSL}

float tiltShiftCocPx(ivec2 base, ivec2 fullSize) {
  vec2 uv = (vec2(base) + 1.0) / vec2(fullSize);
  float aspect = float(fullSize.x) / float(max(fullSize.y, 1));
  vec2 p = vec2((uv.x - 0.5) * aspect, (1.0 - uv.y) - 0.5);
  float t = dot(p, vec2(-sin(u_tiltShift.z), cos(u_tiltShift.z))) + 0.5;
  float halfBand = 0.5 * clamp(u_tiltShift.y, 0.0, 1.0);
  float ramp = max(0.05, 0.5 - halfBand);
  return clamp((abs(t - u_tiltShift.x) - halfBand) / ramp, 0.0, 1.0) * u_maxBlurPx;
}

void main() {
  ivec2 pixel = ivec2(gl_FragCoord.xy);
  // u_color is the FULL-res HDR target: box-average its 2×2 block (03-S15 —
  // a texelFetch at the half-res index read only the lower-left quadrant).
  ivec2 fullMax = textureSize(u_color, 0) - 1;
  ivec2 base = pixel * 2;
  ivec2 end = min(base + ivec2(1, 1), fullMax);
  ivec2 depthSize = textureSize(u_linearDepth, 0);
  // Scale before multiplying by the pixel coordinate. A pixel * dimension
  // intermediate can overflow reduced precision and sample a border texel.
  vec2 depthScale = vec2(depthSize) / vec2(fullMax + 1);
  vec3 color = vec3(0.0), foreground = vec3(0.0);
  float count = 0.0, nearCount = 0.0, nearCoc = 0.0, farCoc = 0.0;
  float f = u_focalLengthMm;
  float zfMm = u_focusDistance * 1000.0;
  float scale = (f / u_fStop) * (f / (zfMm - f)) * (u_frameHeightPx / u_sensorHeightMm);
  for (int y = base.y; y <= end.y; ++y) for (int x = base.x; x <= end.x; ++x) {
    ivec2 p = ivec2(x, y);
    vec4 sampleColor = texelFetch(u_color, p, 0);
    ivec2 dp = all(equal(depthSize, fullMax + 1)) ? p : ivec2((vec2(p) + 0.5) * depthScale);
    float z = texelFetch(u_linearDepth, min(dp, depthSize - 1), 0).r;
    float coc = z > 0.0 && z < 2.9e38 ? clamp(scale * (1.0 - zfMm / (z * 1000.0)), -u_maxBlurPx, u_maxBlurPx) : 0.0;
    if (u_tiltShift.w > 0.5) coc = tiltShiftCocPx(base, fullMax + 1);
    count += 1.0;
    color += sampleColor.rgb;
    if (sampleColor.a > 0.0) {
      nearCoc = min(nearCoc, coc);
      farCoc += max(0.0, coc);
      if (coc < 0.0 && sampleColor.a >= 1.0) {
        foreground += sampleColor.rgb;
        nearCount += 1.0;
      }
    }
  }
  color = nearCount > 0.0 ? foreground / nearCount : color / count;
  float cocPx = nearCoc < 0.0 ? nearCoc : farCoc / count;
  o_color = vec4(color, cocPx);
}
`;

export const DOF_NEAR_TILE_GLSL = /* glsl */ `${HEADER}
uniform highp sampler2D u_prefilter; // half-res, .a = signed cocPx
out vec4 o_color;

void main() {
  ivec2 tile = ivec2(gl_FragCoord.xy);
  ivec2 size = textureSize(u_prefilter, 0);
  float near_ = 0.0;
  for (int y = 0; y < 8; y += 1) for (int x = 0; x < 8; x += 1) {
    ivec2 p = tile * 8 + ivec2(x, y);
    if (p.x >= size.x || p.y >= size.y) continue;
    float coc = texelFetch(u_prefilter, p, 0).a;
    near_ = max(near_, -coc); // near field is the negative-CoC side
  }
  o_color = vec4(near_, 0.0, 0.0, 1.0);
}
`;

export const DOF_GATHER_GLSL = /* glsl */ `${HEADER}
uniform highp sampler2D u_prefilter; // half-res color + signed coc
uniform highp sampler2D u_nearTile;  // 8px tiles, .r = near |coc|
uniform float u_maxBlurPx;           // full-res px (CoC diameter)
out vec4 o_color;

const float DOF_HALF_RES_RADIUS = 0.25;

void main() {
  ivec2 pixel = ivec2(gl_FragCoord.xy);
  ivec2 size = textureSize(u_prefilter, 0);
  vec4 center = texelFetch(u_prefilter, pixel, 0);
  float centerCoc = center.a;
  // The 64 px diameter cap reaches up to two 8x8 half-resolution tiles.
  float centerNear = 0.0;
  ivec2 lastTile = textureSize(u_nearTile, 0) - 1;
  for (int y = -2; y <= 2; ++y) for (int x = -2; x <= 2; ++x) {
    centerNear = max(centerNear, texelFetch(u_nearTile, clamp(pixel / 8 + ivec2(x,y), ivec2(0), lastTile), 0).r);
  }
  // .a is the full-res CoC *diameter* in px: the half-res disc radius is
  // diameter / 2 (radius) / 2 (half res) = 0.25 · |coc| (03-S15 — 0.5 drew a
  // bokeh twice the thin-lens diameter).
  float radius = max(abs(centerCoc), centerNear) * DOF_HALF_RES_RADIUS;
  vec3 sum = center.rgb;
  float wsum = 1.0;
  const int RINGS = DOF_RINGS;
  for (int ring = 1; ring <= RINGS; ring += 1) {
    for (int s = 0; s < 8; s += 1) {
      float angle = 2.39996323 * float(ring * 8 + s); // golden-angle Vogel disc
      vec2 dir = vec2(cos(angle), sin(angle));
      ivec2 tap = clamp(pixel + ivec2(round(dir * radius * (float(ring) / float(RINGS)))), ivec2(0), size - 1);
      vec4 t = texelFetch(u_prefilter, tap, 0);
      if (centerCoc < 0.0 && t.a >= 0.0) continue;
      float tapNear = max(-t.a, 0.0);
      // The tile bounds the search. Only the actual near disc can spread.
      float reach = max(abs(t.a), tapNear) * DOF_HALF_RES_RADIUS;
      float spread = abs(centerCoc) * DOF_HALF_RES_RADIUS;
      if (t.a < 0.0) spread = max(spread, reach);
      float w = clamp(spread + 0.5 - length(vec2(tap - pixel)), 0.0, 1.0);
      sum += t.rgb * w;
      wsum += w;
    }
  }
  o_color = vec4(sum / wsum, centerCoc);
}
`;

export const DOF_COMPOSITE_GLSL = /* glsl */ `${HEADER}
uniform highp sampler2D u_color;   // full-res HDR
uniform highp sampler2D u_blurred; // half-res gather (.a = signed cocPx)
out vec4 o_color;

void main() {
  ivec2 pixel = ivec2(gl_FragCoord.xy);
  vec4 src = texelFetch(u_color, pixel, 0);
  vec4 blur = texture(u_blurred, (vec2(pixel) + 0.5) / vec2(textureSize(u_color, 0)));
  vec4 guide = texelFetch(u_blurred, pixel / 2, 0);
  if (guide.a < 0.0) blur = guide;
  o_color = vec4(mix(src.rgb, blur.rgb, clamp(abs(blur.a) - 0.5, 0.0, 1.0)), src.a);
}
`;
