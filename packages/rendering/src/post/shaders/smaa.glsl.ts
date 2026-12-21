/**
 * Aura3D's three-stage morphological antialiaser for the `smaa` mode.
 *
 * 1. Edges: where a pixel differs from its left and its lower neighbour.
 * 2. Weights: for each edge, the length of the straight run it belongs to (up to 32 pixels each way) and, at
 *    the nearer end of the run, which way the stair step turns. A straight boundary that produces such a run
 *    crosses it from half a pixel on one side to half a pixel on the other, so the part of a pixel it covers is
 *    `0.5 * (1 - (2 * min(a, b) + 1) / (a + b + 1))` for distances `a` and `b` to the two ends: largest at the ends
 *    of the run, zero in its middle. The lookup texture stores the fraction in that formula. The turn at the nearer
 *    end says which of the two pixels across the edge is the covered one; only that pixel is blended.
 * 3. Blend: each pixel is mixed with up to four neighbours by those coverages, in linear light with associated
 *    alpha.
 *
 * Runs longer than 32 pixels to both sides are left alone (an axis-aligned edge needs no smoothing), so slopes
 * shallower than about one in 65 are only smoothed near their steps. Exact diagonals get a fixed one-eighth
 * blend per step. A corner of a shape, where the crossing edge continues for a second pixel, stays sharp. The method is independently written from that geometry; it does not use the reference SMAA
 * lookup tables. Each pass writes the whole destination, so pooled targets do not leak an earlier frame.
 */

export const SMAA_EDGES_GLSL = /* glsl */ `#version 300 es
precision highp float;
uniform sampler2D u_color;
uniform int u_edgeMode;
uniform vec2 u_resolution;
in vec2 v_uv;
out vec4 outColor;

float a3dColorDifference(vec4 a, vec4 b) {
  if (u_edgeMode == 2) return abs(a.a - b.a);
  if (u_edgeMode == 1) return abs(dot(a.rgb * a.a - b.rgb * b.a, vec3(0.2126, 0.7152, 0.0722)));
  vec4 d = abs(a - b);
  return max(max(d.r, d.g), max(d.b, d.a));
}

vec4 SMAAColorEdgeDetectionPS(vec2 uv) {
  vec4 center = texture(u_color, uv);
  float left = a3dColorDifference(center, texture(u_color, uv - vec2(u_resolution.x, 0.0)));
  float right = a3dColorDifference(center, texture(u_color, uv + vec2(u_resolution.x, 0.0)));
  float down = a3dColorDifference(center, texture(u_color, uv - vec2(0.0, u_resolution.y)));
  float up = a3dColorDifference(center, texture(u_color, uv + vec2(0.0, u_resolution.y)));
  float localMax = max(max(left, right), max(down, up));
  vec2 contrast = vec2(left, down);
  vec2 strength = smoothstep(vec2(0.04), vec2(0.10), contrast);
  strength *= step(vec2(localMax * 0.35), contrast);
  return vec4(strength, 0.0, 1.0);
}

void main() {
  outColor = SMAAColorEdgeDetectionPS(v_uv);
}
`;

export const SMAA_WEIGHTS_GLSL = /* glsl */ `#version 300 es
precision highp float;
uniform sampler2D u_edges;
uniform sampler2D u_area;
uniform sampler2D u_search;
uniform vec2 u_resolution;
in vec2 v_uv;
out vec4 outColor;

// Each edge run has a maximum of 32 neighbors in either direction.
const int A3D_MAX_EDGE_RUN = 32;
bool a3dInside(vec2 uv) {
  return all(greaterThanEqual(uv, vec2(0.0))) && all(lessThanEqual(uv, vec2(1.0)));
}

float a3dEdge(vec2 uv, bool vertical) {
  if (!a3dInside(uv)) return 0.0;
  vec2 edge = textureLod(u_edges, uv, 0.0).rg;
  return vertical ? edge.r : edge.g;
}

// The stair step at one end of a run: 1.0 when the crossing edge lies on this pixel's side of the run, 2.0 when it
// lies on the side of the neighbour across the edge. 0.0 when there is none, one on both sides, or the crossing
// edge goes on for a second pixel: that is a corner of a shape, which stays sharp, and not a step of a slanted
// edge (a boundary less steep than 45 degrees never steps by more than one pixel; steeper ones are handled as runs
// in the other direction).
float a3dCrossing(vec2 endUv, vec2 towardNeighbour, bool vertical) {
  float own = a3dEdge(endUv, !vertical);
  float other = a3dEdge(endUv + towardNeighbour, !vertical);
  if (own > 0.0 && other <= 0.0) return a3dEdge(endUv - towardNeighbour, !vertical) > 0.0 ? 0.0 : 1.0;
  if (other > 0.0 && own <= 0.0) return a3dEdge(endUv + 2.0 * towardNeighbour, !vertical) > 0.0 ? 0.0 : 2.0;
  return 0.0;
}

// x: how much this pixel takes from the neighbour across the edge. y: how much that neighbour takes from this pixel.
vec2 a3dEdgeWeights(vec2 uv, bool vertical) {
  float strength = a3dEdge(uv, vertical);
  if (strength <= 0.0) return vec2(0.0);
  vec2 tangent = vertical ? vec2(0.0, u_resolution.y) : vec2(u_resolution.x, 0.0);
  vec2 towardNeighbour = vertical ? vec2(-u_resolution.x, 0.0) : vec2(0.0, -u_resolution.y);
  int negative = 0;
  int positive = 0;
  for (int i = 1; i <= A3D_MAX_EDGE_RUN; ++i) {
    if (a3dEdge(uv - tangent * float(i), vertical) <= 0.0) break;
    negative = i;
  }
  for (int i = 1; i <= A3D_MAX_EDGE_RUN; ++i) {
    if (a3dEdge(uv + tangent * float(i), vertical) <= 0.0) break;
    positive = i;
  }
  // Infinite-looking axis-aligned edges already coincide with pixel borders.
  if (negative == A3D_MAX_EDGE_RUN && positive == A3D_MAX_EDGE_RUN) return vec2(0.0);
  float index = float(negative + 9 * positive);
  // (2 * min(negative, positive) + 1) / run length.
  float area = max(negative, positive) > 8 ? float(2 * min(negative, positive) + 1) / float(negative + positive + 1) : textureLod(u_area, vec2((index + 0.5) / 81.0, 0.5), 0.0).r;
  float response = textureLod(u_search, vec2((strength * 255.0 + 0.5) / 256.0, 0.5), 0.0).r;
  // An end further than the search range is not seen, so its step is not known.
  float negativeEnd = negative < A3D_MAX_EDGE_RUN ? a3dCrossing(uv - tangent * float(negative), towardNeighbour, vertical) : 0.0;
  float positiveEnd = positive < A3D_MAX_EDGE_RUN ? a3dCrossing(uv + tangent * float(positive + 1), towardNeighbour, vertical) : 0.0;
  vec2 weights = vec2(0.0);
  if (negative == positive) {
    // The middle pixel of a run: the boundary changes side inside it, leaving a small triangle per stepped end.
    float corner = 0.125 / float(negative + positive + 1);
    weights = corner * vec2(float(negativeEnd == 1.0) + float(positiveEnd == 1.0), float(negativeEnd == 2.0) + float(positiveEnd == 2.0));
  } else {
    float nearEnd = negative < positive ? negativeEnd : positiveEnd;
    float coverage = 0.5 * (1.0 - area);
    if (nearEnd == 1.0) weights.x = coverage;
    else if (nearEnd == 2.0) weights.y = coverage;
  }
  return weights * response;
}

vec4 SMAABlendingWeightCalculationPS(vec2 uv) {
  // Each boundary is stored once, on the pixel that owns it (its left and its lower edge): red and green are what
  // this pixel takes from its left and lower neighbour, blue and alpha what those neighbours take from this pixel.
  vec2 leftEdge = a3dEdgeWeights(uv, true);
  vec2 lowerEdge = a3dEdgeWeights(uv, false);
  return vec4(leftEdge.x, lowerEdge.x, leftEdge.y, lowerEdge.y);
}

void main() {
  outColor = SMAABlendingWeightCalculationPS(v_uv);
}
`;

export const SMAA_BLEND_GLSL = /* glsl */ `#version 300 es
precision highp float;
uniform sampler2D u_weights;
uniform sampler2D u_color;
uniform vec2 u_resolution;
// effects.antiAlias({ intensity }): scales every blend weight; drivers bind 1 for the full filter.
uniform float u_aaIntensity;
in vec2 v_uv;
out vec4 outColor;

vec3 a3dToLinear(vec3 c) {
  return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(vec3(0.04045), c));
}
vec3 a3dToDisplay(vec3 c) {
  c = max(c, vec3(0.0));
  return mix(12.92 * c, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(vec3(0.0031308), c));
}
// RGB is straight alpha on input/output. Mix associated linear light so hidden colours in transparent texels
// cannot bleed into edges.
vec4 a3dPremultipliedLinear(vec4 other) {
  return vec4(a3dToLinear(other.rgb) * other.a, other.a);
}

vec4 SMAANeighborhoodBlendingPS(vec2 uv) {
  vec4 center = texture(u_color, uv);
  vec2 dx = vec2(u_resolution.x, 0.0);
  vec2 dy = vec2(0.0, u_resolution.y);
  vec4 here = texture(u_weights, uv);
  float left = here.r;
  float down = here.g;
  // The right and upper neighbours own the edges on those sides; they store what this pixel takes from them.
  float right = uv.x + dx.x < 1.0 ? texture(u_weights, uv + dx).b : 0.0;
  float up = uv.y + dy.y < 1.0 ? texture(u_weights, uv + dy).a : 0.0;
  float sum = (left + right + down + up) * u_aaIntensity;
  if (sum <= 0.0) return center;
  float scale = u_aaIntensity / max(sum, 1.0);
  float total = min(sum, 1.0);
  vec4 premultiplied = vec4(a3dToLinear(center.rgb) * center.a, center.a) * (1.0 - total);
  premultiplied += a3dPremultipliedLinear(texture(u_color, uv - dx)) * (left * scale);
  premultiplied += a3dPremultipliedLinear(texture(u_color, uv + dx)) * (right * scale);
  premultiplied += a3dPremultipliedLinear(texture(u_color, uv - dy)) * (down * scale);
  premultiplied += a3dPremultipliedLinear(texture(u_color, uv + dy)) * (up * scale);
  if (premultiplied.a <= 1e-8) return vec4(0.0);
  return vec4(a3dToDisplay(premultiplied.rgb / premultiplied.a), premultiplied.a);
}

void main() {
  outColor = SMAANeighborhoodBlendingPS(v_uv);
}
`;
