import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { ASPHALT_HALF, TILE_M } from "../../../examples/drift-and-deliver-port/textures";
import { lookFrame } from "../../../examples/drift-and-deliver-port/daylight";
import { FACADE_EVEN, SHIFT_WALLS, facadeEven, facadeMean } from "../../../examples/drift-and-deliver-port/look";
import { PHASES } from "../../../examples/drift-and-deliver-port/phases";
import { SHIFT_FAR_FRAGMENT, SHIFT_FAR_FRAGMENT_WGSL } from "../../../examples/drift-and-deliver-port/sky";
import { H, MEASURED, W, city, drive, paintedRoad, scanDrive, steady } from "./driveFilm";

/** DRIVE_SECONDS=90 scans a longer drive, DRIVE_SCALE another brightness than the one matched to GPU frames. */
const SECONDS = Number(process.env.DRIVE_SECONDS ?? 30), SCALE = Number(process.env.DRIVE_SCALE ?? MEASURED);

describe("Gridlock Courier on a hands-free drive (WCAG 2.3.1)", () => {
  it("flashes bare; with the one streak pass it passes, turns included, and no pixel of the courier changes", async () => {
    let courier = 0, changed = 0;
    const film = await scanDrive(drive(SECONDS), { bare: true, scale: SCALE, onFrame: (before, after) => {
      for (let i = 0; i < W * H; i++) if (before.courier[i]) { courier++; if ([0, 1, 2].some((k) => Math.abs(after[i * 3 + k]! - before.color[i * 3 + k]!) > 0.01)) changed++; }
    } });
    if (process.env.FILM_TRACE) console.log("drive", SECONDS, "s, scale", SCALE, "bare", film.none.violations.length, "violations; streaks", film.streaks.violations.join(" | ") || "none", "; detail left in turns", film.streaks.turning.toFixed(2), "; courier", changed, "of", courier);
    expect(film.none.violations.length).toBeGreaterThan(3);
    expect(film.streaks.violations).toEqual([]);
    expect(film.streaks.area).toBeLessThan(0.18); // the limit is 0.25, and the GPU picture holds more than this film
    expect(courier).toBeGreaterThan(100_000);
    expect(changed).toBe(0);
    expect(film.streaks.turning).toBeGreaterThan(0.65);
  }, 180_000);

  it("the check catches the near black asphalt with brighter stripes, as it flashed on the GPU in the turn 22 s in", async () => {
    const turn = drive(24.5).slice(19.5 * 60), old = paintedRoad("#5c626d", { white: "#8f9195", yellow: "#a98329" });
    const now = await scanDrive(turn), before = await scanDrive(turn, { road: old });
    if (process.env.FILM_TRACE) console.log("turn: now", now.streaks.area, "old road", before.streaks.area);
    expect(before.streaks.area).toBeGreaterThan(now.streaks.area + 0.05);
    expect(now.streaks.area).toBeLessThan(0.18);
  }, 180_000);

  it("distant towers sweep past in the turn 78 s in without flashing, which they did while each kept its own brightness", async () => {
    const turn = drive(80).slice(76.5 * 60), now = (await scanDrive(turn)).streaks, even = FACADE_EVEN as { share: number }, share = even.share;
    even.share = 0;
    try { expect((await scanDrive(turn)).streaks.violations.length).toBeGreaterThan(0); } finally { even.share = share; }
    if (process.env.FILM_TRACE) console.log("78 s turn", now.area);
    expect(now.violations).toEqual([]);
    expect(now.area).toBeLessThan(0.18);
  }, 180_000);

  // 83 km/h is 23 m/s. The streaks are weaker below full speed, so every speed there has to pass by itself.
  const SPEEDS = [9, 12, 16, 20, 23], routes = () => { const all = drive(80); return [["straight", all.slice(4 * 60, 9 * 60)], ["turn at 44 s", all.slice(44 * 60, 47.5 * 60)], ["turn at 76 s", all.slice(76.5 * 60)]] as const; };
  it("steady driving below full streak strength does not flash, straight or in a turn", async () => {
    for (const [name, route] of routes()) for (const speed of SPEEDS) {
      const { area, violations } = (await scanDrive(steady(route, speed))).streaks;
      if (process.env.FILM_TRACE) console.log("steady", name, speed, "m/s", area);
      expect(violations, `${name}, ${speed} m/s`).toEqual([]);
      expect(area, `${name}, ${speed} m/s`).toBeLessThan(0.18);
    }
  }, 600_000);

  it("that check catches the old street at each of those speeds, on each route", async () => {
    const road = paintedRoad("#5c626d", { white: "#8f9195", yellow: "#a98329" }), even = FACADE_EVEN as { share: number }, share = even.share;
    even.share = 0;
    try {
      for (const [name, route] of routes()) for (const speed of SPEEDS) expect((await scanDrive(steady(route, speed), { bare: true, road, props: "old" })).none.violations.length, `${name}, ${speed} m/s`).toBeGreaterThan(0);
    } finally { even.share = share; }
  }, 600_000);

  it("evens out distant facades only, by hue-keeping steps, the same in both languages", () => {
    const pale = facadeMean("tower", SHIFT_WALLS.tower[0]!), brick = facadeMean("brick", SHIFT_WALLS.brick[0]!), light = (c: readonly number[], k: number): number => (0.2126 * c[0]! + 0.7152 * c[1]! + 0.0722 * c[2]!) * k;
    expect([facadeEven(pale, 20), facadeEven(brick, FACADE_EVEN.from)]).toEqual([1, 1]);
    const far = [pale, brick].map((c) => light(c, facadeEven(c, 160)));
    expect(Math.abs(far[0]! - far[1]!)).toBeLessThan(0.4 * Math.abs(light(pale, 1) - light(brick, 1)));
    const source = readFileSync(resolve("examples/drift-and-deliver-port/look.ts"), "utf8");
    expect(source.match(/mix\(1\.0, evenLight, smoothstep\(FACADE_EVEN_FROM, FACADE_EVEN_FULL/g)).toHaveLength(2);
  });

  it("keeps the asphalt dark slate, not black, crossings included", () => {
    const { data, w } = city().road.levels[0]!, light = (x: number, z: number): number => { const i = (Math.floor((z / TILE_M) * w) * w + Math.floor((x / TILE_M) * w)) * 3; return 0.2126 * data[i]! + 0.7152 * data[i + 1]! + 0.0722 * data[i + 2]!; };
    for (const [x, z] of [[20, 3.7], [3.7, 20], [1, 2.5]] as const) { expect(light(x, z)).toBeGreaterThan(0.035); expect(light(x, z)).toBeLessThan(0.1); }
  });

  it("the skyline is drawn at its own colours, near the brightness of the sky by day and dark at night", () => {
    for (const code of [SHIFT_FAR_FRAGMENT, SHIFT_FAR_FRAGMENT_WGSL]) expect(code).not.toContain("a3dSrgbToLinear(texture");
    const light = PHASES.map((p) => lookFrame(p).far.farLight);
    expect(light[0]).toBeGreaterThan(0.38);
    expect(light.at(-1)).toBeLessThan(0.2);
  });

  it("keeps the wet paint and paving under 0.36 relative luminance, and still well above the asphalt", () => {
    const { data, w } = city().road.levels[0]!;
    const light = (x: number, z: number): number => { const i = (Math.floor((z / TILE_M) * w) * w + Math.floor((x / TILE_M) * w)) * 3; return 0.2126 * data[i]! + 0.7152 * data[i + 1]! + 0.0722 * data[i + 2]!; };
    let brightest = 0;
    for (let x = 0.03; x < TILE_M; x += 0.06) for (let z = 0.03; z < TILE_M; z += 0.06) brightest = Math.max(brightest, light(x, z));
    expect(brightest).toBeLessThan(0.36);
    expect(light(ASPHALT_HALF + 1.5, 30.5)).toBeGreaterThan(light(4, 30.5) + 0.15);
  });

  it("runs one motion pass, not two on top of each other", () => {
    const main = readFileSync(resolve("examples/drift-and-deliver-port/main.ts"), "utf8");
    expect(main).toContain("installSpeedStreaks(");
    expect(main).not.toContain("MotionComfort");
  });
});
