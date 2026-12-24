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
import { nativeDrawAccess, type NativeTargetSurface } from "./NativeDrawAccess";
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

/** The opaque shadow-map program (`prd02DepthWgsl`): a caster's clip depth, also written to the map's colour attachment. */
export const RIGID_SHADOW_PROGRAM: DirectRigidProgram = {
  label: "rigid-shadow-casters",
  stages: (instances) => ({
    vertex: `/* @aura3d-bindings */
@vertex fn main(@location(0) a_position: vec3<f32>${instances === "none" ? "" : [0, 1, 2, 3].map((i) => `, @location(${4 + i}) a_instanceMatrix${i}: vec4<f32>`).join("")}) -> @builtin(position) vec4<f32> {
  let geometryLocal = aura.u_a3dMotionGeometry * vec4<f32>(a_position, 1.0);
  let placed = ${instances === "none" ? "" : "mat4x4<f32>(a_instanceMatrix0, a_instanceMatrix1, a_instanceMatrix2, a_instanceMatrix3) * "}geometryLocal;
  let clip = aura.u_a3dMotionRaster * placed;
  return vec4<f32>(clip.xy, select((clip.z + clip.w) * 0.5, clip.z, aura.u_a3dMotionExactDepth > 0.5), clip.w);
}`,
    fragment: `@fragment fn main(@builtin(position) position: vec4<f32>) -> @location(0) vec4<f32> {
  return vec4<f32>(position.z, position.z, position.z, 1.0);
}`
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
}
interface Encoder { beginRenderPass(descriptor: object): Pass }
interface State {
  readonly generation: number | undefined;
  readonly layout: object;
  readonly pipelineLayout: object;
  readonly modules: Map<string, { readonly vertex: object; readonly fragment: object }>;
  readonly pipelines: Map<string, object>;
  /** This frame's uniform blocks and instance matrices: lists of one frame follow each other, because they are submitted together. */
  readonly blocks: Stream;
  readonly matrices: Stream;
  group?: object;
  gathered: Float32Array;
}
/** A GPU buffer filled from the start again each frame. One that is outgrown stays alive until the frame's work is submitted. */
interface Stream { buffer?: { destroy(): void }; readonly outgrown: { destroy(): void }[]; floats: number; used: number; epoch: number }
const stream = (): Stream => ({ outgrown: [], floats: 0, used: 0, epoch: -1 });

/** Room for `floats` more floats this frame: where they start. */
function reserve(gpu: Gpu, into: Stream, epoch: number, floats: number, label: string, usage: number): number {
  if (into.epoch !== epoch) {
    for (const buffer of into.outgrown.splice(0)) buffer.destroy();
    into.epoch = epoch;
    into.used = 0;
  }
  if (into.used + floats > into.floats) {
    if (into.buffer) into.outgrown.push(into.buffer);
    into.floats = Math.max(4096, (into.used + floats) * 2);
    into.buffer = gpu.createBuffer({ label, size: into.floats * 4, usage });
  }
  const at = into.used;
  into.used += floats;
  return at;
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
 * Record the list into the active target, in the device's open draw batch (the caller holds a `beginDrawBatch` window). `uniforms` holds `RIGID_DRAW_FLOATS` floats per draw, `state` the render state of
 * every draw, or of each one, in the device's depth convention.
 */
export function encodeRigidDraws(device: RenderDevice, target: RenderTarget, program: DirectRigidProgram, draws: readonly DirectRigidDraw[], uniforms: Float32Array,
  state: RenderCommandState | readonly RenderCommandState[],
  /** The matrices already give zero-to-one clip z. Default: as the device's own draws are treated. */
  zeroToOne?: boolean): void {
  const access = nativeDrawAccess(device)!, gpu = access.device as Gpu;
  // Uploads come first: they may submit the open draw batch.
  const streams = draws.map(({ geometry }) => ({ position: geometry.getAttributeBuffer("position").upload(device), index: geometry.indexBuffer?.upload(device) }));
  let own = states.get(device);
  if (!own || own.generation !== device.generation) {
    const layout = gpu.createBindGroupLayout({ label: "aura3d-rigid-draws", entries: [{ binding: 0, visibility: 3, buffer: { type: "uniform", hasDynamicOffset: true, minBindingSize: BLOCK } }] });
    states.set(device, own = { generation: device.generation, layout, pipelineLayout: gpu.createPipelineLayout({ label: "aura3d-rigid-draws", bindGroupLayouts: [layout] }),
      modules: new Map(), pipelines: new Map(), blocks: stream(), matrices: stream(), gathered: new Float32Array(0) });
  }
  const { blocks, matrices } = own, held = blocks.buffer;
  const block = reserve(gpu, blocks, access.epoch, draws.length * RIGID_DRAW_FLOATS, "aura3d-rigid-draws", 0x48) * 4;
  if (blocks.buffer !== held || !own.group) {
    own.group = gpu.createBindGroup({ label: "aura3d-rigid-draws", layout: own.layout, entries: [{ binding: 0, resource: { buffer: blocks.buffer, offset: 0, size: BLOCK } }] });
  }
  gpu.queue.writeBuffer(blocks.buffer!, block, uniforms, 0, draws.length * RIGID_DRAW_FLOATS);
  let floats = 0;
  for (const { moving } of draws) if (moving) floats += moving[0].length + moving[1].length;
  let offsets: readonly number[] = [];
  if (floats > 0) {
    if (own.gathered.length < floats) own.gathered = new Float32Array(floats * 2);
    const { gathered } = own, first = reserve(gpu, matrices, access.epoch, floats, "aura3d-rigid-draws-instances", 0x28);
    let at = 0;
    offsets = draws.map(({ moving }) => {
      if (!moving) return 0;
      const start = at;
      gathered.set(moving[0], at);
      gathered.set(moving[1], at + moving[0].length);
      at += moving[0].length + moving[1].length;
      return (first + start) * 4;
    });
    gpu.queue.writeBuffer(matrices.buffer!, first * 4, gathered, 0, floats);
  }
  const convention = device.getDepthConvention?.() as DepthConvention | undefined;
  const direct = zeroToOne ?? (convention?.mode === "reversed" && convention.projectionClipRange === "zero-to-one");
  const reads = new Set<object>();
  access.record(target, draws.length, (native, surface) => {
    const encoder = native as Encoder;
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
      const { geometry, range, instances, instanceCount, resting, moving } = draws[i]!, from = streams[i]!, position = positionStream(geometry)!;
      const drawState = Array.isArray(state) ? (state as readonly RenderCommandState[])[i]! : state as RenderCommandState;
      const key = `${program.label}:${instances}:${position.stride}:${position.offset}:${direct}:${drawState.cullMode}:${drawState.depthCompareV2 ?? drawState.depthCompare}:${drawState.polygonOffset?.factor ?? 0}:${drawState.polygonOffset?.units ?? 0}:${surface.colorFormat}:${surface.depthFormat}`;
      const pipeline = own.pipelines.get(key) ?? createPipeline(gpu, own, program, key, instances, position, direct, drawState, surface);
      if (pipeline !== current) pass.setPipeline(current = pipeline);
      pass.setBindGroup(0, own.group!, [block + i * STRIDE]);
      vertices(0, from.position);
      if (moving) {
        pass.setVertexBuffer(1, matrices.buffer!, offsets[i]);
        if (instances === "moving") pass.setVertexBuffer(2, matrices.buffer!, offsets[i]! + moving[0].length * 4);
        bound[1] = bound[2] = undefined;
      } else if (resting) vertices(1, resting);
      if (from.index) {
        const handle = access.handle(from.index);
        pass.setIndexBuffer(handle, geometry.indexBuffer!.type);
        reads.add(handle);
        pass.drawIndexed(range.count, instanceCount, range.start);
      } else pass.draw(range.count, instanceCount, range.start);
    }
    pass.end();
    return reads;
  });
}

function createPipeline(gpu: Gpu, own: State, program: DirectRigidProgram, key: string, instances: RigidMotionInstances, position: { readonly offset: number; readonly stride: number },
  direct: boolean, state: RenderCommandState, surface: NativeTargetSurface): object {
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
