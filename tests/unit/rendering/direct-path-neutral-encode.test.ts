import { describe, expect, it } from "vitest";
import { resolveQrFlags } from "../../../packages/engine/src/contracts/flags";
import "../../../packages/rendering/src/lanes/prd01";
import { generateProgramImpl, OUTPUT_SRGB_CHUNK_GLSL } from "../../../packages/rendering/src/program/ProgramGenerator";
import { normalizeProgramFeatures, PROGRAM_OUTPUT_SRGB_FEATURE } from "../../../packages/rendering/src/program/ProgramFeatures";
import { programKey } from "../../../packages/rendering/src/program/ProgramKey";
import { TONE_MAPPING_OPERATORS_GLSL } from "../../../packages/rendering/src/output/ToneMappingOperators.glsl";
import { OUTPUT_SRGB_NEUTRAL_CHUNK_GLSL, PROGRAM_OUTPUT_TONE_FEATURE, directOutputTone, setDirectOutputTone } from "../../../packages/rendering/src/output/directOutputTone";
import { neutralToneMapping } from "../../../packages/rendering/src/post/ToneOperators";

/**
 * Plain look on the direct render path: a generated forward program that writes the canvas runs Khronos PBR Neutral
 * (the curve the output pass runs for the plain look) when its feature record carries `a3d.output.tone: "neutral"`.
 * Node cannot run GLSL, so this checks the generated source and the CPU reference of the curve; the pixel proof is
 * tests/browser/direct-path-parity.spec.ts on software WebGL2.
 */
const FLAGS = resolveQrFlags({ env: { A3D_QR_CORE: "v2" } });
const LIT_ONE_SUN = { lighting: "lit" as const, lights: { dir: 1, point: 0, spot: 0, rect: 0, clustered: false, hemisphere: false } };

function record(extra: Record<string, boolean | string>) {
  return normalizeProgramFeatures({ ...LIT_ONE_SUN, features: extra } as never);
}
function source(extra: Record<string, boolean | string>): string {
  const program = generateProgramImpl(record(extra), { flags: FLAGS });
  return program.fragment ?? (program as unknown as { fragmentSource: string }).fragmentSource;
}
const withoutMarker = (text: string): string => text.split("\n").filter((line) => !line.startsWith("// a3d-generated-program")).join("\n");
const squash = (text: string): string => text.replace(/\/\/.*$/gm, "").replace(/\s+/g, "");
function functionBody(text: string, name: string): string {
  const start = text.indexOf(`vec3 ${name}(`);
  if (start < 0) throw new Error(`${name} not found`);
  let depth = 0;
  for (let i = text.indexOf("{", start); i < text.length; i += 1) {
    if (text[i] === "{") depth += 1;
    if (text[i] === "}" && --depth === 0) return squash(text.slice(start, i + 1));
  }
  throw new Error(`${name} is not closed`);
}

describe("direct path neutral encode (plain look)", () => {
  const aces = source({ [PROGRAM_OUTPUT_SRGB_FEATURE]: true });
  const neutral = source({ [PROGRAM_OUTPUT_SRGB_FEATURE]: true, [PROGRAM_OUTPUT_TONE_FEATURE]: "neutral" });

  it("swaps only the encode chunk: the rest of the program is the ACES direct program", () => {
    expect(neutral).toContain(OUTPUT_SRGB_NEUTRAL_CHUNK_GLSL);
    expect(neutral).not.toContain("ACESFilmicToneMapping");
    expect(neutral).toContain("a3dColor = a3dEncodeForCanvas(a3dColor);");
    expect(aces).toContain(OUTPUT_SRGB_CHUNK_GLSL);
    expect(aces).not.toContain("NeutralToneMapping");
    expect(withoutMarker(neutral.replace(OUTPUT_SRGB_NEUTRAL_CHUNK_GLSL, OUTPUT_SRGB_CHUNK_GLSL))).toBe(withoutMarker(aces));
  });

  it("is a separate program: the tone bit is part of the key", () => {
    const acesKey = programKey(record({ [PROGRAM_OUTPUT_SRGB_FEATURE]: true }));
    const neutralKey = programKey(record({ [PROGRAM_OUTPUT_SRGB_FEATURE]: true, [PROGRAM_OUTPUT_TONE_FEATURE]: "neutral" }));
    expect(neutralKey).not.toBe(acesKey);
  });

  it("has no effect on a program that does not write the canvas", () => {
    const hdr = source({});
    const hdrWithTone = source({ [PROGRAM_OUTPUT_TONE_FEATURE]: "neutral" });
    expect(hdrWithTone).not.toContain("a3dEncodeForCanvas");
    expect(withoutMarker(hdrWithTone)).toBe(withoutMarker(hdr));
  });

  it("runs the output pass's own Khronos PBR Neutral function, character for character", () => {
    // The output pass compiles the non-P3 branch for an sRGB canvas; the chunk carries the same function text.
    expect(functionBody(OUTPUT_SRGB_NEUTRAL_CHUNK_GLSL, "NeutralToneMapping")).toBe(functionBody(TONE_MAPPING_OPERATORS_GLSL, "NeutralToneMapping"));
    // The encode wrapper has the ACES chunk's shape: clamp the input at zero, clamp the result to [0, 1], sRGB OETF.
    expect(functionBody(OUTPUT_SRGB_NEUTRAL_CHUNK_GLSL, "a3dEncodeForCanvas"))
      .toBe(functionBody(OUTPUT_SRGB_CHUNK_GLSL, "a3dEncodeForCanvas").replace("ACESFilmicToneMapping", "NeutralToneMapping"));
  });

  it("the curve is the identity below the knee apart from the dark offset, and compresses above it", () => {
    // A mid colour keeps its hue: every channel drops by the same 0.04 offset (the reason the plain look uses it).
    const mid = neutralToneMapping([0.5, 0.4, 0.3], 1);
    expect(mid[0]).toBeCloseTo(0.46, 6);
    expect(mid[1]).toBeCloseTo(0.36, 6);
    expect(mid[2]).toBeCloseTo(0.26, 6);
    // Scene white 1.0 lands above the 0.76 knee but well below 1 (0.96 - 0.04 offset compressed), never clipped.
    const white = neutralToneMapping([1, 1, 1], 1);
    expect(white[0]).toBeGreaterThan(0.76);
    expect(white[0]).toBeLessThan(0.96);
    expect(neutralToneMapping([8, 8, 8], 1)[0]).toBeLessThan(1);
  });

  it("is selected per device and defaults to the ACES encode", () => {
    const a = {};
    const b = {};
    expect(directOutputTone(a)).toBe("aces");
    expect(directOutputTone(undefined)).toBe("aces");
    setDirectOutputTone(a, "neutral");
    expect(directOutputTone(a)).toBe("neutral");
    expect(directOutputTone(b)).toBe("aces");
    setDirectOutputTone(a, "aces");
    expect(directOutputTone(a)).toBe("aces");
  });
});
