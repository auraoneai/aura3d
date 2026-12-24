/**
 * Direct WebGPU encoder for the rigid draws of the object-motion pass. They all share one program and one state, so the
 * whole list goes into a single render pass with one uniform upload; the general draw path resolves, validates and binds
 * each draw anew, which made drawing the moving objects again the main cost of motion blur.
 */
import type { DepthConvention } from "../DepthConvention";
import type { Geometry } from "../Geometry";
import type { RenderBuffer, RenderCommandState, RenderDevice, RenderTarget } from "../RenderDevice";
import type { RigidMotionInstances } from "../renderer/ObjectMotionPass";
import { nativeDrawAccess } from "./NativeDrawAccess";
import { resolveNativeRenderState, type NativeVertexBufferLayout } from "./NativeRenderState";
import { objectMotionRigidStages } from "./ObjectMotion";
import { timedPass } from "./PassTimestamps";
import { ZERO_TO_ONE_PROJECTION_OVERRIDE } from "./ProjectionClip";
import type { WebGPUNativeDeferredSurface } from "../WebGPUDevice";

/** Floats of one draw's uniform block, at the largest dynamic-offset alignment WebGPU allows an adapter to ask for. */
export const RIGID_MOTION_FLOATS = 64;
const STRIDE = RIGID_MOTION_FLOATS * 4, BLOCK = 240;
/** Field offsets (in floats) of `struct RigidMotion`. */
export const RIGID_MOTION_LAYOUT = { raster: 0, previous: 16, depthRow: 32, wRow: 36, geometry: 40, jitter: 56, exactDepth: 58 } as const;
const BINDINGS = `struct RigidMotion {
  u_a3dMotionRaster: mat4x4<f32>, u_a3dMotionPrevious: mat4x4<f32>, u_a3dMotionPreviousDepthRow: vec4<f32>, u_a3dMotionPreviousWRow: vec4<f32>,
  u_a3dMotionGeometry: mat4x4<f32>, u_a3dMotionJitter: vec2<f32>, u_a3dMotionExactDepth: f32, padding: f32
};
@group(0) @binding(0) var<uniform> aura: RigidMotion;`;

/** One rigid draw: its place in the uniform data is its place in the list. */
export interface DirectMotionDraw {
  readonly geometry: Geometry;
  readonly range: { readonly start: number; readonly count: number };
  readonly instances: RigidMotionInstances;
  readonly instanceCount: number;
  /** Current and previous instance matrices. */
  readonly buffers?: readonly [RenderBuffer, RenderBuffer];
}

interface Pass {
  setPipeline(pipeline: object): void;
  setBindGroup(index: number, group: object, offsets: readonly number[]): void;
  setVertexBuffer(slot: number, buffer: object): void;
  setIndexBuffer(buffer: object, format: string): void;
  draw(count: number, instances: number, first: number): void;
  drawIndexed(count: number, instances: number, first: number): void;
  end(): void;
}
interface Gpu {
  readonly queue: { writeBuffer(buffer: object, offset: number, data: Float32Array, start: number, length: number): void };
  readonly limits?: Record<string, number>;
  readonly features?: { has(name: string): boolean };
  createShaderModule(descriptor: object): object;
  createBindGroupLayout(descriptor: object): object;
  createPipelineLayout(descriptor: object): object;
  createRenderPipeline(descriptor: object): object;
  createBindGroup(descriptor: object): object;
  createBuffer(descriptor: object): { destroy(): void };
  createCommandEncoder(descriptor: object): { beginRenderPass(descriptor: object): Pass; finish(): object };
}
interface State {
  readonly generation: number | undefined;
  readonly layout: object;
  readonly pipelineLayout: object;
  readonly modules: Map<RigidMotionInstances, { readonly vertex: object; readonly fragment: object }>;
  readonly pipelines: Map<string, object>;
  buffer?: { destroy(): void };
  group?: object;
  capacity: number;
}
const states = new WeakMap<RenderDevice, State>();

/** Where a geometry's positions are, or undefined when only the general path can feed them (packed or converted streams). */
function positionStream(geometry: Geometry): { readonly slot: number; readonly offset: number; readonly stride: number } | undefined {
  const { format } = geometry.vertexBuffer;
  const attribute = format.attributes.find((candidate) => candidate.semantic === "position");
  const stream = attribute && format.streams.find((candidate) => candidate.slot === attribute.bufferSlot);
  return attribute && stream && attribute.type === "float32" && attribute.components === 3 && stream.stepMode === "vertex"
    && stream.stride % 4 === 0 && attribute.offset % 4 === 0 ? { slot: stream.slot, offset: attribute.offset, stride: stream.stride } : undefined;
}

/** True when `encodeRigidMotion` can draw into this target on this device. */
export function directMotionAvailable(device: RenderDevice, target: RenderTarget): boolean {
  const host = device as RenderDevice & { hasNativeSurfaceViewOverride?(target: RenderTarget): boolean; getNativeDeferredSurface?: unknown };
  return nativeDrawAccess(device) !== undefined && typeof host.getNativeDeferredSurface === "function" && host.hasNativeSurfaceViewOverride?.(target) === false;
}
export function directMotionGeometry(geometry: Geometry): boolean { return positionStream(geometry) !== undefined; }

/** Draw the list into the active velocity target. `uniforms` holds `RIGID_MOTION_FLOATS` floats per draw. */
export function encodeRigidMotion(device: RenderDevice, target: RenderTarget, draws: readonly DirectMotionDraw[], uniforms: Float32Array, state: RenderCommandState): void {
  const access = nativeDrawAccess(device)!, gpu = access.device as Gpu;
  // Uploads come first: they may submit the open draw batch, and the target's lease below allows no submission but ours.
  const streams = draws.map(({ geometry, buffers }) => ({
    position: geometry.getAttributeBuffer("position").upload(device), index: geometry.indexBuffer?.upload(device),
    current: buffers?.[0], previous: buffers?.[1]
  }));
  (device as RenderDevice & { flushDrawBatch?(): void }).flushDrawBatch?.();
  const surface = (device as unknown as { getNativeDeferredSurface(target: RenderTarget): WebGPUNativeDeferredSurface }).getNativeDeferredSurface(target);
  let own = states.get(device);
  if (!own || own.generation !== device.generation) {
    const layout = gpu.createBindGroupLayout({ label: "aura3d-rigid-motion", entries: [{ binding: 0, visibility: 3, buffer: { type: "uniform", hasDynamicOffset: true, minBindingSize: BLOCK } }] });
    states.set(device, own = { generation: device.generation, layout, pipelineLayout: gpu.createPipelineLayout({ label: "aura3d-rigid-motion", bindGroupLayouts: [layout] }),
      modules: new Map(), pipelines: new Map(), capacity: 0 });
  }
  if (own.capacity < draws.length) {
    own.buffer?.destroy();
    own.capacity = Math.max(64, draws.length * 2);
    own.buffer = gpu.createBuffer({ label: "aura3d-rigid-motion", size: own.capacity * STRIDE, usage: 0x48 });
    own.group = gpu.createBindGroup({ label: "aura3d-rigid-motion", layout: own.layout, entries: [{ binding: 0, resource: { buffer: own.buffer, offset: 0, size: BLOCK } }] });
  }
  gpu.queue.writeBuffer(own.buffer!, 0, uniforms, 0, draws.length * RIGID_MOTION_FLOATS);
  const convention = device.getDepthConvention?.() as DepthConvention | undefined;
  const direct = convention?.mode === "reversed" && convention.projectionClipRange === "zero-to-one";
  const reads = new Set<object>();
  const encoder = gpu.createCommandEncoder({ label: "aura3d-rigid-motion" });
  const clear = surface.loadOp === "clear", [r, g, b, a] = surface.clearColor;
  const pass = encoder.beginRenderPass(timedPass(gpu, "render", {
    label: "object-motion-velocity",
    colorAttachments: [{ view: surface.colorView, loadOp: surface.loadOp, storeOp: "store", ...(clear ? { clearValue: { r, g, b, a } } : {}) }],
    depthStencilAttachment: { view: surface.depthAttachmentView, depthLoadOp: surface.loadOp, depthStoreOp: "store", ...(clear ? { depthClearValue: surface.depthClearValue } : {}),
      ...(surface.depthFormat.includes("stencil") ? { stencilLoadOp: surface.loadOp, stencilStoreOp: "store", ...(clear ? { stencilClearValue: surface.stencilClearValue } : {}) } : {}) }
  }, "object-motion-velocity"));
  const bound: (object | undefined)[] = [];
  const vertices = (slot: number, buffer: RenderBuffer): void => {
    const handle = access.handle(buffer);
    if (bound[slot] === handle) return;
    pass.setVertexBuffer(slot, handle);
    bound[slot] = handle;
    reads.add(handle);
  };
  let current: object | undefined;
  for (let i = 0; i < draws.length; i += 1) {
    const { geometry, range, instances, instanceCount } = draws[i]!, stream = streams[i]!, position = positionStream(geometry)!;
    const key = `${instances}:${position.stride}:${position.offset}:${direct}:${state.depthCompareV2 ?? state.depthCompare}:${state.polygonOffset?.factor ?? 0}:${state.polygonOffset?.units ?? 0}:${surface.depthFormat}`;
    const pipeline = own.pipelines.get(key) ?? createPipeline(gpu, own, key, instances, position, direct, state, surface);
    if (pipeline !== current) pass.setPipeline(current = pipeline);
    pass.setBindGroup(0, own.group!, [i * STRIDE]);
    vertices(0, stream.position);
    if (instances !== "none") vertices(1, stream.current!);
    if (instances === "moving") vertices(2, stream.previous!);
    if (stream.index) {
      const handle = access.handle(stream.index);
      pass.setIndexBuffer(handle, geometry.indexBuffer!.type);
      reads.add(handle);
      pass.drawIndexed(range.count, instanceCount, range.start);
    } else pass.draw(range.count, instanceCount, range.start);
  }
  pass.end();
  surface.submit([encoder.finish()], [...reads]);
  access.counted(draws.length - 1);
}

function createPipeline(gpu: Gpu, own: State, key: string, instances: RigidMotionInstances, position: { readonly offset: number; readonly stride: number },
  direct: boolean, state: RenderCommandState, surface: WebGPUNativeDeferredSurface): object {
  let modules = own.modules.get(instances);
  if (!modules) {
    const stages = objectMotionRigidStages(instances), module = (stage: "vertex" | "fragment"): object =>
      gpu.createShaderModule({ label: `aura3d-rigid-motion-${stage}`, code: stages[stage]!.replace("/* @aura3d-bindings */", BINDINGS) });
    own.modules.set(instances, modules = { vertex: module("vertex"), fragment: module("fragment") });
  }
  const matrix = (first: number): NativeVertexBufferLayout => ({ arrayStride: 64, stepMode: "instance",
    attributes: [0, 1, 2, 3].map((column) => ({ shaderLocation: first + column, offset: column * 16, format: "float32x4" })) });
  const vertexLayouts: NativeVertexBufferLayout[] = [{ arrayStride: position.stride, stepMode: "vertex", attributes: [{ shaderLocation: 0, offset: position.offset, format: "float32x3" }] }];
  if (instances !== "none") vertexLayouts.push(matrix(4));
  if (instances === "moving") vertexLayouts.push(matrix(8));
  const resolved = resolveNativeRenderState({ state, topology: "triangles", colorFormats: [surface.colorFormat], depthStencilFormat: surface.depthFormat, sampleCount: 1,
    targetWidth: surface.width, targetHeight: surface.height, deviceGeneration: surface.generation, targetKey: "target", targetGeneration: 0,
    shaderKey: key, layoutKey: "rigid-motion", vertexLayouts, vertexLimits: gpu.limits, colorLimits: gpu.limits, features: gpu.features });
  const pipeline = gpu.createRenderPipeline({
    label: "aura3d-rigid-motion", layout: own.pipelineLayout,
    vertex: { module: modules.vertex, entryPoint: "main", buffers: resolved.vertexLayouts, ...(direct ? { constants: { [ZERO_TO_ONE_PROJECTION_OVERRIDE]: 1 } } : {}) },
    fragment: { module: modules.fragment, entryPoint: "main", targets: resolved.colorTargets },
    primitive: resolved.primitive, multisample: resolved.multisample, ...(resolved.depthStencil ? { depthStencil: resolved.depthStencil } : {})
  });
  own.pipelines.set(key, pipeline);
  return pipeline;
}
