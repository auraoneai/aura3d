import type { AuraCustomPostPass } from "../../contracts/post.js";

export interface GuidedFilterOptions {
  readonly name?: string;
  /** Saved signal to filter. Defaults to the current HDR input. */
  readonly signal?: string;
  readonly kernel?: "bilateral" | "poisson";
  /** Reject taps beyond this distance in metres. */
  readonly depthCutoff?: number;
  /** Contribution of the filtered signal. */
  readonly confidence?: number;
  /** Optional saved per-pixel confidence (red channel). */
  readonly confidenceMap?: string;
  /** Previous resolved signal. Keep it separate from this frame's destination. */
  readonly history?: NonNullable<AuraCustomPostPass["destination"]>;
  readonly historyWeight?: number;
  readonly destination?: AuraCustomPostPass["destination"];
}

function fraction(value: number): number {
  if (!Number.isFinite(value) || value < 0 || value > 1) throw new RangeError("Expected a fraction in [0,1]");
  return value;
}

function guided(options: GuidedFilterOptions, blend: boolean): AuraCustomPostPass {
  const cutoff = options.depthCutoff ?? 0.05;
  if (!Number.isFinite(cutoff) || cutoff <= 0) throw new RangeError("Expected positive depthCutoff");
  const kernel = options.kernel ?? "bilateral";
  if (kernel !== "bilateral" && kernel !== "poisson") throw new RangeError("Unknown denoise kernel");
  const reads = {
    ...(options.signal ? { u_signal: options.signal } : {}),
    ...(options.confidenceMap ? { u_confidenceMap: options.confidenceMap } : {})
  };
  const signal = options.signal ? "u_signal" : "u_color";
  const taps = kernel === "poisson" ? `
    float t = float(i) + 0.5;
    vec2 shift = round(3.0 * sqrt(t / 16.0) * vec2(cos(t * 2.39996323), sin(t * 2.39996323)));` : `
    vec2 shift = vec2(float(i % 5) - 2.0, float(i / 5) - 2.0);`;
  const history = options.history ? `
  vec4 motion = texture(u_velocity, v_uv);
  vec2 prev = v_uv - motion.xy;
  float prevZ = texture(u_previousDepth, prev).r;
  if (motion.a > 0.0 && motion.a < 1.0e20 && prevZ > 0.0 &&
      prev.x >= 0.0 && prev.x <= 1.0 && prev.y >= 0.0 && prev.y <= 1.0 &&
      abs(prevZ - motion.a) <= min(u_cutoff, max(0.001, motion.a * 0.01))) {
    vec3 prior = clamp(texture(u_history, prev).rgb, lo, hi);
    filtered = mix(filtered, prior, u_historyWeight);
  }` : "";
  return {
    name: options.name ?? (blend ? "depth-aware-blend" : "denoise"),
    insertAt: "before-taa",
    inputs: options.history ? ["color", "depth", "normal", "velocity", "previousDepth"] : ["color", "depth", "normal"],
    ...(Object.keys(reads).length ? { reads } : {}),
    ...(options.destination ? { destination: options.destination } : {}),
    ...(options.history ? { previous: { u_history: options.history } } : {}),
    uniforms: {
      u_cutoff: cutoff, u_confidence: fraction(options.confidence ?? 1),
      ...(options.history ? { u_historyWeight: fraction(options.historyWeight ?? 0.85) } : {})
    },
    fragment: { glsl: `uniform float u_cutoff;
uniform float u_confidence;
${Object.keys(reads).map(key => `uniform sampler2D ${key};`).join("\n")}
${options.history ? "uniform sampler2D u_history;\nuniform float u_historyWeight;" : ""}
void main() {
  vec4 center = texture(${signal}, v_uv);
  vec4 base = ${blend ? "texture(u_color, v_uv)" : "center"};
  vec4 normal = texture(u_normal, v_uv);
  float depth = texture(u_depthLinear, v_uv).r;
  vec3 sum = vec3(0.0);
  float total = 0.0;
  vec3 lo = center.rgb;
  vec3 hi = center.rgb;
  for (int i = 0; i < ${kernel === "poisson" ? 16 : 25}; ++i) {${taps}
    vec2 uv = v_uv + shift * u_texelSize;
    vec4 n = texture(u_normal, uv);
    float diff = abs(texture(u_depthLinear, uv).r - depth);
    if (n.a > 0.0 && diff < u_cutoff) {
      float weight = exp(-0.25 * dot(shift, shift) - 3.0 * diff / u_cutoff) * pow(max(0.0, dot(normal.xyz, n.xyz)), 16.0);
      vec3 tap = texture(${signal}, uv).rgb;
      sum += tap * weight;
      total += weight;
      if (weight > 0.01) { lo = min(lo, tap); hi = max(hi, tap); }
    }
  }
  vec3 filtered = sum / max(0.00001, total);${history}
  float amount = u_confidence${options.confidenceMap ? " * clamp(texture(u_confidenceMap, v_uv).r, 0.0, 1.0)" : ""};
  if (normal.a <= 0.0 || total < 0.00001) amount = 0.0;
  outColor = vec4(mix(base.rgb, filtered, amount), base.a);
}` }
  };
}

export function denoise(options: GuidedFilterOptions = {}): AuraCustomPostPass {
  return guided(options, false);
}

export function depthAwareBlend(options: GuidedFilterOptions & { readonly signal: string }): AuraCustomPostPass {
  return guided(options, true);
}

/** Current view's unscaled directional visibility. A missing publication skips the pass. */
export function contactShadowMask(name = "contact-shadow-mask"): AuraCustomPostPass {
  return {
    name, insertAt: "after-depth", saveAs: name, swap: false, contactMask: true,
    fragment: { glsl: `uniform sampler2D u_contactShadowMask;
void main() { outColor = vec4(vec3(texture(u_contactShadowMask, v_uv).r), 1.0); }` }
  };
}
