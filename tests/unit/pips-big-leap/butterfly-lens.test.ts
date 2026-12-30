import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { game } from "@aura3d/engine";
import { createCustomShaderMaterial } from "../../../packages/engine/src/agent-api/compiler/customMaterial";
import { injectPortableBindings } from "../../../packages/rendering/src/WebGPUDevice";
import { autopilotInput, autopilotRescue, createAutopilotMemory } from "../../../apps/showcase-pips-big-leap/src/game/autopilot";
import { computeFollowCameraPose, followCameraClearance } from "../../../apps/showcase-pips-big-leap/src/game/framing";
import { miniatureFramingFor } from "../../../apps/showcase-pips-big-leap/src/game/looks";
import { createPlayer, stepPlayer } from "../../../apps/showcase-pips-big-leap/src/game/player";
import { createMeadowButterfliesNode } from "../../../apps/showcase-pips-big-leap/src/game/wave3Meadow";
import { buildWorld, tickPlatforms } from "../../../apps/showcase-pips-big-leap/src/game/world";
import { worldSpec } from "../../../apps/showcase-pips-big-leap/src/game/worlds";

const DT = 1 / 60, WIDE = 16 / 9;
type Spec = { readonly glsl: { readonly vertex: string; readonly fragment: string }; readonly wgsl: { readonly vertex: string; readonly fragment: string } };
/** The first object inside the node that passes `is`. */
function inside<T>(root: unknown, is: (o: Record<string, unknown>) => boolean): T {
  const seen = new Set<unknown>(), open: unknown[] = [root];
  for (const o of open) {
    if (!o || typeof o !== "object" || seen.has(o)) continue;
    seen.add(o);
    if (is(o as Record<string, unknown>)) return o as T;
    open.push(...Object.values(o));
  }
  throw new Error("not found in the node");
}
const node = createMeadowButterfliesNode(worldSpec("w1"), 1)!.toJSON();
const spec = inside<Spec>(node, (o) => typeof (o.glsl as { vertex?: unknown } | undefined)?.vertex === "string");
const geometry = inside<{ positions: Float32Array; normals: Float32Array }>(node, (o) => o.positions instanceof Float32Array && o.normals instanceof Float32Array);

/** Size of a butterfly at a distance from the lens, read from the shader itself: 1 where it does not fold them. */
function foldOf(vertex: string): (metres: number) => number {
  const m = /fold = smoothstep\(([\d.]+), ([\d.]+), length\(\((?:aura\.u_)?viewMatrix \* (?:aura\.u_)?modelMatrix \* vec4(?:<f32>)?\(center, 1\.0\)\)\.xyz\)\)/.exec(vertex);
  if (!m || !/localWing = vec3(?:<f32>)?\([^;]*, chord\) \* fold;/.test(vertex)) return () => 1;
  return (d) => { const t = Math.min(1, Math.max(0, (d - Number(m[1])) / (Number(m[2]) - Number(m[1])))); return t * t * (3 - 2 * t); };
}

const fract = (v: number): number => v - Math.floor(v);
const flies = Array.from({ length: geometry.positions.length / 24 }, (_, i) => {
  const o = i * 24, seed = geometry.normals[o + 2]!;
  let span = 0;
  for (let v = 0; v < 8; v++) span = Math.max(span, Math.abs(geometry.normals[o + v * 3]!));
  return { x: geometry.positions[o]!, y: geometry.positions[o + 1]!, z: geometry.positions[o + 2]!, seed, span };
});

/** Widest butterfly in front of the lens during the autopilot's 16:9 run, as a share of the picture's width; the shader's orbits, at ten starts of its clock. */
function widest(fold: (metres: number) => number): { readonly share: number; readonly ahead: number } {
  const built = buildWorld(worldSpec("w1")), p = createPlayer(built), memory = createAutopilotMemory(), seeds = new Set<string>(), framing = miniatureFramingFor(WIDE);
  const assist = game.jumpAssist({ coyoteMs: built.motion.tuning.coyoteMs, bufferMs: built.motion.tuning.jumpBufferMs }), width = 2 * Math.tan((framing.fov * Math.PI) / 360) * WIDE;
  let clearance = -1, clock = 0, share = 0, ahead = 0;
  for (let f = 0; f < 30 / DT; f++) {
    clock += DT;
    for (const e of stepPlayer(p, built, autopilotInput(memory, built, p, { worldClock: clock, seeds, bossAlive: false }, DT, false, undefined), DT, { doubleJump: false, assist, bossVulnerable: false, bossAt: undefined })) if (e.kind === "seed" && e.id) seeds.add(e.id);
    autopilotRescue(built, p);
    tickPlatforms(built, clock, () => null);
    const want = followCameraClearance(p, built.cameraObstacles, p.x - Math.sin(p.camYaw) * framing.boom, p.z - Math.cos(p.camYaw) * framing.boom, p.y + framing.lift);
    clearance = clearance < 0 ? want : clearance + (want - clearance) * (1 - Math.exp(-(want < clearance ? 14 : 8) * DT));
    if (f % 2) continue;
    const { position: eye, target } = computeFollowCameraPose({ x: p.x, y: p.y, z: p.z, camYaw: p.camYaw, baseBoom: framing.boom, baseLift: framing.lift, targetLift: 0.55, fov: framing.fov, clearance });
    const d = [target[0] - eye[0], target[1] - eye[1], target[2] - eye[2]] as const, length = Math.hypot(...d);
    for (let start = 0; start < 10; start++) for (const { x, y, z, seed, span } of flies) {
      const t = clock + start, phase = seed * 6.2831853, a = t * (0.42 + fract(seed * 3.17) * 0.34) + phase;
      const at = [x + Math.sin(a) * (0.85 + fract(seed * 5.13) * 1.65) - eye[0], y + Math.sin(a * 2.3 + phase) * 0.34 + Math.cos(t * 1.9 + phase) * 0.14 - eye[1], z + Math.sin(a * 2 + 0.7) * 0.55 * (0.75 + fract(seed * 9.71) * 1.55) - eye[2]] as const;
      const depth = (at[0] * d[0] + at[1] * d[1] + at[2] * d[2]) / length, away = Math.hypot(...at);
      if (depth < away * 0.75) continue;
      const seen = (2 * span * fold(away)) / depth / width;
      share = Math.max(share, seen);
      if (away > 3 && away < 6) ahead = Math.max(ahead, seen);
    }
  }
  return { share, ahead };
}

describe("meadow butterflies at the lens", () => {
  it("never fill the picture: they fold away before the camera flies through them, and keep their size further off", () => {
    for (const vertex of [spec.glsl.vertex, spec.wgsl.vertex]) {
      const fold = foldOf(vertex);
      expect(fold(0.5)).toBe(0);
      expect(fold(3)).toBe(1);
      expect(fold(4.5)).toBe(1);
    }
    const now = widest(foldOf(spec.glsl.vertex)), whole = widest(() => 1);
    // The run really takes the lens through them: whole, one is wider than half the picture.
    expect(whole.share).toBeGreaterThan(0.5);
    expect(now.share).toBeLessThan(0.15);
    expect(now.ahead).toBeCloseTo(whole.ahead, 6);
  }, 60_000);

  it.skipIf(spawnSync("naga", ["--version"]).status !== 0 || spawnSync("glslangValidator", ["--version"]).status !== 0)("compiles in both shader languages", () => {
    const made = createCustomShaderMaterial(inside(node, (o) => o === (spec as unknown)) as Parameters<typeof createCustomShaderMaterial>[0], "pip-butterflies"), dir = mkdtempSync(join(tmpdir(), "pip-butterflies-"));
    try {
      const bindings = (made as unknown as { readonly bindings: Parameters<typeof injectPortableBindings>[1] }).bindings;
      const files = [["glslangValidator", "fly.vert", made.sources.glsl.vertex], ["glslangValidator", "fly.frag", made.sources.glsl.fragment], ["naga", "vertex.wgsl", injectPortableBindings(made.sources.wgsl!.vertex, bindings)], ["naga", "fragment.wgsl", injectPortableBindings(made.sources.wgsl!.fragment, bindings)]] as const;
      for (const [tool, name, source] of files) {
        writeFileSync(join(dir, name), source);
        const r = spawnSync(tool, [join(dir, name)], { encoding: "utf8" });
        expect(r.status, `${name}: ${r.stdout}${r.stderr}`).toBe(0);
      }
    } finally {
      made.dispose();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
