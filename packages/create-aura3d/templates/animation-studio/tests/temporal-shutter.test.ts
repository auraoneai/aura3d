import { afterEach, describe, expect, it, vi } from "vitest";
import {
  accumulateDisplay,
  accumulateLinear,
  linearToSrgb8,
  parseShutterArg,
  parseSubframesArg,
  planSubframes,
  projectToPixels,
  subframeOffsets,
  toneMapLinearToDisplay,
  type ShutterCameraPose
} from "../src/render/temporal-shutter";
import { createSeekAccumulate } from "../src/render/seek-accumulate";
import { pickDeterminismFrames, resolveTemporalShutterConfig } from "../scripts/render-live";

const W = 320;
const H = 32;
const FPS = 30;

/** Camera at the origin panning (yaw) at `omega` rad/s, looking down -Z at t = 0. */
const panCamera = (omega: number) => (t: number): ShutterCameraPose => ({
  position: [0, 0, 0],
  target: [Math.sin(omega * t) * 10, 0, -Math.cos(omega * t) * 10],
  fov: 50
});
const locked = (): ShutterCameraPose => ({ position: [0, 0, 5], target: [0, 0, 0], fov: 45 });

/** Static sign (radiance 4) placed where a camera panning at `omega` looks at t = 0.5. */
const signAt = (omega: number, halfWidth = 0.15): readonly [readonly [number, number, number], readonly [number, number, number]] => {
  const yaw = omega * 0.5;
  const c = [Math.sin(yaw) * 10, 0, -Math.cos(yaw) * 10];
  const r = [Math.cos(yaw), 0, Math.sin(yaw)];
  return [[c[0]! - r[0]! * halfWidth, 0, c[2]! - r[2]! * halfWidth], [c[0]! + r[0]! * halfWidth, 0, c[2]! + r[2]! * halfWidth]];
};

/** Linear HDR frame of the sign seen through `pose`. */
function renderSign(pose: ShutterCameraPose, sign: ReturnType<typeof signAt>): Float32Array {
  const out = new Float32Array(W * H * 4);
  const a = projectToPixels(pose, sign[0], W, H);
  const b = projectToPixels(pose, sign[1], W, H);
  for (let y = 0; y < H; y += 1) {
    for (let x = 0; x < W; x += 1) {
      const i = (y * W + x) * 4;
      const inside = a && b && x + 0.5 >= Math.min(a[0], b[0]) && x + 0.5 < Math.max(a[0], b[0]) && y >= 8 && y < 24;
      const v = inside ? 4 : 0;
      out[i] = v;
      out[i + 1] = v;
      out[i + 2] = v;
      out[i + 3] = 1;
    }
  }
  return out;
}

/** Rising/falling edge runs along the centre row (same-sign runs merge across flat spans). */
function edgeRuns(frame: Float32Array): number {
  const row = H / 2;
  let runs = 0;
  let last = 0;
  for (let x = 0; x < W - 1; x += 1) {
    const d = frame[(row * W + x + 1) * 4]! - frame[(row * W + x) * 4]!;
    const s = d > 1e-4 ? 1 : d < -1e-4 ? -1 : 0;
    if (s !== 0 && s !== last) {
      runs += 1;
      last = s;
    }
  }
  return runs;
}

function shutterFrame(cameraAt: (t: number) => ShutterCameraPose, sign: ReturnType<typeof signAt>, t: number, subframes: "auto" | number): { frame: Float32Array; n: number } {
  const plan = planSubframes(cameraAt, t, FPS, { width: W, height: H, subframes });
  return { frame: accumulateLinear(plan.offsets.map((o) => renderSign(cameraAt(t + o), sign))), n: plan.subframes };
}

describe("planSubframes (LR-WP-8)", () => {
  it("spreads offsets evenly across the shutter, centred on t", () => {
    expect(subframeOffsets(1, 0.02)).toEqual([0]);
    const o = subframeOffsets(4, 1 / 60);
    expect(o.length).toBe(4);
    expect(o.reduce((s, x) => s + x, 0)).toBeCloseTo(0, 12);
    expect(o[3]! - o[0]!).toBeCloseTo((1 / 60) * 0.75, 12);
  });

  it("a locked camera needs one sample; a whip-pan needs ceil(speedPx / 8) capped at 16", () => {
    expect(planSubframes(locked, 1, FPS, { width: W, height: H }).subframes).toBe(1);
    const slow = planSubframes(panCamera(2), 0.5, FPS, { width: W, height: H });
    expect(slow.subframes).toBe(Math.min(16, Math.max(1, Math.ceil(slow.speedPx / 8))));
    expect(slow.subframes).toBeGreaterThan(1);
    const whip = planSubframes(panCamera(30), 0.5, FPS, { width: W, height: H });
    expect(whip.speedPx).toBeGreaterThan(16 * 8);
    expect(whip.subframes).toBe(16);
  });

  it("honours a fixed N and the shutter angle", () => {
    const p = planSubframes(panCamera(2), 0.5, FPS, { width: W, height: H, subframes: 5, shutterDeg: 90 });
    expect(p.subframes).toBe(5);
    expect(p.exposureSec).toBeCloseTo(90 / 360 / FPS, 12);
  });

  it("never samples across a cut", () => {
    const p = planSubframes(panCamera(4), 1.0, FPS, { width: W, height: H, subframes: 8, window: [1.0, 2.0] });
    expect(Math.min(...p.offsets)).toBeGreaterThanOrEqual(0);
  });

  it("parses --subframes and --shutter", () => {
    expect(parseSubframesArg("auto")).toBe("auto");
    expect(parseSubframesArg("6")).toBe(6);
    expect(() => parseSubframesArg("17")).toThrow();
    expect(parseShutterArg("180")).toBe(180);
    expect(() => parseShutterArg("0")).toThrow();
  });
});

describe("accumulation (LR-WP-8)", () => {
  it("linear accumulation is exact and tone-maps once", () => {
    const a = new Float32Array([0, 0, 0, 1, 8, 8, 8, 1]);
    const b = new Float32Array([2, 2, 2, 1, 0, 0, 0, 1]);
    const mean = accumulateLinear([a, b]);
    expect(Array.from(mean)).toEqual([1, 1, 1, 1, 4, 4, 4, 1]);
    const once = toneMapLinearToDisplay(mean);
    const perFrame = accumulateDisplay([toneMapLinearToDisplay(a), toneMapLinearToDisplay(b)]);
    // The bright HDR sample keeps its energy when averaged before the tone curve.
    expect(once[4]!).toBeGreaterThan(perFrame[4]! - 1);
    expect(once[0]).not.toBe(perFrame[0]);
  });

  it("display fallback is the identity on identical frames", () => {
    const f = new Uint8ClampedArray([0, 64, 128, 255, 255, 1, 2, 200]);
    expect(Array.from(accumulateDisplay([f, f, f]))).toEqual(Array.from(f));
    expect(linearToSrgb8(1)).toBe(255);
  });

  it("whip-pan: the static sign shows one blurred outline with auto subframes, ghost copies with too few", () => {
    const whip = panCamera(8);
    const sign = signAt(8, 0.16);
    const sharp = renderSign(whip(0.5), sign);
    expect(edgeRuns(sharp)).toBe(2);
    const auto = shutterFrame(whip, sign, 0.5, "auto");
    expect(auto.n).toBeGreaterThan(2);
    expect(edgeRuns(auto.frame)).toBe(2);
    const ghosted = shutterFrame(whip, sign, 0.5, 2);
    expect(edgeRuns(ghosted.frame)).toBeGreaterThan(2);
  });
});

describe("render-live temporal + determinism config", () => {
  it("flags win; recipe temporalSubframes enables; --no-temporal disables", () => {
    expect(resolveTemporalShutterConfig({}, undefined).enabled).toBe(false);
    const recipe = resolveTemporalShutterConfig({}, { shutter: 0.5, temporalSubframes: 6 });
    expect(recipe).toMatchObject({ enabled: true, mode: 6, shutterDeg: 180, source: "recipe" });
    expect(resolveTemporalShutterConfig({ subframes: "auto", shutterDeg: 90 }, { shutter: 0.5, temporalSubframes: 6 })).toMatchObject({ mode: "auto", shutterDeg: 90, source: "flag" });
    expect(resolveTemporalShutterConfig({ noTemporal: true, subframes: 4 }, undefined).enabled).toBe(false);
  });

  it("picks 3 sampled frames in reverse order", () => {
    const samples = [0, 10, 20, 30, 40].map((frame) => ({ frame }));
    expect(pickDeterminismFrames(samples).map((s) => s.frame)).toEqual([40, 20, 0]);
  });
});

describe("createSeekAccumulate labels", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("lays labels out at the frame's own time and draws them once, on the averaged image", async () => {
    let encoded: number[] = [];
    vi.stubGlobal("ImageData", class { constructor(readonly data: Uint8ClampedArray) {} });
    vi.stubGlobal("document", {
      createElement: () => ({
        getContext: () => ({ putImageData: (image: { data: Uint8ClampedArray }) => { encoded = [...image.data]; } }),
        toDataURL: () => `png:${encoded.join(",")}`
      })
    });
    for (const statefulSeek of [true, false]) {
      let now = -1;
      const painted: string[] = [];
      const run = createSeekAccumulate<number>({
        statefulSeek,
        seek: async (t) => (now = t),
        captureDisplay: async () => ({ width: 1, height: 1, data: new Uint8ClampedArray([now < 1 ? 100 : 200, 0, 0, 255]) }),
        labelPainter: () => {
          const at = now;
          return async (dataUrl) => { painted.push(dataUrl); return `${dataUrl}+labels@${at}`; };
        }
      });
      const result = await run(1, [-0.1, 0.1]);
      expect(painted).toHaveLength(1);
      const averaged = accumulateDisplay([new Uint8ClampedArray([100, 0, 0, 255]), new Uint8ClampedArray([200, 0, 0, 255])]);
      expect(painted[0]).toBe(`png:${[...averaged].join(",")}`);
      expect(result.dataUrl).toBe(`${painted[0]}+labels@1`);
    }
  });
});
