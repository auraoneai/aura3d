import { expect, expectTypeOf, it } from "vitest";
import type {
  ClusteredForwardLightingDiagnostics, createClusteredForwardLighting, createRendererVisualPipelineReport,
  GaussianSplatPreparedFrame, GaussianSplatRenderer, Renderer, RendererAnimationLoop, RendererVisualColorReport
} from "@aura3d/rendering";
import { createShaderFailureStore, getShaderFailures, recordShaderFailure, type ShaderFailureRecord } from "../../../packages/rendering/src/ShaderFailures";

it("accepts previous structural handles and still exposes clock control and picking on new handles", () => {
  const loop: RendererAnimationLoop = { running: false, stop() {} };
  const frame: GaussianSplatPreparedFrame = {
    backend: "webgl2", colorSpace: "srgb_rec709_display", visibleCount: 1, order: new Uint32Array([0]),
    distanceAt: () => 12
  };
  expect(loop.running).toBe(false);
  expect(frame.distanceAt(0)).toBe(12);
  type ActiveLoop = ReturnType<Renderer["startAnimationLoop"]>;
  expectTypeOf<ActiveLoop["step"]>().toBeFunction();
  expectTypeOf<ActiveLoop["setClock"]>().toBeFunction();
  type Projected = ReturnType<GaussianSplatRenderer["prepare"]>;
  expectTypeOf<Projected["hitTest"]>().toBeFunction();
  expectTypeOf<Awaited<ReturnType<GaussianSplatRenderer["prepareAsync"]>>>().toEqualTypeOf<Projected>();
  expectTypeOf<Projected["projectionBackend"]>().toEqualTypeOf<"cpu" | "gpu">();
});

it("keeps existing report shapes assignable and emits complete color and cluster diagnostics", () => {
  type Channels = "workingPrimaries" | "workingTransfer" | "destinationPrimaries" | "destinationTransfer";
  type Bins = "depthSlices" | "dirtyClusters" | "repackedLights" | "droppedPerCluster" |
    "selectedIds" | "binMilliseconds" | "packetMilliseconds" | "computeSubmitMilliseconds";
  expectTypeOf<Omit<RendererVisualColorReport, Channels>>().toMatchTypeOf<RendererVisualColorReport>();
  expectTypeOf<Omit<ClusteredForwardLightingDiagnostics, Bins>>().toMatchTypeOf<ClusteredForwardLightingDiagnostics>();
  type Color = ReturnType<typeof createRendererVisualPipelineReport>["color"];
  type Packet = ReturnType<typeof createClusteredForwardLighting>["diagnostics"];
  expectTypeOf<Pick<Color, Channels>>().toEqualTypeOf<Required<Pick<RendererVisualColorReport, Channels>>>();
  expectTypeOf<Pick<Packet, Bins>>().toEqualTypeOf<Required<Pick<ClusteredForwardLightingDiagnostics, Bins>>>();
});

it("resolves a missing draw identity on legacy records, including records restored directly into the store", () => {
  const legacy: ShaderFailureRecord = {
    shaderKey: "preview", code: "CUSTOM_SHADER_COMPILE_FAILED", material: "linen",
    stage: "vertex", message: "invalid varying", log: "", locations: [], mode: "skip", count: 1
  };
  const store = createShaderFailureStore();
  store.records.set("preview|vertex", legacy);
  const restored = getShaderFailures(store)[0]!;
  expectTypeOf(restored.drawId).toBeString();
  expect(restored.drawId).toBe("linen");
  const repeated = recordShaderFailure(legacy, store);
  expect(repeated.first).toBe(false);
  expect(repeated.record).toMatchObject({ drawId: "linen", count: 2 });
  expect(recordShaderFailure({ ...legacy, shaderKey: "unique", drawId: "chair" }, store).record.drawId).toBe("chair");
});
