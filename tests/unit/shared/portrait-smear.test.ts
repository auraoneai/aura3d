import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { TURN_COMFORT } from "../../../apps/showcase-pips-big-leap/src/game/turnComfort";
import { ChaseComfort } from "../../../apps/showcase-ramayan/src/motionComfort";
import { SPRINT_SMEAR } from "../../../apps/showcase-shape-shift-sprint/src/smear";
import { RunFade } from "../../../examples/ninja-runner-port/runFade";
import { LONG_SMEAR, MotionComfort, NARROW, NARROW_SMEAR, OWN_PEAK, SHORT_SMEAR, comfortPasses, keepHue, narrowShare, narrowStrength, screenSpeed, speedWidth, type ComfortHost } from "../../../examples/shared/motion-comfort";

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
  .replace(`\n  float ${OWN_PEAK}`, "").replace(`\n  let ${OWN_PEAK}`, "")
  .replace(keepHue("vec3", "float"), "").replace(keepHue("let", "let"), "")
  .replace(/\n  (?:float|let) narrow = [^\n]+/g, "")
  .replace(/ \* mix\(1\.0, [^()]+, narrow\)/g, "")
  .replace(/mix\(([^(),]+), [^(),]+, narrow\)/g, "$1");
const sha = (source: string): string => createHash("sha256").update(source).digest("hex").slice(0, 16);

type Rgb = readonly [number, number, number];
const linear = (code: number): number => { const c = code / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
const packed = (c: Rgb): Rgb => { const m = 1 + Math.max(...c); return [c[0] / m, c[1] / m, c[2] / m]; };
/**
 * Runs the brightness limit of a mixing pass, its own shader lines from below the average to the end, on one linear colour in
 * front of an even surrounding at full strength. The few vector operations in these lines are rewritten for JavaScript.
 */
function limited(source: string, colour: Rgb, road: Rgb, narrow: 0 | 1): Rgb {
  const from = source.indexOf("\n", source.search(/(?:float|let) around = /)), body = source.slice(from, source.search(/\n[^\n]*mixed \/ \(1\.0 - max/))
    .replace(/(?:float|vec3|let) (\w+) =/g, "const $1 =")
    .replace(/held = mixed \* (.*);/g, "held = scale(mixed, $1);").replace("held + (peak - held) * grey", "blend(held, grey3(peak), grey)")
    .replace(/mixed \*= (.*);/g, "mixed = scale(mixed, $1);").replace(/mixed = mixed \* (.*);/g, "mixed = scale(mixed, $1);")
    .replace(/vec3(?:<f32>)?\(dot\(mixed, LUMA\)\)/g, "grey3(dot(mixed))").replace(/mixed = mix\(mixed, /g, "mixed = blend(mixed, ");
  type C = { r: number; g: number; b: number };
  const of = (c: Rgb): C => ({ r: c[0], g: c[1], b: c[2] }), dot = (c: C): number => 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b, each = (c: C, fn: (v: number) => number): C => ({ r: fn(c.r), g: fn(c.g), b: fn(c.b) });
  const tools = {
    dot, LUMA: 0, mixed: of(packed(colour)), light: dot(of(packed(colour))), around: dot(of(packed(road))), narrow, fade: 1, pan: 0,
    max: Math.max, min: Math.min, abs: Math.abs, exp: Math.exp, sign: Math.sign, clamp: (v: number, a: number, b: number) => Math.min(b, Math.max(a, v)), select: (no: number, yes: number, when: boolean) => (when ? yes : no),
    mix: (a: number, b: number, t: number) => a * (1 - t) + b * t, smoothstep: (a: number, b: number, v: number) => { const t = Math.min(1, Math.max(0, (v - a) / (b - a))); return t * t * (3 - 2 * t); },
    scale: (c: C, by: number) => each(c, (v) => v * by), grey3: (v: number): C => ({ r: v, g: v, b: v }), blend: (a: C, b: C, t: number): C => ({ r: a.r + (b.r - a.r) * t, g: a.g + (b.g - a.g) * t, b: a.b + (b.b - a.b) * t })
  };
  const out = new Function(...Object.keys(tools), `${body}\nreturn mixed;`)(...Object.values(tools)) as C, open = 1 - Math.max(out.r, out.g, out.b);
  return [out.r / open, out.g / open, out.b / open];
}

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

  it("never lifts a saturated colour above its surroundings, or above itself, and keeps its hue", () => {
    const code = (r: number, g: number, b: number): Rgb => [linear(r), linear(g), linear(b)];
    const colours = { orange: code(255, 122, 26), red: code(230, 40, 40), blue: code(40, 90, 230), "dark red": code(110, 12, 12) }, roads = { pale: code(214, 208, 196), "mid grey": code(128, 128, 130) };
    const passes: readonly (readonly [string, Source, boolean])[] = [
      ["long", comfortPasses(one)[3]!, true], ["short", comfortPasses(one, SHORT_SMEAR)[3]!, true], ["Pip", comfortPasses(one, TURN_COMFORT)[3]!, true], ["Shape Shift", comfortPasses(one, SPRINT_SMEAR)[3]!, true],
      ["Ramayan", own((host) => new ChaseComfort(host)), true],
      // Shadowstep takes some of the saturation out of red on purpose.
      ["Shadowstep", own((host) => new RunFade(host)), false]
    ];
    for (const [name, { fragment }, exact] of passes) for (const source of [fragment.glsl, fragment.wgsl!]) for (const [road, around] of Object.entries(roads)) for (const [paint, colour] of Object.entries(colours)) {
      const seen = limited(source, colour, around, 1), label = `${name}: ${paint} on ${road}`;
      expect(Math.max(...seen), label).toBeLessThanOrEqual(Math.max(...colour, ...around) + 1e-6);
      // The hue is the place of the middle channel between the weakest and the strongest; grey does not move it.
      const hue = (c: Rgb): number => { const [low, mid, high] = [...c].sort((a, b) => a - b) as [number, number, number]; return (mid - low) / (high - low); };
      if (exact) expect(hue(seen), label).toBeCloseTo(hue(colour), 5);
      expect(seen.indexOf(Math.max(...seen)), label).toBe(colour.indexOf(Math.max(...colour)));
      expect(Math.max(...seen) / Math.min(...seen), label).toBeGreaterThan(1.15);
      // The brightness step is still limited, or the paint would flash: the packed step the pass allows, with some room.
      const step = (c: Rgb): number => { const p = packed(c); return 0.2126 * p[0] + 0.7152 * p[1] + 0.0722 * p[2]; };
      expect(step(seen), label).toBeLessThanOrEqual(Math.max(step(colour), step(around)) + 1e-6);
      if (step(colour) < step(around)) expect(step(seen), label).toBeGreaterThanOrEqual(Math.min(step(colour), step(around)) - 1e-6);
    }
  });

  it("still brings saturated paint close to a pale road, or Splat would flash", () => {
    const { glsl } = comfortPasses(one)[3]!.fragment, orange: Rgb = [1, 0.13, 0.01], road: Rgb = [0.62, 0.57, 0.48], luma = (c: Rgb): number => { const p = packed(c); return 0.2126 * p[0] + 0.7152 * p[1] + 0.0722 * p[2]; };
    expect(luma(road) - luma(limited(glsl, orange, road, 1))).toBeLessThanOrEqual(NARROW_SMEAR.limit.dark + 1e-6);
    // What the pass did before: the red channel at 49 times white.
    expect(Math.max(...limited(glsl.replace(keepHue("vec3", "float"), ""), orange, road, 1))).toBeGreaterThan(40);
  });

  it("still lifts dark grey things and lowers bright ones", () => {
    const { glsl } = comfortPasses(one)[3]!.fragment, pale: Rgb = [0.6, 0.6, 0.6], dark: Rgb = [0.03, 0.03, 0.03], light = limited(glsl, [0.9, 0.9, 0.9], dark, 1);
    expect(limited(glsl, dark, pale, 1)[0]).toBeGreaterThan(0.1);
    expect(limited(glsl, dark, pale, 1)[0]).toBeLessThanOrEqual(0.6);
    expect(light[0]).toBeLessThan(0.2);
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
