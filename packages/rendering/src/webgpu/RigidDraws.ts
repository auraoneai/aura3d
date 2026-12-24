/**
 * Direct WebGPU encoder for the engine's own position-only passes: the rigid draws of object motion and of the contact
 * shadow camera depth. All draws of a list share one program, so the list goes into a single render pass with one
 * uniform upload. The general draw path resolves, validates and binds each draw anew, which was most of what drawing the
 * moving objects a second time cost.
 */
import type { DepthConvention } from "../DepthConvention";
import type { Geometry } from "../Geometry";
import type { NativeShaderStages } from "../RenderDevice";
import type { RenderBuffer, RenderCommandState, RenderDevice, RenderTarget } from "../RenderDevice";
import type { RigidMotionInstances } from "../renderer/ObjectMotionPass";
import { nativeDrawAccess, type NativeTargetLease } from "./NativeDrawAccess";
import { resolveNativeRenderState, type NativeVertexBufferLayout } from "./NativeRenderState";
import { timedPass } from "./PassTimestamps";
import { ZERO_TO_ONE_PROJECTION_OVERRIDE, ZERO_TO_ONE_PROJECTION_WGSL } from "./ProjectionClip";

/** Floats of one draw's uniform block, at the largest dynamic-offset alignment WebGPU allows an adapter to ask for. */
export const RIGID_DRAW_FLOATS = 64;
const STRIDE = RIGID_DRAW_FLOATS * 4, BLOCK = 240;
/** Field offsets (in floats) of `struct RigidDraw`. */
export const RIGID_DRAW_LAYOUT = { raster: 0, previous: 16, depthRow: 32, wRow: 36, geometry: 40, jitter: 56, exactDepth: 58 } as const;
const BINDINGS = `struct RigidDraw {
  u_a3dMotionRaster: mat4x4<f32>, u_a3dMotionPrevious: mat4x4<f32>, u_a3dMotionPreviousDepthRow: vec4<f32>, u_a3dMotionPreviousWRow: vec4<f32>,
  u_a3dMotionGeometry: mat4x4<f32>, u_a3dMotionJitter: vec2<f32>, u_a3dMotionExactDepth: f32, padding: f32
};
@group(0) @binding(0) var<uniform> aura: RigidDraw;`;

/** One rigid draw: its place in the uniform data is its place in the list. */
export interface DirectRigidDraw {
  readonly geometry: Geometry;
  readonly range: { readonly start: number; readonly count: number };
  readonly instances: RigidMotionInstances;
  readonly instanceCount: number;
  /** Resting instances: the buffer their matrices already are in. */
  readonly resting?: RenderBuffer;
  /** Moving instances: this frame's and the previous frame's matrices, uploaded together with those of the other draws. */
  readonly moving?: readonly [now: ArrayLike<number>, before: ArrayLike<number>];
}

/** One position-only program: its label (also the render pass's) and its WGSL for each kind of instancing. */
export interface DirectRigidProgram {
  readonly label: string;
  readonly stages: (instances: RigidMotionInstances) => NativeShaderStages;
}

/** Depth alone, from the raster matrix of `RIGID_DRAW_LAYOUT`. Colour attachments keep their clear value. */
export const RIGID_DEPTH_PROGRAM: DirectRigidProgram = {
  label: "rigid-camera-depth",
  stages: (instances) => ({
    vertex: `/* @aura3d-bindings */
${ZERO_TO_ONE_PROJECTION_WGSL}
@vertex fn main(@location(0) a_position: vec3<f32>${instances === "none" ? "" : [0, 1, 2, 3].map((i) => `, @location(${4 + i}) a_instanceMatrix${i}: vec4<f32>`).join("")}) -> @builtin(position) vec4<f32> {
  let local = ${instances === "none" ? "" : "mat4x4<f32>(a_instanceMatrix0, a_instanceMatrix1, a_instanceMatrix2, a_instanceMatrix3) * aura.u_a3dMotionGeometry * "}vec4<f32>(a_position, 1.0);
  let clip = aura.u_a3dMotionRaster * local;
  return vec4<f32>(clip.xy, select((clip.z + clip.w) * 0.5, clip.z, ${ZERO_TO_ONE_PROJECTION_OVERRIDE}), clip.w);
}`,
    fragment: "@fragment fn main() -> @location(0) vec4<f32> { return vec4<f32>(0.0); }"
  })
};

interface Pass {
  setPipeline(pipeline: object): void;
  setBindGroup(index: number, group: object, offsets: readonly number[]): void;
  setVertexBuffer(slot: number, buffer: object, offset?: number): void;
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
  readonly modules: Map<string, { readonly vertex: object; readonly fragment: object }>;
  readonly pipelines: Map<string, object>;
  buffer?: { destroy(): void };
  group?: object;
  capacity: number;
  /** Matrices of the moving instances, and the array they are gathered in. */
  matrices?: { destroy(): void };
  gathered: Float32Array;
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

/** True when `encodeRigidDraws` can draw into this target on this device. */
export function directRigidDrawsAvailable(device: RenderDevice, target: RenderTarget): boolean {
  return nativeDrawAccess(device)?.drawable(target) === true;
}
export function directRigidGeometry(geometry: Geometry): boolean { return positionStream(geometry) !== undefined; }

/**
 * Draw the list into the active target. `uniforms` holds `RIGID_DRAW_FLOATS` floats per draw, `state` the render state of
 * every draw, or of each one, in the device's depth convention.
 */
export function encodeRigidDraws(device: RenderDevice, target: RenderTarget, program: DirectRigidProgram, draws: readonly DirectRigidDraw[], uniforms: Float32Array,
  state: RenderCommandState | readonly RenderCommandState[],
  /** The matrices already give zero-to-one clip z. Default: as the device's own draws are treated. */
  zeroToOne?: boolean): void {
  const access = nativeDrawAccess(device)!, gpu = access.device as Gpu;
  // Uploads come first: they may submit the open draw batch, and the target's lease below allows no submission but ours.
  const streams = draws.map(({ geometry }) => ({ position: geometry.getAttributeBuffer("position").upload(device), index: geometry.indexBuffer?.upload(device) }));
  (device as RenderDevice & { flushDrawBatch?(): void }).flushDrawBatch?.();
  const surface = access.lease(target);
  let own = states.get(device);
  if (!own || own.generation !== device.generation) {
    const layout = gpu.createBindGroupLayout({ label: "aura3d-rigid-draws", entries: [{ binding: 0, visibility: 3, buffer: { type: "uniform", hasDynamicOffset: true, minBindingSize: BLOCK } }] });
    states.set(device, own = { generation: device.generation, layout, pipelineLayout: gpu.createPipelineLayout({ label: "aura3d-rigid-draws", bindGroupLayouts: [layout] }),
      modules: new Map(), pipelines: new Map(), capacity: 0, gathered: new Float32Array(0) });
  }
  if (own.capacity < draws.length) {
    own.buffer?.destroy();
    own.capacity = Math.max(64, draws.length * 2);
    own.buffer = gpu.createBuffer({ label: "aura3d-rigid-draws", size: own.capacity * STRIDE, usage: 0x48 });
    own.group = gpu.createBindGroup({ label: "aura3d-rigid-draws", layout: own.layout, entries: [{ binding: 0, resource: { buffer: own.buffer, offset: 0, size: BLOCK } }] });
  }
  gpu.queue.writeBuffer(own.buffer!, 0, uniforms, 0, draws.length * RIGID_DRAW_FLOATS);
  let floats = 0;
  for (const { moving } of draws) if (moving) floats += moving[0].length + moving[1].length;
  if (own.gathered.length < floats) {
    own.matrices?.destroy();
    own.gathered = new Float32Array(Math.max(1024, floats * 2));
    own.matrices = gpu.createBuffer({ label: "aura3d-rigid-draws-instances", size: own.gathered.byteLength, usage: 0x28 });
  }
  floats = 0;
  const offsets = draws.map(({ moving }) => {
    if (!moving) return 0;
    const at = floats;
    own.gathered.set(moving[0], at);
    own.gathered.set(moving[1], at + moving[0].length);
    floats += moving[0].length + moving[1].length;
    return at * 4;
  });
  if (floats > 0) gpu.queue.writeBuffer(own.matrices!, 0, own.gathered, 0, floats);
  const convention = device.getDepthConvention?.() as DepthConvention | undefined;
  const direct = zeroToOne ?? (convention?.mode === "reversed" && convention.projectionClipRange === "zero-to-one");
  const reads = new Set<object>();
  const encoder = gpu.createCommandEncoder({ label: "aura3d-rigid-draws" });
  const clear = surface.loadOp === "clear", [r, g, b, a] = surface.clearColor;
  const pass = encoder.beginRenderPass(timedPass(gpu, "render", {
    label: program.label,
    colorAttachments: [{ view: surface.colorView, loadOp: surface.loadOp, storeOp: "store", ...(clear ? { clearValue: { r, g, b, a } } : {}) }],
    depthStencilAttachment: { view: surface.depthAttachmentView, depthLoadOp: surface.loadOp, depthStoreOp: "store", ...(clear ? { depthClearValue: surface.depthClearValue } : {}),
      ...(surface.depthFormat.includes("stencil") ? { stencilLoadOp: surface.loadOp, stencilStoreOp: "store", ...(clear ? { stencilClearValue: surface.stencilClearValue } : {}) } : {}) }
  }, program.label));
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
    const { geometry, range, instances, instanceCount, resting, moving } = draws[i]!, stream = streams[i]!, position = positionStream(geometry)!;
    const drawState = Array.isArray(state) ? (state as readonly RenderCommandState[])[i]! : state as RenderCommandState;
    const key = `${program.label}:${instances}:${position.stride}:${position.offset}:${direct}:${drawState.cullMode}:${drawState.depthCompareV2 ?? drawState.depthCompare}:${drawState.polygonOffset?.factor ?? 0}:${drawState.polygonOffset?.units ?? 0}:${surface.colorFormat}:${surface.depthFormat}`;
    const pipeline = own.pipelines.get(key) ?? createPipeline(gpu, own, program, key, instances, position, direct, drawState, surface);
    if (pipeline !== current) pass.setPipeline(current = pipeline);
    pass.setBindGroup(0, own.group!, [i * STRIDE]);
    vertices(0, stream.position);
    if (moving) {
      pass.setVertexBuffer(1, own.matrices!, offsets[i]);
      if (instances === "moving") pass.setVertexBuffer(2, own.matrices!, offsets[i]! + moving[0].length * 4);
      bound[1] = bound[2] = undefined;
    } else if (resting) vertices(1, resting);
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

function createPipeline(gpu: Gpu, own: State, program: DirectRigidProgram, key: string, instances: RigidMotionInstances, position: { readonly offset: number; readonly stride: number },
  direct: boolean, state: RenderCommandState, surface: NativeTargetLease): object {
  const moduleKey = `${program.label}:${instances}`;
  let modules = own.modules.get(moduleKey);
  if (!modules) {
    const stages = program.stages(instances), module = (stage: "vertex" | "fragment"): object =>
      gpu.createShaderModule({ label: `aura3d-rigid-draws-${stage}`, code: stages[stage]!.replace("/* @aura3d-bindings */", BINDINGS) });
    own.modules.set(moduleKey, modules = { vertex: module("vertex"), fragment: module("fragment") });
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
    label: "aura3d-rigid-draws", layout: own.pipelineLayout,
    vertex: { module: modules.vertex, entryPoint: "main", buffers: resolved.vertexLayouts, ...(direct ? { constants: { [ZERO_TO_ONE_PROJECTION_OVERRIDE]: 1 } } : {}) },
    fragment: { module: modules.fragment, entryPoint: "main", targets: resolved.colorTargets },
    primitive: resolved.primitive, multisample: resolved.multisample, ...(resolved.depthStencil ? { depthStencil: resolved.depthStencil } : {})
  });
  own.pipelines.set(key, pipeline);
  return pipeline;
}
