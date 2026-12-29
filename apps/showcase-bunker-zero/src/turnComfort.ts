/**
 * Flash safety in fast turns (WCAG 2.3.1): the shared motion smear (examples/shared/motion-comfort.ts), fed for a first-person
 * view. When the player turns, pale lamp-lit wall bays and the dark posts, doorways and rooms between them cross every part of
 * the view several times a second. The smear draws them out along the turn and limits the brightness step that is left. Beside
 * a wall the whole view goes from pale to dark and back without any fine detail to smear, so while a fast turn lasts the
 * pale walls are held down as well (`TURN_CAP`), as eyes do when they swing round. The weapon in hand and the nearest enemy in
 * sight stay sharp, and a slow look round changes nothing.
 *
 * It is given the camera pose instead of reading it back from the app, and it only uses `app.post`, which a `?worker=1` page
 * forwards to the render worker.
 */
import { effects, type AuraCustomPostPass } from "@aura3d/engine";
import { LONG_SMEAR, MotionComfort, SHORT_SMEAR, type ComfortHost, type ComfortPose, type ComfortStrength, type ComfortSubject } from "../../../examples/shared/motion-comfort";

export const TURN_SMEAR: ComfortStrength = {
  ...SHORT_SMEAR, from: 0.25, full: 0.5, smear: { ...LONG_SMEAR.smear, seconds: 0.08, longest: 0.1, spacing: 8, taps: 10 }, centre: 1
};

/**
 * The brightness cap of a turn: turn rates (radians a second) where it starts and where it is complete, the display brightness
 * (relative luminance) up to which nothing changes, and the most that is left. A flash needs a step of 0.1.
 */
export const TURN_CAP = { from: 1, full: 2, knee: 0.05, top: 0.12 } as const;
const CAP_PASS = "bunker-turn-cap";

/** 0..1 share of the cap at a turn rate. */
export function capAmount(rate: number): number {
  const t = Math.min(1, Math.max(0, (rate - TURN_CAP.from) / (TURN_CAP.full - TURN_CAP.from)));
  return t * t * (3 - 2 * t);
}
/** Display luminance after the full cap; the shaders below use the same curve. */
export function capped(luminance: number): number {
  const room = TURN_CAP.top - TURN_CAP.knee, over = Math.max(0, luminance - TURN_CAP.knee);
  return luminance - over + room * (1 - Math.exp(-over / room));
}

const KNEE = TURN_CAP.knee.toFixed(3), ROOM = (TURN_CAP.top - TURN_CAP.knee).toFixed(3);
/** After tone mapping, because the limit is one of the picture on screen. The colour is scaled, so hue and saturation stay. */
export function turnCapPass(): AuraCustomPostPass {
  return effects.shaderPass({
    name: CAP_PASS, order: "after-tonemap", inputs: ["color"], uniforms: { u_cap: 0 },
    glsl: /* glsl */ `
uniform float u_cap;
vec3 toLight(vec3 c) { return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(vec3(0.04045), c)); }
vec3 toScreen(vec3 c) { return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(vec3(0.0031308), c)); }
void main() {
  vec4 source = texture(u_color, v_uv);
  vec3 lit = toLight(clamp(source.rgb, 0.0, 1.0));
  float light = dot(lit, vec3(0.2126, 0.7152, 0.0722));
  float over = max(light - ${KNEE}, 0.0);
  float held = light - over + ${ROOM} * (1.0 - exp(-over / ${ROOM}));
  vec3 calm = toScreen(lit * mix(1.0, held / max(light, 1e-4), u_cap));
  outColor = vec4(mix(source.rgb, calm, step(0.001, u_cap)), source.a);
}`,
    wgsl: /* wgsl */ `
struct Cap { header: vec4<f32>, amount: vec4<f32>, };
@group(0) @binding(0) var<uniform> u_turnCap: Cap;
@group(0) @binding(1) var u_sampler: sampler;
@group(0) @binding(2) var u_color: texture_2d<f32>;
fn toLight(c: vec3<f32>) -> vec3<f32> { return mix(c / 12.92, pow((c + vec3<f32>(0.055)) / 1.055, vec3<f32>(2.4)), step(vec3<f32>(0.04045), c)); }
fn toScreen(c: vec3<f32>) -> vec3<f32> { return mix(c * 12.92, 1.055 * pow(c, vec3<f32>(1.0 / 2.4)) - vec3<f32>(0.055), step(vec3<f32>(0.0031308), c)); }
@fragment fn fs_main(@location(0) uv: vec2<f32>) -> @location(0) vec4<f32> {
  let source = textureSampleLevel(u_color, u_sampler, uv, 0.0);
  let cap = u_turnCap.amount.x;
  let lit = toLight(clamp(source.rgb, vec3<f32>(0.0), vec3<f32>(1.0)));
  let light = dot(lit, vec3<f32>(0.2126, 0.7152, 0.0722));
  let over = max(light - ${KNEE}, 0.0);
  let held = light - over + ${ROOM} * (1.0 - exp(-over / ${ROOM}));
  let calm = toScreen(lit * mix(1.0, held / max(light, 1e-4), cap));
  return vec4<f32>(mix(source.rgb, calm, step(0.001, cap)), source.a);
}`
  });
}

type Point = readonly [number, number, number];
type Subject = { -readonly [K in keyof ComfortSubject]: ComfortSubject[K] };
const subject = (): Subject => ({ x: 0, y: 0, z: 0, halfWidth: 0, halfHeight: 0, halfDepth: 0 });
const put = (out: Subject, x: number, y: number, z: number, halfWidth: number, halfHeight: number, halfDepth: number): void => {
  out.x = x; out.y = y; out.z = z; out.halfWidth = halfWidth; out.halfHeight = halfHeight; out.halfDepth = halfDepth;
};

export interface TurnView {
  readonly pose: ComfortPose;
  /** Where the weapon is held: metres ahead, to the right and below the eye (weapons-view.ts `viewmodelFraming`); null when none is drawn. */
  readonly weapon: { readonly forward: number; readonly side: number; readonly drop: number } | null;
  /** Feet of the nearest living enemy in sight, and whether it is the big one. */
  readonly enemy: { readonly at: Point; readonly big: boolean } | null;
}

export class TurnComfort {
  private readonly smear: MotionComfort;
  private readonly sharp = [subject(), subject()] as const;
  private pose: ComfortPose = { position: [0, 0, 0], target: [0, 0, -1], fov: 60 };
  private readonly releaseCap: (() => void) | undefined;
  private capSent = 0;

  constructor(private readonly host: Pick<ComfortHost, "post" | "diagnostics">, strength: ComfortStrength = TURN_SMEAR) {
    this.smear = new MotionComfort({ camera: { presented: () => this.pose }, post: host.post, diagnostics: () => host.diagnostics?.() }, { subjects: 2, strength });
    this.releaseCap = host.post?.addPostPass?.(turnCapPass());
  }

  get uniforms(): MotionComfort["uniforms"] { return this.smear.uniforms; }

  /** Every drawn frame, paused ones too, or a pause in a turn would hold the smeared picture. */
  update(dt: number, aspect: number, { pose, weapon, enemy }: TurnView): void {
    this.pose = pose;
    const [hand, target] = this.sharp, [x, y, z] = pose.position as Point;
    if (weapon) {
      const dx = pose.target[0]! - x, dz = pose.target[2]! - z, flat = Math.hypot(dx, dz) || 1, fx = dx / flat, fz = dz / flat;
      // Only things as near as the weapon count (its depth range), so the wall behind it still smears.
      put(hand, x + fx * (weapon.forward + 0.08) - fz * weapon.side, y - weapon.drop, z + fz * (weapon.forward + 0.08) + fx * weapon.side, 0.62, 0.52, 0.75);
    } else put(hand, x, y, z, 0, 0, 0);
    if (enemy) put(target, enemy.at[0], enemy.at[1] + (enemy.big ? 1.25 : 0.9), enemy.at[2], enemy.big ? 1.3 : 0.8, enemy.big ? 1.7 : 1.25, 1.2);
    else put(target, x, y, z, 0, 0, 0);
    this.smear.update(dt, aspect, this.sharp);
    // The smear's own turn rate: quick to rise and slow to fall, so the cap never pulses between two turns.
    const { turn } = this.smear.uniforms, amount = capAmount(Math.hypot(turn[0], turn[1]));
    if (!this.releaseCap || Math.abs(amount - this.capSent) < (amount === 0 ? 1e-6 : 0.004)) return;
    this.capSent = amount;
    this.host.post?.setPassUniform?.(CAP_PASS, "u_cap", amount);
  }

  dispose(): void { this.smear.dispose(); this.releaseCap?.(); }
}
