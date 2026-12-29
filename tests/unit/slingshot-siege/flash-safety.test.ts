import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { MotionComfort, contrastKept, screenSpeed } from "../../../examples/shared/motion-comfort";
import { FilmScanner } from "../../../packages/aura3d-cli/src/film-qa/scanner";
import { createSiegeShake, SHAKE } from "../../../apps/showcase-slingshot-siege/src/game/cameraShake";

/** The follow camera sweeps flags, crates and grass past behind a shot (2 of 15 s flagged on a real GPU). The pass itself is covered by tests/unit/shared/motion-comfort.test.ts. */
describe("flash safety", () => {
  it("runs the motion comfort pass every drawn frame for every player, and releases it with the app", () => {
    const main = readFileSync(new URL("../../../apps/showcase-slingshot-siege/src/main.ts", import.meta.url), "utf8");
    expect(main.match(/new MotionComfort\(app\)/g)).toHaveLength(1);
    expect(main).toMatch(/^const comfort = new MotionComfort\(app\);$/m);
    expect(main.match(/comfort\.update\(/g)).toHaveLength(1);
    expect(main.slice(main.indexOf("onRenderTermination"))).toContain("comfort.dispose();");
  });

  it("shakes the camera slowly: no jump, few turns, still at rest, and the same at any frame rate", () => {
    for (const fps of [30, 60, 144]) {
      const shake = createSiegeShake(), dt = 1 / fps;
      let before = 0, direction = 0, turns = 0, fastest = 0, widest = 0;
      for (let f = 0; f < fps * 4; f++) {
        const x = shake.step(dt, 1.6)[0], speed = (x - before) / dt;
        fastest = Math.max(fastest, Math.abs(speed));
        widest = Math.max(widest, Math.abs(x));
        if (Math.sign(speed) !== direction && speed !== 0) { direction = Math.sign(speed); turns++; }
        before = x;
      }
      // Four seconds at the strongest shake: under 3 to-and-fro a second, slower than the smear's threshold at the castle.
      expect(turns / 2 / 4, `${fps} fps`).toBeLessThan(2);
      expect(widest).toBeGreaterThan(0.2);
      expect(widest).toBeLessThan(0.3);
      expect(fastest).toBeLessThan(2.4);
      for (let f = 0; f < fps; f++) shake.step(dt, 0);
      expect([...shake.step(dt, 0)].map(Math.abs)).toEqual([0, 0, 0]);
    }
    for (const hz of SHAKE.hz) expect(hz).toBeLessThan(1.5);
    const paused = createSiegeShake();
    paused.step(0.1, 1.6);
    const held = [...paused.step(0, 1.6)];
    expect([...paused.step(0, 1.6)]).toEqual(held);
  });

  it("does not switch the motion smear on and off at the castle while it shakes", () => {
    let pose = { position: [2, 4, 12], target: [6, 1.5, 0], fov: 50 };
    const comfort = new MotionComfort({ camera: { presented: () => pose }, post: { addPostPass: () => () => undefined, setPassUniform: () => undefined } });
    const shake = createSiegeShake();
    for (let f = 0; f < 240; f++) {
      const [x, y, z] = shake.step(1 / 60, 1.6);
      pose = { ...pose, position: [2 + x, 4 + y, 12 + z] };
      comfort.update(1 / 60, 16 / 9, null);
      for (const u of [0.2, 0.35, 0.5]) expect(contrastKept(screenSpeed(comfort.uniforms, u, 0.55, 12.7))).toBeGreaterThan(0.98);
    }
  });

  it("passes the film check over stripes of cliff and sea at the strongest shake, where a jump every frame fails", () => {
    const W = 128, H = 72, FPS = 60, scan = (offset: (frame: number) => number) => {
      const scanner = new FilmScanner(W, H, FPS), frame = new Uint8Array(W * H * 3);
      for (let f = 0; f < FPS * 4; f++) {
        const slide = offset(f);
        for (let x = 0; x < W; x++) {
          const value = Math.sin((x + slide) * 0.45) > 0 ? 205 : 70;
          for (let y = 0; y < H; y++) frame.fill(value, (y * W + x) * 3, (y * W + x) * 3 + 3);
        }
        scanner.push(frame);
      }
      return scanner.finish("shake");
    };
    // Metres to pixels for something 5 m away while the camera aims 12 m ahead, on a picture this wide.
    const pixels = (metres: number) => metres * (H / 2 / Math.tan((25 * Math.PI) / 180)) * (1 / 5 - 1 / 12);
    const shake = createSiegeShake();
    expect(scan(() => pixels(shake.step(1 / FPS, 1.6)[0])).passed).toBe(true);
    let seed = 7;
    const jump = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296 - 0.5; };
    expect(scan(() => pixels(jump() * 1.6 ** 2 * 0.35)).passed).toBe(false);
  });

  it("feeds every hit to that one shake", () => {
    const main = readFileSync(new URL("../../../apps/showcase-slingshot-siege/src/main.ts", import.meta.url), "utf8");
    expect(main).toContain("cameraShake.step(dt, REDUCED ? 0 : trauma)");
    expect(main).not.toContain("shakeOffset");
    // The rig still freezes and kicks the lens; a trauma given to it would shake nothing.
    for (const [call] of main.matchAll(/impactRig\.trigger\([^)]*\)/g)) expect(call).not.toContain("trauma");
    expect(main).not.toContain("0x27d4eb2d");
  });
});
