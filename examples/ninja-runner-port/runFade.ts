/**
 * Flash safety for the run (WCAG 2.3.1), presentation only: the shared motion fade (../shared/motion-comfort.ts) with a
 * mixing pass of its own. The street's own materials are calm already (textures.ts, art/idolScenery.ts); this takes care
 * of everything else that crosses the view at 25 m/s.
 *
 * - What is left of a fast detail is limited, not scaled: a share of the step from a bright wall to a dark beam is still
 *   a flash.
 * - Saturated red is calmed as well, because it counts as a flash of its own.
 * - The shadow clones stay sharp like the runner. They stand still on the screen while the ground races under them.
 */
import { effects, type AuraCustomPostPass } from "@aura3d/engine";
import { MotionComfort, type ComfortHost, type ComfortPose, type ComfortSubject } from "../shared/motion-comfort";

/**
 * Screen speed in frame widths a second: no fade up to `from`, the full fade from `full` on. `limit` is how far a faded
 * pixel may be from the local average, in the compressed units the passes work in (0 black, 0.5 white).
 */
export const RUN_FADE = { from: 0.1, full: 0.28, limit: 0.02, red: 0.6 } as const;
export const CLONES = 3;
/** Half extents of a clone, metres. */
const CLONE = { width: 0.5, height: 1.05, depth: 0.5 } as const;

const FROM = RUN_FADE.from.toFixed(2), FULL = RUN_FADE.full.toFixed(2), LIMIT = RUN_FADE.limit.toFixed(3), RED = RUN_FADE.red.toFixed(2);
const TALL = (CLONE.height / CLONE.width).toFixed(2), DEEP = CLONE.depth.toFixed(2);

/** The speed is the shared formula. A frame without depth reads 0 and is treated as 8 m away. */
const MIX_GLSL = /* glsl */ `
uniform sampler2D u_average;
uniform vec3 u_move;
uniform vec2 u_turn;
uniform vec2 u_lens;
uniform vec4 u_subject;
uniform vec2 u_subjectReach;
uniform vec4 u_clone0;
uniform vec4 u_clone1;
uniform vec4 u_clone2;

float cloneAt(vec4 clone, vec2 uv, float z) {
  vec2 extent = vec2(clone.z, clone.z * ${TALL} * u_lens.x / u_lens.y);
  float inside = 1.0 - smoothstep(0.75, 1.0, length((uv - clone.xy) / max(extent, vec2(1e-4))));
  return inside * (1.0 - smoothstep(0.7, 1.0, abs(z - clone.w) / ${DEEP}));
}

void main() {
  vec4 source = texture(u_color, v_uv);
  float raw = texture(u_depthLinear, v_uv).r;
  float z = raw > 0.0 ? clamp(raw, 0.2, 400.0) : 8.0;
  vec2 s = (v_uv * 2.0 - 1.0) * u_lens;
  vec2 v = (s * u_move.z - u_move.xy) / z - u_turn - s * dot(s, u_turn);
  float runner = (1.0 - smoothstep(0.75, 1.0, length((v_uv - u_subject.xy) / max(u_subject.zw, vec2(1e-4)))))
    * (1.0 - smoothstep(0.7, 1.0, abs(z - u_subjectReach.x) / max(u_subjectReach.y, 1e-4)));
  float clones = max(cloneAt(u_clone0, v_uv, z), max(cloneAt(u_clone1, v_uv, z), cloneAt(u_clone2, v_uv, z)));
  float fade = smoothstep(${FROM}, ${FULL}, length(v) / (2.0 * u_lens.x)) * (1.0 - max(runner, clones));
  vec3 c = max(source.rgb, vec3(0.0));
  vec3 near = c / (1.0 + max(c.r, max(c.g, c.b)));
  vec3 average = texture(u_average, v_uv).rgb;
  vec3 detail = near - average;
  vec3 amount = abs(detail);
  float kept = ${LIMIT} / max(max(amount.r, max(amount.g, amount.b)), ${LIMIT});
  vec3 mixed = average + detail * mix(1.0, kept, fade);
  float red = smoothstep(0.45, 0.7, mixed.r / max(mixed.r + mixed.g + mixed.b, 1e-4));
  mixed = mix(mixed, vec3(dot(mixed, vec3(0.2126, 0.7152, 0.0722))), red * fade * ${RED});
  vec3 open = mixed / max(1.0 - max(mixed.r, max(mixed.g, mixed.b)), 0.004);
  outColor = vec4(mix(source.rgb, open, step(0.001, fade)), source.a);
}`;

// WebGPU twin. Its uv runs top-down. Bindings: uniforms (a header, then one vec4 per uniform), sampler, colour, depth, average.
// Every declared binding must be used, or WebGPU rejects the draw while the pass still counts as run.
const MIX_WGSL = /* wgsl */ `
struct RunFade { header: vec4<f32>, travel: vec4<f32>, turn: vec4<f32>, lens: vec4<f32>, subject: vec4<f32>, reach: vec4<f32>, clone0: vec4<f32>, clone1: vec4<f32>, clone2: vec4<f32>, };
@group(0) @binding(0) var<uniform> u_fade: RunFade;
@group(0) @binding(1) var u_sampler: sampler;
@group(0) @binding(2) var u_color: texture_2d<f32>;
@group(0) @binding(3) var u_depthLinear: texture_2d<f32>;
@group(0) @binding(4) var u_average: texture_2d<f32>;

fn cloneAt(clone: vec4<f32>, uv: vec2<f32>, z: f32) -> f32 {
  let extent = vec2<f32>(clone.z, clone.z * ${TALL} * u_fade.lens.x / u_fade.lens.y);
  let inside = 1.0 - smoothstep(0.75, 1.0, length((uv - clone.xy) / max(extent, vec2<f32>(1e-4))));
  return inside * (1.0 - smoothstep(0.7, 1.0, abs(z - clone.w) / ${DEEP}));
}

@fragment fn fs_main(@location(0) uv: vec2<f32>) -> @location(0) vec4<f32> {
  let source = textureSampleLevel(u_color, u_sampler, uv, 0.0);
  let size = vec2<i32>(textureDimensions(u_depthLinear, 0));
  let raw = textureLoad(u_depthLinear, clamp(vec2<i32>(uv * vec2<f32>(size)), vec2<i32>(0), size - vec2<i32>(1)), 0).r;
  let z = select(8.0, clamp(raw, 0.2, 400.0), raw > 0.0);
  let up_uv = vec2<f32>(uv.x, 1.0 - uv.y);
  let turn = u_fade.turn.xy;
  let lens = u_fade.lens.xy;
  let s = (up_uv * 2.0 - vec2<f32>(1.0)) * lens;
  let v = (s * u_fade.travel.z - u_fade.travel.xy) / z - turn - s * dot(s, turn);
  let runner = (1.0 - smoothstep(0.75, 1.0, length((up_uv - u_fade.subject.xy) / max(u_fade.subject.zw, vec2<f32>(1e-4)))))
    * (1.0 - smoothstep(0.7, 1.0, abs(z - u_fade.reach.x) / max(u_fade.reach.y, 1e-4)));
  let clones = max(cloneAt(u_fade.clone0, up_uv, z), max(cloneAt(u_fade.clone1, up_uv, z), cloneAt(u_fade.clone2, up_uv, z)));
  let fade = smoothstep(${FROM}, ${FULL}, length(v) / (2.0 * lens.x)) * (1.0 - max(runner, clones));
  let c = max(source.rgb, vec3<f32>(0.0));
  let near = c / (1.0 + max(c.r, max(c.g, c.b)));
  let average = textureSampleLevel(u_average, u_sampler, uv, 0.0).rgb;
  let detail = near - average;
  let amount = abs(detail);
  let kept = ${LIMIT} / max(max(amount.r, max(amount.g, amount.b)), ${LIMIT});
  var mixed = average + detail * mix(1.0, kept, fade);
  let red = smoothstep(0.45, 0.7, mixed.r / max(mixed.r + mixed.g + mixed.b, 1e-4));
  mixed = mix(mixed, vec3<f32>(dot(mixed, vec3<f32>(0.2126, 0.7152, 0.0722))), red * fade * ${RED});
  let open = mixed / max(1.0 - max(mixed.r, max(mixed.g, mixed.b)), 0.004);
  return vec4<f32>(mix(source.rgb, open, step(0.001, fade)), source.a);
}`;

const MIX_PASS = "motion-comfort";

/** This game's mixing pass in the place of the shared one, under the same name, so the shared class feeds it. */
function runMixPass(shared: AuraCustomPostPass): AuraCustomPostPass {
  return effects.shaderPass({
    name: MIX_PASS, insertAt: "before-tonemap", inputs: ["color", "depth"], glsl: MIX_GLSL, wgsl: MIX_WGSL,
    ...(shared.reads ? { reads: shared.reads } : {}),
    // The WGSL twin reads these by position: the shared five, then the clones.
    uniforms: { ...shared.uniforms, u_clone0: [0, 0, 0, 0], u_clone1: [0, 0, 0, 0], u_clone2: [0, 0, 0, 0] }
  });
}

type Point = { readonly x: number; readonly y: number; readonly z: number };
type Slot = [number, number, number, number];

export class RunFade {
  private readonly fade: MotionComfort;
  /** Screen place of each clone: centre in uv (origin bottom left), half width in uv, depth. A half width of 0 is no clone. */
  readonly clones: readonly Slot[] = Array.from({ length: CLONES }, (): Slot => [0, 0, 0, 0]);

  constructor(private readonly host: ComfortHost) {
    const post = host.post;
    this.fade = new MotionComfort({
      ...(host.camera ? { camera: host.camera } : {}),
      ...(host.diagnostics ? { diagnostics: () => host.diagnostics!() } : {}),
      ...(post ? { post: {
        ...(post.addPostPass ? { addPostPass: (pass: AuraCustomPostPass) => post.addPostPass!(pass.name === MIX_PASS ? runMixPass(pass) : pass) } : {}),
        ...(post.setPassUniform ? { setPassUniform: (pass: string, key: string, value: number | readonly number[]) => post.setPassUniform!(pass, key, value) } : {})
      } } : {})
    });
  }

  get uniforms(): MotionComfort["uniforms"] { return this.fade.uniforms; }

  /** Once per drawn frame, after the camera is set. `clones` holds a point at each clone's middle, or null. */
  update(dt: number, aspect: number, runner: ComfortSubject, clones: readonly (Point | null)[]): void {
    this.fade.update(dt, aspect, runner);
    const pose = this.host.camera?.presented(), post = this.host.post;
    if (!pose || !post?.setPassUniform) return;
    for (let k = 0; k < CLONES; k++) {
      place(this.clones[k]!, pose, this.fade.uniforms.lens, clones[k] ?? null);
      post.setPassUniform(MIX_PASS, `u_clone${k}`, this.clones[k]!);
    }
  }

  dispose(): void { this.fade.dispose(); }
}

function place(out: Slot, { position, target }: ComfortPose, lens: readonly [number, number], at: Point | null): void {
  out[2] = 0;
  if (!at) return;
  let fx = target[0]! - position[0]!, fy = target[1]! - position[1]!, fz = target[2]! - position[2]!;
  const length = Math.hypot(fx, fy, fz) || 1;
  fx /= length; fy /= length; fz /= length;
  const flat = Math.hypot(fx, fz) || 1e-6, rx = -fz / flat, rz = fx / flat;
  const x = at.x - position[0]!, y = at.y - position[1]!, z = at.z - position[2]!, depth = x * fx + y * fy + z * fz;
  if (depth < 0.5) return;
  out[0] = 0.5 + (x * rx + z * rz) / depth / lens[0] / 2;
  out[1] = 0.5 + (x * -fy * rz + y * flat + z * fy * rx) / depth / lens[1] / 2;
  out[2] = CLONE.width / depth / lens[0] / 2;
  out[3] = depth;
}
