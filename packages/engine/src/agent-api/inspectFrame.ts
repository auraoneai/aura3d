import { inspectForwardResources, type Renderer } from "@aura3d/rendering";

export interface FrameInspectionOptions {
  readonly view?: string | number;
  readonly outputs?: readonly "color"[];
}

export async function inspectFrame(
  renderer: Renderer,
  options: FrameInspectionOptions = {},
  frameCapture?: import("./nodes/types.js").AuraRendererDiagnosticReport["frameCapture"]
) {
  const frame = renderer.getFrameInspection();
  const views = frame?.resourceViews;
  const selected = options.view ?? (views?.length === 1 ? views[0]!.view : undefined);
  const view = views?.find(entry => entry.view === selected);
  if (!frame || !view || renderer.isDeviceLost() || view.generation !== (renderer.device.generation ?? 0)) {
    throw new Error("No current inspection for the selected view");
  }
  if (options.outputs?.some(name => name !== "color")) throw new Error("Unsupported inspection output");
  const resources = inspectForwardResources(view);
  const passes = Object.freeze(frame.passes.map(pass => Object.freeze({
    ...pass, reads: Object.freeze([...pass.reads]), writes: Object.freeze([...pass.writes])
  })));
  const color = options.outputs?.includes("color") ? await renderer.copyInspectedOutput(view.view) : undefined;
  return Object.freeze({
    ...(frameCapture ? { frameCapture } : {}),
    frameNumber: frame.frameNumber, complete: frame.complete, submitted: frame.submitted === true,
    view: view.view, width: view.width, height: view.height, resources, framePasses: passes,
    cpuTimeMs: frame.cpuTimeMs, gpuTimeMs: frame.gpuTimeMs, gpuTimeReason: frame.gpuTimeReason,
    outputs: Object.freeze<{ readonly color?: Uint8Array }>(color ? { color } : {})
  });
}
