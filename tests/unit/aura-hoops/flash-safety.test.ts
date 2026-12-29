import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { agxToneMapping } from "../../../packages/rendering/src/post/ToneOperators";
import { BEHIND_GLASS_LAMP, BOARD_GLOW, HOOP_GLOW, NIGHT_CROWD_LIGHT, NIGHT_CROWD_TINT, RIM_SPARK_GLOW, SCORE_GLOW } from "../../../apps/showcase-aura-hoops-3d/src/diegetic";
import { courtCrowdNodes } from "../../../apps/showcase-aura-hoops-3d/src/crowd";
import { dualSwishNetSpec } from "../../../apps/showcase-aura-hoops-3d/src/hoopsShaders";
import { buildTemperedBackboardNode } from "../../../apps/showcase-aura-hoops-3d/src/art/proceduralModels";
import { COURT_RIGS, LAMP_EMISSIVE, RUCKER_STANCHION_LAMPS, courtLampNodes } from "../../../apps/showcase-aura-hoops-3d/src/courtRigs";
import { HOOP_MATERIALS } from "../../../apps/showcase-aura-hoops-3d/src/hoopMaterials";

/** Rucker's night sky as measured in a captured frame (1, 37, 89), and how much brighter the panel was drawn than AgX alone predicts. */
const SKY = 0.02, CAPTURE_GAIN = 1.2;
const linear = (hex: string): number[] => [1, 3, 5].map((i) => { const c = parseInt(hex.slice(i, i + 2), 16) / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
const shown = (rgb: readonly number[], gain: number): number => {
  const [r, g, b] = agxToneMapping(rgb.map((v) => v * gain) as unknown as readonly [number, number, number], 0.98);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

describe("Aura Hoops flash safety behind the Rucker basket", () => {
  it("keeps the big board within one flash step (0.1) of the night sky, with a margin", () => {
    expect(shown(linear(BOARD_GLOW.color), BOARD_GLOW.intensity) * CAPTURE_GAIN - SKY).toBeLessThan(0.08);
  });

  it("still lets the score stand out from the board", () => {
    expect(shown(linear(SCORE_GLOW.color), SCORE_GLOW.intensity)).toBeGreaterThan(3 * shown(linear(BOARD_GLOW.color), BOARD_GLOW.intensity));
  });

  it("keeps the lit lines on and behind the glass dim, and mounts the backboard with them", () => {
    for (const [name, glow] of Object.entries(HOOP_GLOW)) expect(glow, name).toBeLessThanOrEqual(0.9);
    const board = buildTemperedBackboardNode({ overrides: HOOP_MATERIALS.backboard, boardZ: -0.35, boardHalfW: 0.9, boardY0: 2.82, boardY1: 3.9, rimY: 3.05, lookOriginal: false });
    const glows: number[] = [];
    JSON.stringify(board.toJSON(), (key, value: unknown) => {
      if (key === "emissiveIntensity" && typeof value === "number") glows.push(value);
      return key === "positions" || key === "normals" || key === "indices" ? undefined : value;
    });
    expect(glows.length).toBeGreaterThanOrEqual(3);
    expect(Math.max(...glows)).toBeLessThanOrEqual(HOOP_GLOW.clockDigits);
  });

  it("dims only the lamp that shows through the glass", () => {
    const lamps = courtLampNodes(COURT_RIGS.rucker)[0]!.toJSON() as unknown as { instances: { position: readonly number[] }[]; instanceColors: string[]; instanceColorTarget: string };
    expect(lamps.instanceColors).toHaveLength(lamps.instances.length);
    expect(lamps.instanceColorTarget).toBe("both");
    const behind = RUCKER_STANCHION_LAMPS.find(([x]) => x === 0)!;
    lamps.instances.forEach(({ position }, i) => expect(lamps.instanceColors[i]).toBe(position[0] === behind[0] && position[2] === behind[2] ? BEHIND_GLASS_LAMP : "#ffffff"));
    expect(linear(BEHIND_GLASS_LAMP)[0]! * LAMP_EMISSIVE).toBeLessThan(0.4);
  });

  it("dims the crowd under the night board only, in both shader languages", () => {
    const lights = (court: "rucker" | "venice") => courtCrowdNodes(court, "#888888").flatMap((node) => {
      const custom = (node.toJSON() as unknown as { material?: { custom?: { uniforms: { crowdLight?: { value: number } }; glsl: { fragment: string }; wgsl: { fragment: string } } } }).material?.custom;
      if (!custom?.uniforms.crowdLight) return [];
      expect(custom.glsl.fragment).toContain("lit * crowdLight");
      expect(custom.wgsl.fragment).toContain("lit * aura.u_crowdLight");
      return [custom.uniforms.crowdLight.value];
    });
    expect(lights("rucker")).toEqual(Array(5).fill(NIGHT_CROWD_LIGHT));
    expect(lights("venice")).toEqual(Array(5).fill(1));
    expect(linear(NIGHT_CROWD_TINT)[0]).toBeCloseTo(NIGHT_CROWD_LIGHT, 2);
  });

  it("hides the finish's spark and ring while the replay holds the sim", () => {
    const main = readFileSync(new URL("../../../apps/showcase-aura-hoops-3d/src/main.ts", import.meta.url), "utf8");
    const run = main.slice(main.indexOf("function runBroadcast"), main.indexOf("function runBroadcast") + 900);
    expect(run).toMatch(/kind === "replay" && !broadcastRan\) \{[\s\S]*rimSparksCard\?\.setVisible\(false\);[\s\S]*hoopsLivingShockwaveHandle\?\.setVisible\(false\);[\s\S]*broadcastRan = shot !== null;/);
  });

  it("does not light the net up on a swish", () => {
    const spec = dualSwishNetSpec(true);
    for (const source of [spec.glsl!.fragment, spec.wgsl!.fragment]) {
      expect(Number(source!.match(/swishState\.x \* ([\d.]+)\);/)![1])).toBeLessThanOrEqual(0.05);
    }
    expect(RIM_SPARK_GLOW).toBeLessThanOrEqual(0.5);
  });
});
