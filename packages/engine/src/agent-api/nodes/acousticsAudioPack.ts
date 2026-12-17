/**
 * Aura3D 6.4.1 — UE5 Pillar 7 Public Pure Builders (`audio.*` pack):
 *  - `audioAcoustics` (`audio.acoustics`): hybrid WebGPU/CPU raytraced spatial acoustics,
 *    Kurze–Anderson diffraction, retarded-time Doppler, 4th-order Butterworth occlusion,
 *    Eyring RT60, 0 KB native HRTF probe & FOA ambisonics rotation.
 *  - `audioReverbZones` (`audio.reverbZones`): volumetric box/convex reverb zones with
 *    shoebox early reflections, Jot 8-line FDN / Dattorro plate params, crossfade & portals.
 *  - `audioGraph` (`audio.graph`): single-worklet cycle-safe MetaSounds DSP graph with
 *    128-sample acyclic / 16-sample rail-clamped cyclic execution & state-preserving hotSwap.
 *
 * Pure, zero top-level side effects, zero Three.js.
 */

import {
  ACOUSTICS_AIR_ABSORPTION_PER_M,
  ACOUSTICS_BAND_FREQUENCIES_HZ,
  ACOUSTICS_MAX_VELOCITY_MPS,
  ACOUSTICS_MIN_DISTANCE_M,
  ACOUSTICS_RAY_WALK_WGSL,
  ACOUSTICS_SPEED_OF_SOUND_MPS,
  ACOUSTICS_WGSL_WORKGROUP_SIZE,
  ACOUSTIC_MATERIAL_PRESETS,
  BUTTERWORTH_4TH_ORDER_Q,
  METASOUNDS_ACYCLIC_BLOCK_SIZE,
  METASOUNDS_CYCLE_SUBBLOCK_SIZE,
  METASOUNDS_DEFAULT_SAMPLE_RATE,
  METASOUNDS_RAIL_LIMIT,
  METASOUNDS_SUPPORTED_NODE_TYPES,
  METASOUNDS_WORKLET_PROCESSOR_NAME,
  METASOUNDS_WORKLET_PROCESSOR_SOURCE,
  MetaSoundsAudioGraph,
  RaytracedAcousticsEngine,
  ReverbZoneManager,
  buildFoaRotationMatrix,
  buildNativeHrtfProbeConfig,
  compileMetaSoundGraph,
  computeButterworthOcclusionCoeffs,
  computeEyringRt60,
  computeOcclusionCutoffHz,
  diffAudioGraph,
  evaluateButterworthMagnitudeResponse,
  evaluateKnifeEdgeDiffraction,
  evaluateRetardedTimeDoppler,
  evaluateThreeBandDiffraction,
  renderAudioGraphBlock,
  resolveAcousticMaterial,
  rotateFoaAmbisonics,
  type AcousticBandTriplet,
  type AcousticDiffractionEdge,
  type AcousticEarlyReflection,
  type AcousticImpulseResponseResult,
  type AcousticMaterial,
  type AcousticMaterialPresetName,
  type AcousticPlane,
  type AcousticPortalSpec,
  type AcousticRayHit,
  type AcousticSceneGeometry,
  type AcousticTriangle,
  type AcousticVec3,
  type AcousticsWebGpuDispatchDescriptor,
  type ButterworthBiquadStage,
  type ButterworthOcclusionCascade,
  type CompiledMetaSoundEdge,
  type CompiledMetaSoundGraph,
  type DattorroPlateParams,
  type DirectPathAcousticsResult,
  type EyringRt60Input,
  type EyringRt60Result,
  type EyringSurfaceSpec,
  type FoaAmbisonicSample,
  type JotFdn8Params,
  type KnifeEdgeDiffractionInput,
  type KnifeEdgeDiffractionResult,
  type MetaSoundEdgeSpec,
  type MetaSoundGraphDiff,
  type MetaSoundGraphPatch,
  type MetaSoundHotSwapOptions,
  type MetaSoundHotSwapResult,
  type MetaSoundInputPort,
  type MetaSoundNodeSpec,
  type MetaSoundNodeStateSnapshot,
  type MetaSoundNodeType,
  type MetaSoundNodeUpdateDiff,
  type MetaSoundParamValue,
  type MetaSoundWorkletDescriptor,
  type NativeHrtfProbeConfig,
  type NativeHrtfProbeDirection,
  type NativeHrtfProbeOptions,
  type RaytracedAcousticsConfig,
  type RetardedTimeDopplerInput,
  type RetardedTimeDopplerResult,
  type ReverbTopology,
  type ReverbZoneEvaluation,
  type ReverbZoneShape,
  type ReverbZoneSpec,
  type ShoeboxEarlyReflectionTap
} from "@aura3d/rendering";

export {
  ACOUSTICS_AIR_ABSORPTION_PER_M,
  ACOUSTICS_BAND_FREQUENCIES_HZ,
  ACOUSTICS_MAX_VELOCITY_MPS,
  ACOUSTICS_MIN_DISTANCE_M,
  ACOUSTICS_RAY_WALK_WGSL,
  ACOUSTICS_SPEED_OF_SOUND_MPS,
  ACOUSTICS_WGSL_WORKGROUP_SIZE,
  ACOUSTIC_MATERIAL_PRESETS,
  BUTTERWORTH_4TH_ORDER_Q,
  METASOUNDS_ACYCLIC_BLOCK_SIZE,
  METASOUNDS_CYCLE_SUBBLOCK_SIZE,
  METASOUNDS_DEFAULT_SAMPLE_RATE,
  METASOUNDS_RAIL_LIMIT,
  METASOUNDS_SUPPORTED_NODE_TYPES,
  METASOUNDS_WORKLET_PROCESSOR_NAME,
  METASOUNDS_WORKLET_PROCESSOR_SOURCE,
  MetaSoundsAudioGraph,
  RaytracedAcousticsEngine,
  ReverbZoneManager,
  buildFoaRotationMatrix,
  buildNativeHrtfProbeConfig,
  compileMetaSoundGraph,
  computeButterworthOcclusionCoeffs,
  computeEyringRt60,
  computeOcclusionCutoffHz,
  diffAudioGraph,
  evaluateButterworthMagnitudeResponse,
  evaluateKnifeEdgeDiffraction,
  evaluateRetardedTimeDoppler,
  evaluateThreeBandDiffraction,
  renderAudioGraphBlock,
  resolveAcousticMaterial,
  rotateFoaAmbisonics
};

export type {
  AcousticBandTriplet,
  AcousticDiffractionEdge,
  AcousticEarlyReflection,
  AcousticImpulseResponseResult,
  AcousticMaterial,
  AcousticMaterialPresetName,
  AcousticPlane,
  AcousticPortalSpec,
  AcousticRayHit,
  AcousticSceneGeometry,
  AcousticTriangle,
  AcousticVec3,
  AcousticsWebGpuDispatchDescriptor,
  ButterworthBiquadStage,
  ButterworthOcclusionCascade,
  CompiledMetaSoundEdge,
  CompiledMetaSoundGraph,
  DattorroPlateParams,
  DirectPathAcousticsResult,
  EyringRt60Input,
  EyringRt60Result,
  EyringSurfaceSpec,
  FoaAmbisonicSample,
  JotFdn8Params,
  KnifeEdgeDiffractionInput,
  KnifeEdgeDiffractionResult,
  MetaSoundEdgeSpec,
  MetaSoundGraphDiff,
  MetaSoundGraphPatch,
  MetaSoundHotSwapOptions,
  MetaSoundHotSwapResult,
  MetaSoundInputPort,
  MetaSoundNodeSpec,
  MetaSoundNodeStateSnapshot,
  MetaSoundNodeType,
  MetaSoundNodeUpdateDiff,
  MetaSoundParamValue,
  MetaSoundWorkletDescriptor,
  NativeHrtfProbeConfig,
  NativeHrtfProbeDirection,
  NativeHrtfProbeOptions,
  RaytracedAcousticsConfig,
  RetardedTimeDopplerInput,
  RetardedTimeDopplerResult,
  ReverbTopology,
  ReverbZoneEvaluation,
  ReverbZoneShape,
  ReverbZoneSpec,
  ShoeboxEarlyReflectionTap
};

/* ========================================================================= */
/* 1. audioAcoustics (`audio.acoustics`)                                     */
/* ========================================================================= */

export interface AcousticWallPanelSpec {
  readonly id?: string;
  readonly center: AcousticVec3;
  readonly normal: AcousticVec3;
  readonly widthMeters: number;
  readonly heightMeters: number;
  readonly material?: AcousticMaterialPresetName | AcousticMaterial;
}

export interface AudioAcousticsBuilderOptions extends RaytracedAcousticsConfig {
  readonly geometry?: AcousticSceneGeometry;
  readonly walls?: readonly AcousticWallPanelSpec[];
  readonly hrtf?: NativeHrtfProbeOptions;
}

export interface AuraAudioAcousticsSpec {
  readonly kind: "aura-audio-acoustics";
  readonly engine: RaytracedAcousticsEngine;
  readonly hrtfProbeConfig: NativeHrtfProbeConfig;
  readonly wgslComputeShader: string;
  readonly backend: "auto" | "webgpu" | "cpu";
  traceDirectPath(source: AcousticVec3, listener: AcousticVec3): DirectPathAcousticsResult;
  traceImpulseResponse(
    source: AcousticVec3,
    listener: AcousticVec3,
    options?: { readonly rayCount?: number; readonly maxBounces?: number; readonly seed?: number }
  ): AcousticImpulseResponseResult;
  createWebGpuDispatch(
    source: AcousticVec3,
    listener: AcousticVec3
  ): AcousticsWebGpuDispatchDescriptor;
  evaluateDoppler(input: RetardedTimeDopplerInput): RetardedTimeDopplerResult;
  evaluateDiffraction(input: KnifeEdgeDiffractionInput): KnifeEdgeDiffractionResult;
  computeEyringRt60(input: EyringRt60Input): EyringRt60Result;
  rotateAmbisonics(
    foa: FoaAmbisonicSample,
    yawRad: number,
    pitchRad?: number,
    rollRad?: number
  ): FoaAmbisonicSample;
  toSceneDescriptor(): Readonly<{
    kind: "aura-audio-acoustics";
    backend: "auto" | "webgpu" | "cpu";
    rayCount: number;
    maxBounces: number;
    sampleRate: number;
    geometryCounts: { readonly triangles: number; readonly planes: number; readonly diffractionEdges: number };
    hrtfProbeCount: number;
    hrtfBundledAssetBytes: 0;
  }>;
}

/** Tessellates architectural wall panels into acoustic triangles + boundary diffraction edges. */
export function buildAcousticWallGeometry(
  walls: readonly AcousticWallPanelSpec[]
): AcousticSceneGeometry {
  const triangles: AcousticTriangle[] = [];
  const diffractionEdges: AcousticDiffractionEdge[] = [];

  for (let i = 0; i < walls.length; i++) {
    const w = walls[i]!;
    if (!(w.widthMeters > 0) || !Number.isFinite(w.widthMeters)) {
      throw new RangeError(`walls[${i}].widthMeters must be > 0.`);
    }
    if (!(w.heightMeters > 0) || !Number.isFinite(w.heightMeters)) {
      throw new RangeError(`walls[${i}].heightMeters must be > 0.`);
    }
    const nLen = Math.hypot(w.normal[0], w.normal[1], w.normal[2]);
    if (nLen <= 1e-8) throw new RangeError(`walls[${i}].normal must be non-zero.`);
    const nx = w.normal[0] / nLen;
    const ny = w.normal[1] / nLen;
    const nz = w.normal[2] / nLen;
    const upX = Math.abs(ny) > 0.9 ? 1 : 0;
    const upY = Math.abs(ny) > 0.9 ? 0 : 1;
    const upZ = 0;
    // right = normalize(cross(up, normal))
    let rx = upY * nz - upZ * ny;
    let ry = upZ * nx - upX * nz;
    let rz = upX * ny - upY * nx;
    const rLen = Math.hypot(rx, ry, rz) || 1;
    rx /= rLen;
    ry /= rLen;
    rz /= rLen;
    // localUp = cross(normal, right)
    const ux = ny * rz - nz * ry;
    const uy = nz * rx - nx * rz;
    const uz = nx * ry - ny * rx;

    const hw = w.widthMeters * 0.5;
    const hh = w.heightMeters * 0.5;
    const corner = (sx: number, sy: number): AcousticVec3 => [
      w.center[0] + rx * hw * sx + ux * hh * sy,
      w.center[1] + ry * hw * sx + uy * hh * sy,
      w.center[2] + rz * hw * sx + uz * hh * sy
    ];
    const c00 = corner(-1, -1);
    const c10 = corner(1, -1);
    const c11 = corner(1, 1);
    const c01 = corner(-1, 1);
    const baseId = w.id ?? `wall:${i}`;
    triangles.push(
      { v0: c00, v1: c10, v2: c11, material: w.material, id: `${baseId}:t0` },
      { v0: c00, v1: c11, v2: c01, material: w.material, id: `${baseId}:t1` }
    );
    diffractionEdges.push(
      { start: c00, end: c01 },
      { start: c10, end: c11 },
      { start: c01, end: c11 }
    );
  }
  return { triangles, diffractionEdges };
}

/** `audio.acoustics(options)` — pure builder for hybrid raytraced spatial acoustics & occlusion. */
export function audioAcoustics(
  options: AudioAcousticsBuilderOptions = {}
): AuraAudioAcousticsSpec {
  const wallGeo = options.walls ? buildAcousticWallGeometry(options.walls) : undefined;
  const mergedGeometry: AcousticSceneGeometry = {
    triangles: [...(options.geometry?.triangles ?? []), ...(wallGeo?.triangles ?? [])],
    planes: [...(options.geometry?.planes ?? [])],
    diffractionEdges: [
      ...(options.geometry?.diffractionEdges ?? []),
      ...(wallGeo?.diffractionEdges ?? [])
    ]
  };
  const engine = new RaytracedAcousticsEngine(options, mergedGeometry);
  const hrtfProbeConfig = buildNativeHrtfProbeConfig({
    sampleRate: engine.sampleRate,
    ...options.hrtf
  });

  return {
    kind: "aura-audio-acoustics",
    engine,
    hrtfProbeConfig,
    wgslComputeShader: ACOUSTICS_RAY_WALK_WGSL,
    backend: engine.backend,
    traceDirectPath: (source, listener) => engine.traceDirectPath(source, listener),
    traceImpulseResponse: (source, listener, opts) => engine.traceImpulseResponse(source, listener, opts),
    createWebGpuDispatch: (source, listener) => engine.createWebGpuDispatchDescriptor(source, listener),
    evaluateDoppler: (input) => evaluateRetardedTimeDoppler(input),
    evaluateDiffraction: (input) => evaluateKnifeEdgeDiffraction(input),
    computeEyringRt60: (input) => computeEyringRt60(input),
    rotateAmbisonics: (foa, yawRad, pitchRad = 0, rollRad = 0) =>
      rotateFoaAmbisonics(foa, yawRad, pitchRad, rollRad),
    toSceneDescriptor: () =>
      Object.freeze({
        kind: "aura-audio-acoustics" as const,
        backend: engine.backend,
        rayCount: engine.rayCount,
        maxBounces: engine.maxBounces,
        sampleRate: engine.sampleRate,
        geometryCounts: engine.getGeometryCounts(),
        hrtfProbeCount: hrtfProbeConfig.totalProbeCount,
        hrtfBundledAssetBytes: 0 as const
      })
  };
}

/* ========================================================================= */
/* 2. audioReverbZones (`audio.reverbZones`)                                 */
/* ========================================================================= */

export type ReverbZonePresetName = "cathedral" | "studio" | "hallway" | "cavern" | "courtyard";

export const REVERB_ZONE_PRESETS: Readonly<
  Record<
    ReverbZonePresetName,
    Readonly<{
      wallMaterial: AcousticMaterialPresetName;
      dimensionsMeters: AcousticVec3;
      wetMix: number;
      preDelayMs: number;
      dampingHz: number;
      diffusion: number;
      topology: ReverbTopology;
    }>
  >
> = Object.freeze({
  cathedral: Object.freeze({
    wallMaterial: "stone",
    dimensionsMeters: Object.freeze([24, 22, 48] as const),
    wetMix: 0.62,
    preDelayMs: 28,
    dampingHz: 4200,
    diffusion: 0.92,
    topology: "jot-fdn-8"
  }),
  studio: Object.freeze({
    wallMaterial: "acousticFoam",
    dimensionsMeters: Object.freeze([5, 3, 6] as const),
    wetMix: 0.14,
    preDelayMs: 4,
    dampingHz: 6800,
    diffusion: 0.72,
    topology: "dattorro-plate"
  }),
  hallway: Object.freeze({
    wallMaterial: "concrete",
    dimensionsMeters: Object.freeze([3, 3.2, 18] as const),
    wetMix: 0.42,
    preDelayMs: 11,
    dampingHz: 5100,
    diffusion: 0.8,
    topology: "jot-fdn-8"
  }),
  cavern: Object.freeze({
    wallMaterial: "stone",
    dimensionsMeters: Object.freeze([35, 18, 40] as const),
    wetMix: 0.7,
    preDelayMs: 36,
    dampingHz: 3200,
    diffusion: 0.95,
    topology: "jot-fdn-8"
  }),
  courtyard: Object.freeze({
    wallMaterial: "brick",
    dimensionsMeters: Object.freeze([20, 12, 20] as const),
    wetMix: 0.22,
    preDelayMs: 18,
    dampingHz: 5900,
    diffusion: 0.65,
    topology: "dattorro-plate"
  })
});

export interface ReverbZoneBuilderEntry extends ReverbZoneSpec {
  readonly preset?: ReverbZonePresetName;
}

export interface AudioReverbZonesBuilderOptions {
  readonly zones: readonly ReverbZoneBuilderEntry[];
  readonly portals?: readonly AcousticPortalSpec[];
  readonly sampleRate?: number;
  readonly speedOfSound?: number;
}

export interface AuraAudioReverbZonesSpec {
  readonly kind: "aura-audio-reverb-zones";
  readonly manager: ReverbZoneManager;
  readonly zoneIds: readonly string[];
  readonly portalIds: readonly string[];
  evaluate(listenerPosition: AcousticVec3, sourcePosition?: AcousticVec3): ReverbZoneEvaluation;
  setPortalOpenness(portalId: string, openness: number): void;
  addZone(zone: ReverbZoneBuilderEntry): void;
  removeZone(zoneId: string): boolean;
  toSceneDescriptor(): Readonly<{
    kind: "aura-audio-reverb-zones";
    zoneIds: readonly string[];
    portalIds: readonly string[];
  }>;
}

function hydrateReverbZone(entry: ReverbZoneBuilderEntry): ReverbZoneSpec {
  if (!entry.preset) return entry;
  const preset = REVERB_ZONE_PRESETS[entry.preset];
  if (!preset) {
    throw new RangeError(
      `Unknown reverb zone preset "${String(entry.preset)}". Supported: ${Object.keys(REVERB_ZONE_PRESETS).join(", ")}.`
    );
  }
  return {
    ...preset,
    ...entry
  };
}

/** `audio.reverbZones(options)` — pure builder for volumetric reverb zones & doorway portals. */
export function audioReverbZones(
  options: AudioReverbZonesBuilderOptions
): AuraAudioReverbZonesSpec {
  if (!options || !Array.isArray(options.zones) || options.zones.length === 0) {
    throw new RangeError("audioReverbZones requires at least one zone in options.zones.");
  }
  const manager = new ReverbZoneManager({
    sampleRate: options.sampleRate,
    speedOfSound: options.speedOfSound
  });
  const seenIds = new Set<string>();
  for (const z of options.zones) {
    if (seenIds.has(z.id)) {
      throw new RangeError(`Duplicate reverb zone id "${z.id}".`);
    }
    seenIds.add(z.id);
    manager.addZone(hydrateReverbZone(z));
  }
  for (const p of options.portals ?? []) {
    manager.addPortal(p);
  }

  return {
    kind: "aura-audio-reverb-zones",
    manager,
    get zoneIds() {
      return manager.getZoneIds();
    },
    get portalIds() {
      return manager.getPortalIds();
    },
    evaluate: (listenerPosition, sourcePosition) => manager.evaluateAt(listenerPosition, sourcePosition),
    setPortalOpenness: (portalId, openness) => manager.setPortalOpenness(portalId, openness),
    addZone: (zone) => manager.addZone(hydrateReverbZone(zone)),
    removeZone: (zoneId) => manager.removeZone(zoneId),
    toSceneDescriptor: () =>
      Object.freeze({
        kind: "aura-audio-reverb-zones" as const,
        zoneIds: manager.getZoneIds(),
        portalIds: manager.getPortalIds()
      })
  };
}

/* ========================================================================= */
/* 3. audioGraph (`audio.graph`)                                             */
/* ========================================================================= */

export type AudioGraphPresetName = "pad" | "pluck" | "ambientDrone" | "feedbackDelay";

export interface AudioGraphPresetOptions {
  readonly preset: AudioGraphPresetName;
  readonly frequency?: number;
  readonly rt60?: number;
  readonly gain?: number;
  readonly sampleRate?: number;
}

export type AudioGraphBuilderInput = MetaSoundGraphPatch | AudioGraphPresetOptions;

export interface AuraAudioGraphSpec {
  readonly kind: "aura-audio-graph";
  readonly graph: MetaSoundsAudioGraph;
  readonly workletProcessorName: string;
  readonly workletSource: string;
  readonly hasCycles: boolean;
  readonly blockSize: 128 | 16;
  renderBlock(output?: Float32Array, frameCount?: number): Float32Array;
  hotSwap(nextPatch: MetaSoundGraphPatch, options?: MetaSoundHotSwapOptions): MetaSoundHotSwapResult;
  diff(nextPatch: MetaSoundGraphPatch): MetaSoundGraphDiff;
  setParam(nodeId: string, key: string, value: MetaSoundParamValue): void;
  triggerGate(nodeId: string, open: boolean): void;
  getCompiledInfo(): CompiledMetaSoundGraph;
  getWorkletDescriptor(): MetaSoundWorkletDescriptor;
  getNodeStateSnapshot(nodeId: string): MetaSoundNodeStateSnapshot;
  toSceneDescriptor(): Readonly<{
    kind: "aura-audio-graph";
    workletProcessorName: string;
    sampleRate: number;
    hasCycles: boolean;
    blockSize: 128 | 16;
    nodeCount: number;
    edgeCount: number;
  }>;
}

function buildAudioGraphPresetPatch(opts: AudioGraphPresetOptions): MetaSoundGraphPatch {
  const freq = opts.frequency ?? 220;
  const rt60 = opts.rt60 ?? 2.2;
  const gain = opts.gain ?? 0.6;
  const sampleRate = opts.sampleRate ?? METASOUNDS_DEFAULT_SAMPLE_RATE;

  if (opts.preset === "pad") {
    return {
      sampleRate,
      outputNodeId: "out",
      nodes: [
        { id: "oscA", type: "osc", params: { waveform: "saw", frequency: freq, gain: 0.45 } },
        { id: "oscB", type: "osc", params: { waveform: "triangle", frequency: freq * 1.005, gain: 0.45 } },
        { id: "sum", type: "mix", params: { normalize: true } },
        { id: "flt", type: "biquad", params: { filterType: "lowpass", frequency: 1400, q: 0.8 } },
        { id: "env", type: "env", params: { attack: 0.25, decay: 0.3, sustain: 0.75, release: 0.8, gate: true } },
        { id: "rev", type: "fdnReverb", params: { rt60, dampingHz: 4200, wet: 0.42 } },
        { id: "out", type: "gain", params: { gain } }
      ],
      edges: [
        { from: "oscA", to: "sum" },
        { from: "oscB", to: "sum" },
        { from: "sum", to: "flt" },
        { from: "flt", to: "env" },
        { from: "env", to: "rev" },
        { from: "rev", to: "out" }
      ]
    };
  }
  if (opts.preset === "pluck") {
    return {
      sampleRate,
      outputNodeId: "out",
      nodes: [
        { id: "osc", type: "osc", params: { waveform: "saw", frequency: freq, gain: 0.7 } },
        { id: "fold", type: "wavefold", params: { drive: 2.2, mix: 0.35 } },
        { id: "flt", type: "biquad", params: { filterType: "lowpass", frequency: 2400, q: 1.4 } },
        { id: "env", type: "env", params: { attack: 0.002, decay: 0.18, sustain: 0.05, release: 0.22, gate: true } },
        { id: "out", type: "gain", params: { gain } }
      ],
      edges: [
        { from: "osc", to: "fold" },
        { from: "fold", to: "flt" },
        { from: "flt", to: "env" },
        { from: "env", to: "out" }
      ]
    };
  }
  if (opts.preset === "ambientDrone") {
    return {
      sampleRate,
      outputNodeId: "out",
      nodes: [
        { id: "sub", type: "osc", params: { waveform: "sine", frequency: freq * 0.5, gain: 0.5 } },
        { id: "air", type: "noise", params: { color: "pink", gain: 0.25 } },
        { id: "sum", type: "mix" },
        { id: "flt", type: "biquad", params: { filterType: "lowpass", frequency: 900, q: 0.9 } },
        { id: "rev", type: "fdnReverb", params: { rt60: Math.max(rt60, 3.2), dampingHz: 3200, wet: 0.65 } },
        { id: "out", type: "gain", params: { gain } }
      ],
      edges: [
        { from: "sub", to: "sum" },
        { from: "air", to: "sum" },
        { from: "sum", to: "flt" },
        { from: "flt", to: "rev" },
        { from: "rev", to: "out" }
      ]
    };
  }
  if (opts.preset === "feedbackDelay") {
    return {
      sampleRate,
      outputNodeId: "out",
      nodes: [
        { id: "src", type: "osc", params: { waveform: "sine", frequency: freq, gain: 0.5 } },
        { id: "sum", type: "mix" },
        { id: "dly", type: "delay", params: { delayMs: 80, feedback: 0.25, mix: 0.8 } },
        { id: "fb", type: "gain", params: { gain: 0.45 } },
        { id: "out", type: "gain", params: { gain } }
      ],
      edges: [
        { from: "src", to: "sum" },
        { from: "sum", to: "dly" },
        { from: "dly", to: "fb" },
        { from: "fb", to: "sum" },
        { from: "dly", to: "out" }
      ]
    };
  }
  throw new RangeError(
    `Unknown audioGraph preset "${String(opts.preset)}". Supported: pad, pluck, ambientDrone, feedbackDelay.`
  );
}

/** `audio.graph(patchOrPreset)` — pure builder for single-worklet cycle-safe MetaSounds DSP graph. */
export function audioGraph(input: AudioGraphBuilderInput): AuraAudioGraphSpec {
  let currentPatch: MetaSoundGraphPatch =
    "preset" in input ? buildAudioGraphPresetPatch(input) : input;
  const graph = new MetaSoundsAudioGraph(currentPatch);

  return {
    kind: "aura-audio-graph",
    graph,
    workletProcessorName: METASOUNDS_WORKLET_PROCESSOR_NAME,
    workletSource: METASOUNDS_WORKLET_PROCESSOR_SOURCE,
    get hasCycles() {
      return graph.getCompiledInfo().hasCycles;
    },
    get blockSize() {
      return graph.getCompiledInfo().blockSize;
    },
    renderBlock: (output, frameCount) => graph.renderBlock(output, frameCount),
    hotSwap: (nextPatch, options) => {
      const result = graph.hotSwap(nextPatch, options);
      currentPatch = nextPatch;
      return result;
    },
    diff: (nextPatch) => diffAudioGraph(currentPatch, nextPatch),
    setParam: (nodeId, key, value) => graph.setParam(nodeId, key, value),
    triggerGate: (nodeId, open) => graph.triggerGate(nodeId, open),
    getCompiledInfo: () => graph.getCompiledInfo(),
    getWorkletDescriptor: () => graph.getWorkletDescriptor(),
    getNodeStateSnapshot: (nodeId) => graph.getNodeStateSnapshot(nodeId),
    toSceneDescriptor: () => {
      const info = graph.getCompiledInfo();
      return Object.freeze({
        kind: "aura-audio-graph" as const,
        workletProcessorName: METASOUNDS_WORKLET_PROCESSOR_NAME,
        sampleRate: info.sampleRate,
        hasCycles: info.hasCycles,
        blockSize: info.blockSize,
        nodeCount: info.nodes.length,
        edgeCount: info.edges.length
      });
    }
  };
}

export const acousticsAudioNamespace = Object.freeze({
  acoustics: audioAcoustics,
  reverbZones: audioReverbZones,
  graph: audioGraph
});
