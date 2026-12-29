import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { TURN_COMFORT } from "../../../apps/showcase-pips-big-leap/src/game/turnComfort";
import { ChaseComfort } from "../../../apps/showcase-ramayan/src/motionComfort";
import { SPRINT_SMEAR } from "../../../apps/showcase-shape-shift-sprint/src/smear";
import { RunFade } from "../../../examples/ninja-runner-port/runFade";
import { LONG_SMEAR, MotionComfort, NARROW, NARROW_SMEAR, SHORT_SMEAR, comfortPasses, narrowShare, narrowStrength, screenSpeed, speedWidth, type ComfortHost } from "../../../examples/shared/motion-comfort";

const PHONE = 390 / 844, WIDE = 16 / 9;
type Source = { readonly fragment: { readonly glsl: string; readonly wgsl?: string } };
const one = new MotionComfort({}).uniforms, two = new MotionComfort({}, { subjects: 2 }).uniforms;
/** The mixing pass a game registers in place of the shared one. */
function own(make: (host: ComfortHost) => unknown): Source {
  const added: Source[] = [];
  make({ camera: { presented: () => ({ position: [0, 0, 0], target: [0, 0, 1], fov: 50 }) }, post: { addPostPass: (pass) => { added.push(pass); return () => undefined; }, setPassUniform: () => undefined } });
  return added.at(-1)!;
}
/** The shader as it computes with `narrow` at 0: mix(a, b, 0) is a, and a factor of 1 changes nothing. */
const atZero = (source: string): string => source
  .replace(/\n  (?:float|let) narrow = [^\n]+/g, "")
  .replace(/ \* mix\(1\.0, [^()]+, narrow\)/g, "")
  .replace(/mix\(([^(),]+), [^(),]+, narrow\)/g, "$1");
const sha = (source: string): string => createHash("sha256").update(source).digest("hex").slice(0, 16);

describe("the smear in portrait frames", () => {
  it("computes at 16:9 exactly what the shaders of the passed flash checks computed", () => {
    for (const aspect of [NARROW.none, 1.6, WIDE, 844 / 390, 21 / 9]) expect(narrowShare([aspect, 1])).toBe(0);
    const long = comfortPasses(one);
    // Hashes of the GLSL and WGSL sources before portrait frames got values of their own (commit 445dc46da0).
    const before: readonly (readonly [string, Source, string, string])[] = [
      ["average", long[0]!, "e35b8ccf8df7c973", "adf8c1509e2bd924"], ["blur x", long[1]!, "dc11e6417d5cba1d", "85d93304c64c8d93"], ["blur y", long[2]!, "66c3aa63fc654eae", "45321277cd6fd5c5"],
      ["long", long[3]!, "44ab3f00a0c486f0", "a8333795eeff87cd"], ["long, two subjects", comfortPasses(two)[3]!, "3774dcd62979dea0", "e93e5ebf711d6da9"],
      ["short", comfortPasses(one, SHORT_SMEAR)[3]!, "53ae17f759ee684e", "ae6e3e501b14b5cd"], ["short, two subjects", comfortPasses(two, SHORT_SMEAR)[3]!, "0f0c7f79330fb458", "80ce151b53b40e0e"],
      ["Pip", comfortPasses(one, TURN_COMFORT)[3]!, "edd289512880775d", "73cb1002b619b52a"], ["Shape Shift", comfortPasses(one, SPRINT_SMEAR)[3]!, "7e931f8555bf5927", "048a9a0cff317c3e"],
      ["Ramayan", own((host) => new ChaseComfort(host)), "85bb891fb114f97f", "8ad52c41f600b85d"], ["Shadowstep", own((host) => new RunFade(host)), "99540c1d7d8b67d6", "34a57d1889610439"]
    ];
    for (const [name, { fragment }, glsl, wgsl] of before) expect([name, sha(atZero(fragment.glsl)), sha(atZero(fragment.wgsl!))]).toEqual([name, glsl, wgsl]);
  });

  it("counts the same motion as equally fast on a phone and on a desktop", () => {
    const turning = (aspect: number) => ({ ...one, move: [0, 0, 0] as [number, number, number], turn: [0.5, 0] as [number, number], lens: [0.5 * aspect, 0.5] as [number, number] });
    expect(narrowShare([PHONE, 1])).toBe(1);
    expect(screenSpeed(turning(PHONE), 0.5, 0.5, 10) / screenSpeed(turning(WIDE), 0.5, 0.5, 10)).toBeCloseTo(1, 6);
    // In widths of its own frame the phone counted 3.8 times as much.
    expect(speedWidth([PHONE, 1]) / (2 * PHONE)).toBeCloseTo(3.85, 1);
  });

  it("smears a phone frame by a few pixels, with few reads and a tighter brightness limit", () => {
    for (const strength of [LONG_SMEAR, SHORT_SMEAR, TURN_COMFORT, SPRINT_SMEAR]) {
      const { smear, limit } = narrowStrength(strength);
      expect(smear.longest * WIDE * 844).toBeLessThan(13);
      expect(smear.taps).toBeLessThanOrEqual(6);
      expect(limit.bright).toBeLessThanOrEqual(0.03);
    }
    expect(narrowStrength(TURN_COMFORT)).toBe(NARROW_SMEAR);
    // A game with a shorter smear than that keeps its own speeds and limit.
    const brief = { ...LONG_SMEAR, smear: { ...LONG_SMEAR.smear, seconds: 0.012, longest: 0.016, taps: 5 } };
    expect(narrowStrength(brief)).toMatchObject({ from: brief.from, limit: brief.limit, smear: { seconds: 0.012, longest: 0.008, taps: 5 } });
  });
});
