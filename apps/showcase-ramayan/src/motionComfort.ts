/**
 * Flash safety for the chase camera (WCAG 2.3.1): the shared motion smear (examples/shared/motion-comfort.ts), fed for this
 * game. Sunlit leaves over dark ones, bark, grass and river stones cross each part of the screen 6 to 8 times a second when
 * the camera runs or turns; the smear draws them out along their own path and keeps their colour.
 *
 * One thing differs from the shared pass. It decides from a pixel's own speed how strongly to act, and here the run and the
 * turn cancel each other in changing places: a tree trunk went from smeared to sharp and back up to 9 times a second, which
 * is a flash of its own. So the strength follows a steady bound, the speed a pixel would have if nothing cancelled, held for
 * about a second. Only the length and direction of the smear follow the real motion. The number of passes is the same.
 *
 * In the hard turns (the camera swings round at 4 to 5 frame widths a second, about once every ten seconds) a banner pole,
 * tree trunks and the bright sky behind them still cross the left of the view 8 times a second. While the view pans that
 * fast, the brightness limit compares each pixel with its whole row instead of its neighbourhood, and holds it close.
 *
 * The hero is left out of both. On a phone he fills a third of the picture, and his own running and swaying, saffron over
 * grass or pale stone, flashed up to 11 times a second. In a portrait frame he gets part of the brightness limit (HERO_LIMIT).
 */
import { effects, type AuraCustomPostPass } from "@aura3d/engine";
import { MotionComfort, SHORT_SMEAR, speedWidth, unitFrom, type ComfortHost, type ComfortStrength, type ComfortSubject, type ComfortUniforms } from "../../../examples/shared/motion-comfort";
import type { PresentedState } from "./presentation";

/** `from` and `full` are read against the steady bound. The smear is short, so the player can see where he turns; the limit does the work. */
export const CHASE_SMEAR: ComfortStrength = {
  ...SHORT_SMEAR, from: 0.15, full: 0.6, smear: { seconds: 0.03, longest: 0.035, spacing: 8, taps: 6, behind: 0.15 }
};
export const HOLD_SECONDS = 1;
/** Pan speed (frame widths a second) where the row limit starts and where it is complete, its cap, and how slowly it lets go. */
export const PAN_LIMIT = { from: 1, full: 2.2, most: 0.03, gain: 8, releaseSeconds: 0.3 } as const;
/** Share of the brightness limit that reaches the hero in a portrait frame; none of the smear does. At 16:9 he gets neither. */
export const HERO_LIMIT = 0.6;
/** A camera jump of more metres than this in a frame is a cut: a restart, another place. */
const CUT_METRES = 4;
/** The shake is counted as if everything were this near, metres. */
const SHAKE_DEPTH = 4;
const MIX_PASS = "motion-comfort";

/** Speed along the view, across it (metres a second), and turning with shake and zoom (radians a second). */
export type SteadyBound = [number, number, number];

/** The bound for one place on the screen, in frame widths a second. The shaders hold the same formula. */
export function steadySpeed(bound: SteadyBound, lens: readonly [number, number], u: number, v: number, depth: number): number {
  const r = Math.hypot((u * 2 - 1) * lens[0], (v * 2 - 1) * lens[1]);
  return ((r * bound[0] + bound[1]) / depth + bound[2] * (1 + r * r)) / speedWidth(lens);
}

/** Both languages write the range of the brightness limit's factor alike. */
const GAIN = /clamp\(wanted \/ max\(light, 1e-4\), (mix\([^)]+\)), (mix\([^)]+\))\)/;
/** The shared mixing pass, acting on the steady bound. If its source no longer fits, the shared pass runs as it is. */
export function steadyMixPass(shared: AuraCustomPostPass): AuraCustomPostPass {
  const { glsl, wgsl } = shared.fragment;
  if (!wgsl) return shared;
  const change = (source: string, steps: readonly (readonly [RegExp, string])[]): string | undefined => {
    for (const [find, put] of steps) {
      if (!find.test(source)) return undefined;
      source = source.replace(find, put);
    }
    return source;
  };
  const { from, full, most, gain } = PAN_LIMIT, n = (v: number): string => v.toFixed(3);
  // Both factors are exactly 1 at 16:9, where `narrow` is 0.
  const heroLimit = ` * mix(1.0, ${n(1 - HERO_LIMIT)}, narrow)`, heroSmear = " * mix(1.0, 1.0 - sharp, narrow)";
  const newGlsl = change(glsl, [
    [/uniform vec2 u_subjectReach;/, "uniform vec2 u_subjectReach;\nuniform vec3 u_bound;\nuniform float u_pan;"],
    [/float around = dot\(textureLod\(u_average, v_uv, 0\.0\)\.rgb, LUMA\);/, `float pan = smoothstep(${n(from)}, ${n(full)}, u_pan);
  float row = 0.0;
  for (int i = 0; i < 5; i++) row += dot(textureLod(u_average, vec2(0.1 + 0.2 * float(i), v_uv.y), 0.0).rgb, LUMA);
  float around = mix(dot(textureLod(u_average, v_uv, 0.0).rgb, LUMA), row * 0.2, pan);`],
    [/float most = (light > around \? [^:;]+ : [^:;]+);/, `float most = mix(($1), ${n(most)}, pan);`],
    [GAIN, `clamp(wanted / max(light, 1e-4), $1, mix($2, ${n(gain)}, pan))`],
    [/float fade = smoothstep\((mix\([^)]+\)), (mix\([^)]+\)), speed\)/, `float steady = ((length(s) * u_bound.x + u_bound.y) / z + u_bound.z * (1.0 + dot(s, s))) / (2.0 * ${unitFrom("u_lens")});\n  float fade = smoothstep($1, $2, steady)`],
    [/(float narrow = [^\n]+;)\n/, "$1 float sharp = sharpAt(v_uv, z);\n"],
    [/\* \(1\.0 - sharpAt\(v_uv, z\)\);/, `* (1.0 - sharpAt(v_uv, z)${heroLimit});`],
    [/ \/ speed\);/, ` / max(speed, 0.001))${heroSmear};`]
  ]);
  const newWgsl = change(wgsl, [
    [/ reach: vec4<f32>,/, " reach: vec4<f32>, bound: vec4<f32>, pan: vec4<f32>,"],
    [/let around = dot\(textureSampleLevel\(u_average, u_sampler, uv, 0\.0\)\.rgb, LUMA\);/, `let pan = smoothstep(${n(from)}, ${n(full)}, u_comfort.pan.x);
  var row = 0.0;
  for (var i = 0; i < 5; i = i + 1) { row = row + dot(textureSampleLevel(u_average, u_sampler, vec2<f32>(0.1 + 0.2 * f32(i), uv.y), 0.0).rgb, LUMA); }
  let around = mix(dot(textureSampleLevel(u_average, u_sampler, uv, 0.0).rgb, LUMA), row * 0.2, pan);`],
    [/let most = (select\([^;]+\));/, `let most = mix($1, ${n(most)}, pan);`],
    [GAIN, `clamp(wanted / max(light, 1e-4), $1, mix($2, ${n(gain)}, pan))`],
    [/let fade = smoothstep\((mix\([^)]+\)), (mix\([^)]+\)), speed\)/, `let steady = ((length(s) * u_comfort.bound.x + u_comfort.bound.y) / z + u_comfort.bound.z * (1.0 + dot(s, s))) / (2.0 * ${unitFrom("lens")});\n  let fade = smoothstep($1, $2, steady)`],
    [/(let narrow = [^\n]+;)\n/, "$1 let sharp = sharpAt(here, z);\n"],
    [/\* \(1\.0 - sharpAt\(here, z\)\);/, `* (1.0 - sharpAt(here, z)${heroLimit});`],
    [/ \/ speed\);/, ` / max(speed, 0.001))${heroSmear};`]
  ]);
  if (!newGlsl || !newWgsl) return shared;
  return effects.shaderPass({
    name: MIX_PASS, insertAt: "before-tonemap", inputs: ["color", "depth"], glsl: newGlsl, wgsl: newWgsl,
    ...(shared.reads ? { reads: shared.reads } : {}),
    // The WGSL twin reads these by position.
    uniforms: { ...shared.uniforms, u_bound: [0, 0, 0], u_pan: 0 }
  });
}

export class ChaseComfort {
  readonly bound: SteadyBound = [0, 0, 0];
  /** Pan speed held with a slow release, frame widths a second (PAN_LIMIT). */
  pan = 0;
  private readonly smear: MotionComfort;
  private readonly pose = { position: [0, 0, 0], target: [0, 0, 1], fov: 52 };
  private readonly subject = { x: 0, y: 0, z: 0, halfWidth: 0, halfHeight: 0, halfDepth: 0 };
  private readonly offset: [number, number, number] = [0, 0, 0];
  private act: string | undefined;
  private yaw = 0;
  private pitch = 0;
  private lens = 0;

  constructor(private readonly host: ComfortHost) {
    const post = host.post;
    this.smear = new MotionComfort({
      // The steady camera: shake and zoom kicks count in the bound.
      camera: { presented: () => this.pose },
      diagnostics: () => host.diagnostics?.(),
      ...(post ? { post: {
        addPostPass: (pass) => post.addPostPass?.(pass.name === MIX_PASS ? steadyMixPass(pass) : pass) ?? (() => undefined),
        setPassUniform: (pass, key, value) => post.setPassUniform?.(pass, key, value)
      } } : {})
    }, { strength: CHASE_SMEAR });
  }

  get uniforms(): ComfortUniforms { return this.smear.uniforms; }

  /** `offset` and `fovDelta` are the impact shake, as `syncWorldHandles` adds them to the camera. */
  update(shown: PresentedState, offset: readonly [number, number, number], fovDelta: number, aspect: number, dt: number): void {
    const { camera } = shown, { pose, subject, bound } = this, flying = shown.act === "flight";
    const mx = camera.posX - pose.position[0]!, my = camera.posY - pose.position[1]!, mz = camera.posZ - pose.position[2]!;
    const dx = camera.lookX - camera.posX, dz = camera.lookZ - camera.posZ, flat = Math.hypot(dx, dz) || 1e-6;
    const yaw = Math.atan2(dx, dz), pitch = Math.atan2(camera.lookY - camera.posY, flat);
    const cut = this.act !== shown.act || Math.hypot(mx, my, mz) > CUT_METRES;
    this.act = shown.act;
    pose.position[0] = camera.posX; pose.position[1] = camera.posY; pose.position[2] = camera.posZ;
    pose.target[0] = camera.lookX; pose.target[1] = camera.lookY; pose.target[2] = camera.lookZ;
    pose.fov = Math.max(36, Math.min(82, camera.fov + fovDelta));

    const lens = Math.tan((pose.fov * Math.PI) / 360), shaken = Math.hypot(offset[0] - this.offset[0], offset[1] - this.offset[1], offset[2] - this.offset[2]);
    for (let i = 0; i < 3; i++) this.offset[i] = offset[i]!;
    if (cut) { bound.fill(0); this.pan = 0; }
    else if (dt > 0) {
      const swing = Math.abs(Math.atan2(Math.sin(yaw - this.yaw), Math.cos(yaw - this.yaw))) / dt / speedWidth([lens * aspect, lens]);
      this.pan = Math.max(swing, this.pan * Math.exp(-dt / PAN_LIMIT.releaseSeconds));
      const keep = Math.exp(-dt / HOLD_SECONDS), turned = Math.hypot(Math.atan2(Math.sin(yaw - this.yaw), Math.cos(yaw - this.yaw)), pitch - this.pitch);
      // A zoom is counted as it looks half way out from the middle.
      const zoomed = (Math.abs(Math.log(lens / this.lens)) * lens * aspect) / 2;
      bound[0] = Math.max(Math.abs(mx * dx + mz * dz) / flat / dt, bound[0] * keep);
      bound[1] = Math.max(Math.hypot((mz * dx - mx * dz) / flat, my) / dt, bound[1] * keep);
      bound[2] = Math.max((turned + shaken / SHAKE_DEPTH + zoomed) / dt, bound[2] * keep);
    }
    this.yaw = yaw;
    this.pitch = pitch;
    this.lens = lens;

    // The hero (with the eagle in flight) stays sharp.
    subject.x = flying ? shown.flightX : shown.playerX;
    subject.y = flying ? shown.flightY - 1.6 : shown.playerY + 0.95;
    subject.z = flying ? shown.flightZ : shown.playerZ;
    subject.halfWidth = flying ? 5 : 0.75; subject.halfHeight = flying ? 3 : 1.15; subject.halfDepth = flying ? 4 : 0.7;
    this.smear.update(dt, aspect, subject satisfies ComfortSubject);
    if (this.disposed) return;
    this.host.post?.setPassUniform?.(MIX_PASS, "u_bound", bound);
    this.host.post?.setPassUniform?.(MIX_PASS, "u_pan", this.pan);
  }

  private disposed = false;
  dispose(): void { this.disposed = true; this.smear.dispose(); }
}

/** Full-screen colour flashes: faint, and at most two a second whatever happens in a fight. */
export class ScreenFlashLimiter {
  static readonly GAP_SECONDS = 0.5;
  static readonly MAX_STRENGTH = 0.16;
  private last = -Infinity;

  constructor(private readonly draw: (color: string, strength: number) => void) {}

  flash(color: string, strength: number, seconds: number): boolean {
    if (seconds >= this.last && seconds - this.last < ScreenFlashLimiter.GAP_SECONDS) return false;
    this.last = seconds;
    this.draw(color, Math.min(ScreenFlashLimiter.MAX_STRENGTH, strength));
    return true;
  }
}
