/**
 * The shared motion fade (examples/shared/motion-comfort.ts) for a camera that rolls. It takes the world's up for the
 * screen's up, but this track turns right over: upside down it would keep the wrong half of the screen sharp and lose the
 * bike. This wrapper turns the motion it sends to the passes, and the place of the bike, into the axes of the screen.
 *
 * On a phone it also keeps the brightness limit on while riding. The shared pass turns it on with the speed of each pixel, and
 * the sky, the gantry and the gate's light only move on the screen in a turn. So their contrast went from full to almost none
 * and back several times a second, which flashed more than anything drawn there (WCAG 2.3.1).
 */
import { effects, type AuraCustomPostPass } from "@aura3d/engine";
import { LONG_SMEAR, MotionComfort, NARROW_SMEAR, type ComfortHost, type ComfortPose, type ComfortStatus, type ComfortStrength } from "../../../../examples/shared/motion-comfort";
import { COURSE_LENGTH } from "../../../../examples/strange-orbit-port/course";

/** The full smear and brightness limit with half the reads per pixel, twice as far apart: this scene is already heavy on the GPU. */
export const RIDE_SMEAR: ComfortStrength = { ...LONG_SMEAR, smear: { ...LONG_SMEAR.smear, spacing: LONG_SMEAR.smear.spacing * 2, taps: LONG_SMEAR.smear.taps / 2 } };

/** In portrait the limit is always partly on, so it can be gentler than the shared one where it is fully on. The smear is the shared one. */
export const PHONE_RIDE: ComfortStrength = { ...RIDE_SMEAR, narrow: { ...NARROW_SMEAR, limit: { knee: 0.01, bright: 0.02, dark: 0.03 } } };
/** Share of the brightness limit that stays on while riding in portrait, and the seconds it takes to come and go. */
export const PHONE_HOLD = { share: 0.6, seconds: 0.4 } as const;
/**
 * In a wide frame the props beside the start straight (white ice, lamp posts, dark hills and the planet's night side) pass the edge of
 * the view one after the other, light and dark six times a second. Along that stretch only, part of a tighter brightness limit stays on.
 */
export const OPENING = { from: -50, to: 85, seconds: 0.4, share: 0.6, limit: { knee: 0.015, bright: 0.05, dark: 0.07 } } as const;
/** Whether `s`, metres along the course, is on that stretch, on any lap. */
export function onOpeningStraight(s: number): boolean {
  const at = ((s % COURSE_LENGTH) + COURSE_LENGTH) % COURSE_LENGTH;
  return at < OPENING.to || at > COURSE_LENGTH + OPENING.from;
}
const MIX_PASS = "motion-comfort";
const f3 = (v: number): string => v.toFixed(3);
/** The three limit values of the shared shader with the tighter one mixed in: `tight` is 0 off that stretch and in portrait. */
const TIGHT = (["bright", "dark", "knee"] as const).map((key) => {
  const wide = f3(PHONE_RIDE.limit[key]), phone = f3(PHONE_RIDE.narrow!.limit[key]);
  return [new RegExp(`mix\\(${wide}, ${phone}, narrow\\)`, "g"), `mix(mix(${wide}, ${f3(OPENING.limit[key])}, tight), ${phone}, narrow)`] as const;
});

/**
 * The shared mixing pass with a least share of its brightness limit, `u_hold`. The smear still follows the speed alone, the bike
 * stays out of both, and `narrow` is 0 at 16:9. If the shared source no longer fits, the shared pass runs as it is.
 */
export function holdingPass(shared: AuraCustomPostPass): AuraCustomPostPass {
  const change = (source: string | undefined, steps: readonly (readonly [RegExp, string])[]): string | undefined =>
    steps.reduce<string | undefined>((text, [find, put]) => (text !== undefined && find.test(text) ? text.replace(find, put) : undefined), source);
  const glsl = change(shared.fragment.glsl, [
    [/uniform vec2 u_subjectReach;/, "uniform vec2 u_subjectReach;\nuniform float u_hold;\nuniform float u_tight;"],
    [/float fade = (smoothstep\(.+, speed\)) \* \(1\.0 - sharpAt\(v_uv, z\)\);/, "float open = 1.0 - sharpAt(v_uv, z);\n  float moving = $1 * open;\n  float phone_fade = max(moving, u_hold * narrow * open);\n  float tight = u_tight * (1.0 - narrow);\n  float fade = max(phone_fade, " + f3(OPENING.share) + " * tight * open);"],
    ...TIGHT,
    [/(float seconds = min\(.+\)) \* fade, (.+) \/ speed\);/, "$1 * moving, $2 / max(speed, 0.001));"]
  ]);
  const wgsl = change(shared.fragment.wgsl, [
    [/ reach: vec4<f32>,/, " reach: vec4<f32>, hold: vec4<f32>, tight: vec4<f32>,"],
    [/let fade = (smoothstep\(.+, speed\)) \* \(1\.0 - sharpAt\(here, z\)\);/, "let open = 1.0 - sharpAt(here, z);\n  let moving = $1 * open;\n  let phone_fade = max(moving, u_comfort.hold.x * narrow * open);\n  let tight = u_comfort.tight.x * (1.0 - narrow);\n  let fade = max(phone_fade, " + f3(OPENING.share) + " * tight * open);"],
    ...TIGHT,
    [/(let length_seconds = min\(.+\)) \* fade, (.+) \/ speed\);/, "$1 * moving, $2 / max(speed, 0.001));"]
  ]);
  if (!glsl || !wgsl) return shared;
  return effects.shaderPass({
    name: MIX_PASS, insertAt: "before-tonemap", inputs: ["color", "depth"], glsl, wgsl,
    ...(shared.reads ? { reads: shared.reads } : {}),
    // The WGSL twin reads these by position.
    uniforms: { ...shared.uniforms, u_hold: 0, u_tight: 0 }
  });
}

type V3 = readonly number[];
type RolledPose = ComfortPose & { readonly up?: V3; readonly roll?: number };
/** The bike as the camera sees it: metres to the right, up and ahead. */
export interface InView { readonly right: number; readonly up: number; readonly depth: number }
const BIKE = { halfWidth: 0.85, halfHeight: 1.25, halfDepth: 1.8 } as const;
const dot = (a: V3, b: V3): number => a[0]! * b[0]! + a[1]! * b[1]! + a[2]! * b[2]!;

export class RolledComfort {
  private readonly inner: MotionComfort;
  /** Forward, and right and up as the shared pass takes them (right stays level). */
  private readonly forward = [0, 0, -1];
  private readonly right = [1, 0, 0];
  private readonly up = [0, 1, 0];
  private readonly move = [0, 0, 0];
  private readonly turn = [0, 0];
  private readonly bike = { x: 0, y: 0, z: 0, ...BIKE };
  private cos = 1;
  private sin = 0;
  private hold = 0;
  private tight = 0;

  constructor(private readonly host: ComfortHost) {
    const post = host.post;
    this.inner = new MotionComfort({
      ...(host.camera ? { camera: host.camera } : {}),
      ...(host.diagnostics ? { diagnostics: () => host.diagnostics!() } : {}),
      ...(post ? {
        post: {
          ...(post.addPostPass ? { addPostPass: (pass) => post.addPostPass!(pass.name === MIX_PASS ? holdingPass(pass) : pass) } : {}),
          ...(post.setPassUniform ? { setPassUniform: (pass, key, value) => post.setPassUniform!(pass, key, this.level(key, value)) } : {})
        }
      } : {})
    }, { strength: PHONE_RIDE });
  }

  /** Once per drawn frame; `bike` null when there is none in view, `riding` from the start of a race to its end, `opening` on the start straight. */
  update(dt: number, aspect: number, bike: InView | null, riding = false, opening = false): void {
    const pose = this.host.camera?.presented() as RolledPose | undefined;
    if (!pose) return;
    this.readRoll(pose);
    const { forward: f, right: r, up: u, bike: at } = this;
    if (bike) {
      // the point that lands on the bike once the shared pass has measured it along its level axes
      const e = pose.position;
      at.x = e[0]! + r[0]! * bike.right + u[0]! * bike.up + f[0]! * bike.depth;
      at.y = e[1]! + r[1]! * bike.right + u[1]! * bike.up + f[1]! * bike.depth;
      at.z = e[2]! + r[2]! * bike.right + u[2]! * bike.up + f[2]! * bike.depth;
    }
    this.inner.update(dt, aspect, bike ? at : null);
    const step = (PHONE_HOLD.share * Math.max(0, dt)) / PHONE_HOLD.seconds;
    this.hold = riding ? Math.min(PHONE_HOLD.share, this.hold + step) : Math.max(0, this.hold - step);
    this.host.post?.setPassUniform?.(MIX_PASS, "u_hold", this.hold);
    const pace = Math.max(0, dt) / OPENING.seconds;
    this.tight = riding && opening && aspect >= 1 ? Math.min(1, this.tight + pace) : Math.max(0, this.tight - pace);
    this.host.post?.setPassUniform?.(MIX_PASS, "u_tight", this.tight);
  }

  status(): ComfortStatus { return this.inner.status(); }
  dispose(): void { this.inner.dispose(); }

  private readRoll(pose: RolledPose): void {
    const { forward: f, right: r, up: u } = this, p = pose.position, t = pose.target;
    const x = t[0]! - p[0]!, y = t[1]! - p[1]!, z = t[2]! - p[2]!, l = Math.hypot(x, y, z) || 1;
    f[0] = x / l; f[1] = y / l; f[2] = z / l;
    const flat = Math.hypot(f[0], f[2]) || 1e-6;
    r[0] = -f[2] / flat; r[2] = f[0] / flat;
    u[0] = -f[1] * r[2]; u[1] = flat; u[2] = f[1] * r[0];
    const hint = pose.up ?? [0, 1, 0], angle = Math.atan2(-dot(hint, r), dot(hint, u)) + (pose.roll ?? 0);
    this.cos = Math.cos(angle); this.sin = Math.sin(angle);
  }

  private level(key: string, value: number | V3): number | V3 {
    const out = key === "u_move" ? this.move : key === "u_turn" ? this.turn : null;
    if (!out || typeof value === "number") return value;
    out[0] = value[0]! * this.cos + value[1]! * this.sin;
    out[1] = value[1]! * this.cos - value[0]! * this.sin;
    if (out.length > 2) out[2] = value[2]!;
    return out;
  }
}
