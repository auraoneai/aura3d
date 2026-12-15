import type { AuraCustomPostPass } from "../../contracts/post.js";
import { AuraRuntimeError } from "../../contracts/runtimeError.js";

interface ReconstructionOptions {
  readonly name?: string;
  readonly enabled?: boolean;
  /** Maximum fraction of accepted history. Reactive pixels always reject it. */
  readonly confidence?: number;
}

function fraction(value: number | undefined, fallback: number): number {
  if (value === undefined) return fallback;
  if (!Number.isFinite(value) || value < 0 || value > 1) {
    throw new AuraRuntimeError("POST_FIELD_UNSUPPORTED", "Reconstruction parameters must be in [0, 1].");
  }
  return value;
}

/** Directional interpolation along the edge, followed by neighborhood-limited sharpening. */
const UPSCALE = `uniform float u_sharpness;
void main() {
  vec2 dx = vec2(u_texelSize.x, 0.0);
  vec2 dy = vec2(0.0, u_texelSize.y);
  vec4 center = texture(u_color, v_uv);
  vec4 left = texture(u_color, v_uv - dx);
  vec4 right = texture(u_color, v_uv + dx);
  vec4 up = texture(u_color, v_uv + dy);
  vec4 down = texture(u_color, v_uv - dy);
  vec3 lum = vec3(0.2126, 0.7152, 0.0722);
  float gx = abs(dot(right.rgb - left.rgb, lum));
  float gy = abs(dot(up.rgb - down.rgb, lum));
  vec3 across = mix((up.rgb + down.rgb) * 0.5, (right.rgb + left.rgb) * 0.5, gx / max(gx + gy, 0.00001));
  vec3 lo = min(center.rgb, min(min(left.rgb, right.rgb), min(up.rgb, down.rgb)));
  vec3 hi = max(center.rgb, max(max(left.rgb, right.rgb), max(up.rgb, down.rgb)));
  float contrast = abs(gx - gy) / max(gx + gy, 0.00001);
  vec3 detail = (center.rgb - across) * (0.25 * contrast + u_sharpness);
  outColor = vec4(clamp(center.rgb + detail, lo, hi), center.a);
}`;

export function upscale(options: ReconstructionOptions & {
  readonly mode?: "spatial" | "temporal";
  readonly sharpness?: number;
} = {}): AuraCustomPostPass {
  const mode = options.mode ?? "spatial";
  if (mode !== "spatial" && mode !== "temporal") throw new AuraRuntimeError("POST_FIELD_UNSUPPORTED", "Unknown upscale mode.");
  return {
    name: options.name ?? "upscale", insertAt: "after-taa", enabled: options.enabled ?? true,
    reconstruction: { mode, confidence: fraction(options.confidence, 0.97) },
    fragment: { glsl: UPSCALE }, uniforms: { u_sharpness: fraction(options.sharpness, 0.2) }
  };
}

/** RG is previous UV (bottom-left), B is history confidence and A flags disocclusion. */
export function reproject(options: ReconstructionOptions = {}): AuraCustomPostPass {
  const confidence = fraction(options.confidence, 0.97);
  return {
    name: options.name ?? "reproject", insertAt: "before-taa", enabled: options.enabled ?? true,
    saveAs: options.name ?? "reproject", swap: false,
    reconstruction: { mode: "reproject", confidence },
    inputs: ["velocity", "depth", "normal", "reactive", "previousDepth"],
    uniforms: { u_confidence: confidence },
    fragment: { glsl: `uniform float u_confidence;
void main() {
  vec4 motion = texture(u_velocity, v_uv);
  vec2 previous = v_uv - motion.xy;
  float coverage = texture(u_normal, v_uv).a;
  float z = texture(u_depthLinear, v_uv).r;
  float prior = texture(u_previousDepth, previous).r;
  float mask = texture(u_reactive, v_uv).r;
  float accepted = 0.0;
  if (coverage > 0.0 && z > 0.0 && motion.a > 0.0 && motion.a < 1.0e20 &&
      previous.x >= 0.0 && previous.x <= 1.0 && previous.y >= 0.0 && previous.y <= 1.0 &&
      abs(prior - motion.a) <= max(0.001, motion.a * 0.01)) {
    accepted = 1.0 - clamp(mask, 0.0, 1.0);
  }
  outColor = vec4(previous, accepted * u_confidence, 1.0 - accepted);
}` }
  };
}
