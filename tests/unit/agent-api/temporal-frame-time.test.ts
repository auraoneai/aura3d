/**
 * The temporal frame time reaches the post chain in seconds. It was the millisecond delta clamped to 1, so every app's
 * motion blur ran with a sixtieth of its shutter and showed nothing.
 */
import { describe, expect, it } from "vitest";
import { createProductionRuntimeRendererInput } from "../../../packages/engine/src/agent-api/compiler/renderInput";
import { recordAuthoredPostContext, resetAuthoredPostContext } from "../../../packages/engine/src/agent-api/postBridge";
import { createTrustedQrFlags } from "../../../packages/rendering/src/contracts/core";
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

  it("leaves draws free to batch under motion blur alone, and not under TAA", () => {
    const batching = (...nodes: ReturnType<typeof effects.motionBlur>[]): unknown => {
      const canvas = { width: 100, height: 50 } as HTMLCanvasElement;
      recordAuthoredPostContext({ flags: createTrustedQrFlags({ A3D_QR_POST: true }), options: {} }, { canvas } as never);
      try {
        const snapshot = scene().add(primitives.box()).addMany(nodes).toJSON();
        const { source } = createProductionRuntimeRendererInput(snapshot, canvas, [], [], 1000, undefined, new Set(), { color: [0, 0, 0], intensity: 0 }, []);
        expect(Boolean((source.postprocess as { temporal?: unknown } | undefined)?.temporal)).toBe(nodes.length > 0);
        return source.staticBatching;
      } finally { resetAuthoredPostContext(); }
    };
    const taa = effects.antiAlias({ mode: "taa" } as never) as never;
    expect([batching(), batching(effects.motionBlur({ intensity: 1 })), batching(taa), batching(effects.motionBlur({ intensity: 1 }), taa)]).toEqual([true, true, false, false]);
  });
});
