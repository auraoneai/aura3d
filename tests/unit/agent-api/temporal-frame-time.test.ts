/**
 * The temporal frame time reaches the post chain in seconds. It was the millisecond delta clamped to 1, so every app's
 * motion blur ran with a sixtieth of its shutter and showed nothing.
 */
import { describe, expect, it } from "vitest";
import { createProductionRuntimeRendererInput } from "../../../packages/engine/src/agent-api/compiler/renderInput";
import { effects, primitives, scene } from "@aura3d/engine";

describe("temporal frame time", () => {
  it("is the elapsed time in seconds", () => {
    const snapshot = scene().add(primitives.box()).add(effects.motionBlur({ intensity: 1 })).add(effects.antiAlias({ mode: "taa" } as never)).toJSON();
    const canvas = { width: 100, height: 50 } as HTMLCanvasElement;
    const frame = (time: number) => (createProductionRuntimeRendererInput(snapshot, canvas, [], [], time, undefined, new Set(), { color: [0, 0, 0], intensity: 0 }, []) as unknown as
      { source: { postprocess?: { temporal?: { frameTime?: number } } }; postprocess?: { temporal?: { frameTime?: number } } });
    const read = (time: number) => { const input = frame(time); return (input.postprocess ?? input.source.postprocess)?.temporal?.frameTime; };
    read(1000);
    expect(read(1000 + 1000 / 60)).toBeCloseTo(1 / 60, 6);
    expect(read(1000 + 1000 / 60 + 50)).toBeCloseTo(0.05, 6);
    expect(read(1000 + 1000 / 60 + 50)).toBeCloseTo(1 / 60, 6);
  });
});
