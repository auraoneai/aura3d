import { describe, expect, it } from "vitest";
import {
  ACOUSTICS_BAND_FREQUENCIES_HZ,
  ACOUSTICS_MAX_VELOCITY_MPS,
  ACOUSTICS_MIN_DISTANCE_M,
  ACOUSTICS_RAY_WALK_WGSL,
  ACOUSTICS_SPEED_OF_SOUND_MPS,
  ACOUSTICS_WGSL_WORKGROUP_SIZE,
  ACOUSTIC_MATERIAL_PRESETS,
  BUTTERWORTH_4TH_ORDER_Q,
  RaytracedAcousticsEngine,
  ReverbZoneManager,
  buildFoaRotationMatrix,
  buildNativeHrtfProbeConfig,
  computeButterworthOcclusionCoeffs,
  computeEyringRt60,
  evaluateButterworthMagnitudeResponse,
  evaluateKnifeEdgeDiffraction,
  evaluateRetardedTimeDoppler,
  evaluateThreeBandDiffraction,
  rotateFoaAmbisonics,
  type AcousticTriangle,
  type AcousticVec3
} from "../../../packages/rendering/src/audio/RaytracedAcoustics.js";
import {
  METASOUNDS_ACYCLIC_BLOCK_SIZE,
  METASOUNDS_CYCLE_SUBBLOCK_SIZE,
  METASOUNDS_RAIL_LIMIT,
  METASOUNDS_SUPPORTED_NODE_TYPES,
  METASOUNDS_WORKLET_PROCESSOR_NAME,
  METASOUNDS_WORKLET_PROCESSOR_SOURCE,
  MetaSoundsAudioGraph,
  compileMetaSoundGraph,
  diffAudioGraph,
  renderAudioGraphBlock,
  type MetaSoundGraphPatch
} from "../../../packages/rendering/src/audio/MetaSoundsAudioGraph.js";

function assertBalancedDelimiters(source: string, label: string): void {
  let braces = 0;
  let parens = 0;
  let brackets = 0;
  for (const ch of source) {
    if (ch === "{") braces += 1;
    else if (ch === "}") braces -= 1;
    else if (ch === "(") parens += 1;
    else if (ch === ")") parens -= 1;
    else if (ch === "[") brackets += 1;
    else if (ch === "]") brackets -= 1;
    expect(braces, `${label}: negative brace depth`).toBeGreaterThanOrEqual(0);
    expect(parens, `${label}: negative paren depth`).toBeGreaterThanOrEqual(0);
    expect(brackets, `${label}: negative bracket depth`).toBeGreaterThanOrEqual(0);
  }
  expect(braces, `${label}: unbalanced braces`).toBe(0);
  expect(parens, `${label}: unbalanced parens`).toBe(0);
  expect(brackets, `${label}: unbalanced brackets`).toBe(0);
}

function buildConcreteWallQuad(z: number, halfWidth: number, halfHeight: number): AcousticTriangle[] {
  const c00: AcousticVec3 = [-halfWidth, -halfHeight, z];
  const c10: AcousticVec3 = [halfWidth, -halfHeight, z];
  const c11: AcousticVec3 = [halfWidth, halfHeight, z];
  const c01: AcousticVec3 = [-halfWidth, halfHeight, z];
  return [
    { v0: c00, v1: c10, v2: c11, material: "concrete", id: "concrete-wall-a" },
    { v0: c00, v1: c11, v2: c01, material: "concrete", id: "concrete-wall-b" }
  ];
}

function buildEnclosedConcreteRoom(halfSize: number): AcousticTriangle[] {
  const s = halfSize;
  const tris: AcousticTriangle[] = [];
  const addQuad = (a: AcousticVec3, b: AcousticVec3, c: AcousticVec3, d: AcousticVec3, id: string) => {
    tris.push(
      { v0: a, v1: b, v2: c, material: "concrete", id: `${id}:0` },
      { v0: a, v1: c, v2: d, material: "concrete", id: `${id}:1` }
    );
  };
  addQuad([-s, -s, -s], [s, -s, -s], [s, s, -s], [-s, s, -s], "back");
  addQuad([-s, -s, s], [s, -s, s], [s, s, s], [-s, s, s], "front");
  addQuad([-s, -s, -s], [-s, -s, s], [-s, s, s], [-s, s, -s], "left");
  addQuad([s, -s, -s], [s, -s, s], [s, s, s], [s, s, -s], "right");
  addQuad([-s, -s, -s], [s, -s, -s], [s, -s, s], [-s, -s, s], "floor");
  addQuad([-s, s, -s], [s, s, -s], [s, s, s], [-s, s, s], "ceil");
  return tris;
}

function rms(buf: Float32Array): number {
  let sum = 0;
  for (let i = 0; i < buf.length; i++) sum += buf[i]! * buf[i]!;
  return Math.sqrt(sum / Math.max(1, buf.length));
}

describe("Aura3D 6.4.0 Pillar 7 — Raytraced Acoustics, Occlusion, Reverb Zones & MetaSounds Graph", () => {
  it("raycasts concrete wall occlusion with severe 5600 Hz attenuation vs open line-of-sight and exact 4th-order Butterworth cascade", () => {
    const wallTris = buildConcreteWallQuad(0, 4, 3);
    const engine = new RaytracedAcousticsEngine(
      { rayCount: 64, maxBounces: 4, sampleRate: 48000 },
      {
        triangles: wallTris,
        diffractionEdges: [{ start: [4, -3, 0], end: [4, 3, 0] }]
      }
    );

    const open = engine.traceDirectPath([-2, 0, -5], [2, 0, -5]);
    const occluded = engine.traceDirectPath([0, 0, -5], [0, 0, 5]);

    expect(open.occluded).toBe(false);
    expect(open.hitCount).toBe(0);
    expect(open.transmissionBands).toEqual([1, 1, 1]);
    expect(open.combinedBands).toEqual([1, 1, 1]);

    expect(occluded.occluded).toBe(true);
    expect(occluded.hitCount).toBeGreaterThanOrEqual(1);
    // Concrete blocks 5600 Hz dramatically more than 125 Hz and far below open LOS
    expect(occluded.transmissionBands[2]).toBeLessThan(0.01);
    expect(occluded.transmissionBands[2]).toBeLessThan(occluded.transmissionBands[0]);
    expect(occluded.combinedBands[2]).toBeLessThan(open.combinedBands[2] * 0.25);
    expect(occluded.cutoffHz).toBeLessThan(open.cutoffHz);
    // Diffraction floor keeps occluded sound audible around the edge rather than pure 0
    expect(occluded.diffractionBands[0]).toBeGreaterThan(occluded.diffractionBands[2]);
    expect(occluded.combinedBands[0]).toBeGreaterThan(occluded.transmissionBands[0]);

    // 4th-order Butterworth cascade Q factors and frequency response (-3.01 dB at fc, -24 dB/oct)
    const cascade = computeButterworthOcclusionCoeffs(1000, 48000);
    expect(cascade.stages[0].q).toBeCloseTo(0.5412, 4);
    expect(cascade.stages[1].q).toBeCloseTo(1.3066, 4);
    expect(BUTTERWORTH_4TH_ORDER_Q[0]).toBeCloseTo(0.5412, 4);
    expect(BUTTERWORTH_4TH_ORDER_Q[1]).toBeCloseTo(1.3066, 4);

    const magDc = evaluateButterworthMagnitudeResponse(cascade, 10);
    const magFc = evaluateButterworthMagnitudeResponse(cascade, 1000);
    const mag2Fc = evaluateButterworthMagnitudeResponse(cascade, 2000);
    expect(magDc).toBeCloseTo(1.0, 3);
    expect(20 * Math.log10(magFc)).toBeCloseTo(-3.01, 1);
    expect(20 * Math.log10(mag2Fc)).toBeLessThan(-22);
    expect(20 * Math.log10(mag2Fc)).toBeGreaterThan(-26);
  });

  it("traces hybrid early/late 3-band impulse responses inside an enclosed room and builds WebGPU dispatch descriptors", () => {
    const roomEngine = new RaytracedAcousticsEngine(
      { rayCount: 96, maxBounces: 5, earlySplitSeconds: 0.08, listenerRadiusMeters: 1.2 },
      { triangles: buildEnclosedConcreteRoom(6) }
    );
    const openEngine = new RaytracedAcousticsEngine({ rayCount: 96, maxBounces: 5 });

    const roomIr = roomEngine.traceImpulseResponse([-2, 0, -2], [2, 0, 2], { seed: 42 });
    const openIr = openEngine.traceImpulseResponse([-2, 0, -2], [2, 0, 2], { seed: 42 });

    expect(roomIr.backend).toBe("cpu");
    expect(roomIr.earlyReflections.length).toBeGreaterThan(0);
    expect(roomIr.totalEnergyBands[0]).toBeGreaterThan(openIr.totalEnergyBands[0]);
    expect(roomIr.estimatedRt60Bands[1]).toBeGreaterThan(openIr.estimatedRt60Bands[1]);
    expect(roomIr.meanFreePathMeters).toBeGreaterThan(2);
    expect(roomIr.meanFreePathMeters).toBeLessThan(15);

    const dispatch = roomEngine.createWebGpuDispatchDescriptor([-2, 0, -2], [2, 0, 2]);
    expect(dispatch.entryPoint).toBe("main");
    expect(dispatch.workgroupSize).toBe(ACOUSTICS_WGSL_WORKGROUP_SIZE);
    expect(dispatch.workgroupCountX).toBe(Math.ceil(96 / ACOUSTICS_WGSL_WORKGROUP_SIZE));
    expect(dispatch.uniformFloat32[8]).toBe(ACOUSTICS_BAND_FREQUENCIES_HZ[0]);
    expect(dispatch.uniformFloat32[9]).toBe(ACOUSTICS_BAND_FREQUENCIES_HZ[1]);
    expect(dispatch.uniformFloat32[10]).toBe(ACOUSTICS_BAND_FREQUENCIES_HZ[2]);
  });

  it("evaluates Kurze–Anderson knife-edge diffraction with strictly monotonic attenuation across Fresnel N", () => {
    const fresnelSamples = [-0.25, -0.1, 0, 0.2, 0.5, 1, 2, 5, 10, 25];
    const results = fresnelSamples.map((fresnelNumber) =>
      evaluateKnifeEdgeDiffraction({ fresnelNumber, frequencyHz: 790 })
    );

    // Illuminated zone far above grazing has 0 dB loss; grazing N=0 has exact 5 dB loss
    expect(results[0]!.attenuationDb).toBe(0);
    expect(results[0]!.linearGain).toBe(1);
    expect(results[2]!.attenuationDb).toBeCloseTo(5.0, 5);

    for (let i = 1; i < results.length; i++) {
      expect(results[i]!.attenuationDb).toBeGreaterThan(results[i - 1]!.attenuationDb);
      expect(results[i]!.linearGain).toBeLessThan(results[i - 1]!.linearGain);
    }

    // Physical detour attenuates 5600 Hz far more strongly than 125 Hz
    const bands = evaluateThreeBandDiffraction(1.2);
    expect(bands[0]).toBeGreaterThan(bands[1]);
    expect(bands[1]).toBeGreaterThan(bands[2]);

    // 3D corner diffraction helper computes exact detour d1 + d2 - dDirect
    const corner = evaluateKnifeEdgeDiffraction({
      source: [0, 0, -4],
      listener: [0, 0, 4],
      edgePoint: [3, 0, 0],
      frequencyHz: 1000
    });
    expect(corner.detourMeters).toBeCloseTo(5 + 5 - 8, 6);
    expect(corner.fresnelNumber).toBeCloseTo((2 * 2) / (ACOUSTICS_SPEED_OF_SOUND_MPS / 1000), 5);
  });

  it("solves exact retarded-time Doppler with approaching > 1, receding < 1, and teleport velocity/distance clamping", () => {
    const stationary = evaluateRetardedTimeDoppler({
      sourcePosition: [10, 0, 0],
      listenerPosition: [0, 0, 0],
      sourceVelocity: [0, 0, 0]
    });
    expect(stationary.pitchRatio).toBeCloseTo(1.0, 6);
    expect(stationary.semitoneShift).toBeCloseTo(0, 6);

    const approaching = evaluateRetardedTimeDoppler({
      sourcePosition: [20, 0, 0],
      listenerPosition: [0, 0, 0],
      sourceVelocity: [-50, 0, 0],
      nowSeconds: 10,
      pathLengthMeters: 3.5
    });
    expect(approaching.pitchRatio).toBeGreaterThan(1.0);
    expect(approaching.semitoneShift).toBeGreaterThan(0);

    // Verify exact retarded-time equation: c * (now - t) === path + |x(t) - p|
    const lhs = ACOUSTICS_SPEED_OF_SOUND_MPS * (10 - approaching.retardedTimeSeconds);
    const rx = approaching.retardedSourcePosition[0] - 0;
    const ry = approaching.retardedSourcePosition[1] - 0;
    const rz = approaching.retardedSourcePosition[2] - 0;
    const rhs = 3.5 + Math.hypot(rx, ry, rz);
    expect(lhs).toBeCloseTo(rhs, 5);

    const receding = evaluateRetardedTimeDoppler({
      sourcePosition: [20, 0, 0],
      listenerPosition: [0, 0, 0],
      sourceVelocity: [50, 0, 0]
    });
    expect(receding.pitchRatio).toBeLessThan(1.0);
    expect(receding.semitoneShift).toBeLessThan(0);

    // Teleportation guard: velocity clamped to 200 m/s, distance clamped to 1 m, zero Infinity/NaN
    const teleport = evaluateRetardedTimeDoppler({
      sourcePosition: [0.005, 0, 0],
      listenerPosition: [0, 0, 0],
      sourceVelocity: [-99999, 0, 0],
      listenerVelocity: [99999, 0, 0]
    });
    expect(teleport.sourceVelocityClamped).toBe(true);
    expect(teleport.listenerVelocityClamped).toBe(true);
    expect(teleport.distanceClamped).toBe(true);
    expect(teleport.effectiveDistanceMeters).toBeGreaterThanOrEqual(ACOUSTICS_MIN_DISTANCE_M);
    expect(Number.isFinite(teleport.pitchRatio)).toBe(true);
    const maxTheoretical =
      (ACOUSTICS_SPEED_OF_SOUND_MPS + ACOUSTICS_MAX_VELOCITY_MPS) /
      (ACOUSTICS_SPEED_OF_SOUND_MPS - ACOUSTICS_MAX_VELOCITY_MPS);
    expect(teleport.pitchRatio).toBeLessThanOrEqual(maxTheoretical + 1e-5);
  });

  it("computes Eyring RT60 substantially higher for a stone cathedral than an absorbent studio", () => {
    const cathedral = computeEyringRt60({
      volumeM3: 18000,
      surfaces: [
        { areaM2: 3200, material: "stone" },
        { areaM2: 900, material: "wood" },
        { areaM2: 400, material: "glass" }
      ]
    });
    const studio = computeEyringRt60({
      volumeM3: 75,
      surfaces: [
        { areaM2: 65, material: "acousticFoam" },
        { areaM2: 30, material: "carpet" },
        { areaM2: 20, material: "curtain" }
      ]
    });

    expect(cathedral.rt60Bands[0]).toBeGreaterThan(studio.rt60Bands[0] * 10);
    expect(cathedral.rt60Bands[1]).toBeGreaterThan(studio.rt60Bands[1] * 10);
    expect(cathedral.rt60Bands[2]).toBeGreaterThan(studio.rt60Bands[2] * 5);
    // Air absorption damps 5600 Hz faster than 125 Hz inside large reverberant halls
    expect(cathedral.rt60Bands[0]).toBeGreaterThan(cathedral.rt60Bands[2]);
    expect(studio.rt60MidSeconds).toBeLessThan(0.5);
    expect(cathedral.rt60MidSeconds).toBeGreaterThan(3.0);
  });

  it("builds 0 KB native HRTF probe descriptors and orthogonal FOA rotation matrices preserving unit energy", () => {
    const hrtf = buildNativeHrtfProbeConfig({ sampleRate: 48000, impulseLengthSamples: 256, azimuthStepDeg: 30 });
    expect(hrtf.bundledAssetBytes).toBe(0);
    expect(hrtf.pannerSettings.panningModel).toBe("HRTF");
    expect(hrtf.totalProbeCount).toBe(12 * 6);
    for (const probe of hrtf.probeDirections) {
      const len = Math.hypot(probe.direction[0], probe.direction[1], probe.direction[2]);
      expect(len).toBeCloseTo(1.0, 6);
    }

    // FOA rotation matrix preserves W and L2 energy norm === 1 across arbitrary Euler rotations
    const unitFoa = [0.5, 0.5, -0.5, 0.5] as const; // norm = sqrt(1) = 1
    const angles: readonly [number, number, number][] = [
      [0, 0, 0],
      [Math.PI / 2, 0, 0],
      [0.73, -0.41, 1.19],
      [-2.35, 0.88, -0.62]
    ];
    for (const [yaw, pitch, roll] of angles) {
      const mat = buildFoaRotationMatrix(yaw, pitch, roll);
      const rot = rotateFoaAmbisonics(unitFoa, mat);
      expect(rot[0]).toBeCloseTo(unitFoa[0], 6); // W invariant
      const norm = Math.hypot(rot[0], rot[1], rot[2], rot[3]);
      expect(norm).toBeCloseTo(1.0, 6);

      // Verify R^T * R === I_4
      for (let r = 0; r < 4; r++) {
        for (let c = 0; c < 4; c++) {
          let dot = 0;
          for (let k = 0; k < 4; k++) dot += mat[k * 4 + r]! * mat[k * 4 + c]!;
          expect(dot).toBeCloseTo(r === c ? 1 : 0, 5);
        }
      }
    }
  });

  it("crossfades volumetric box & convex reverb zones and routes doorway portal openness", () => {
    const manager = new ReverbZoneManager({ sampleRate: 48000 });
    manager.addZone({
      id: "cathedral",
      shape: { kind: "box", min: [-10, 0, -10], max: [0, 15, 10] },
      wallMaterial: "stone",
      wetMix: 0.7,
      fadeDistanceMeters: 4,
      priority: 1
    });
    manager.addZone({
      id: "studio",
      shape: {
        kind: "convex",
        planes: [
          { normal: [-1, 0, 0], offset: -2 }, // x >= 2
          { normal: [1, 0, 0], offset: 10 }, // x <= 10
          { normal: [0, -1, 0], offset: 0 }, // y >= 0
          { normal: [0, 1, 0], offset: 4 }, // y <= 4
          { normal: [0, 0, -1], offset: 5 }, // z >= -5
          { normal: [0, 0, 1], offset: 5 } // z <= 5
        ]
      },
      wallMaterial: "acousticFoam",
      wetMix: 0.12,
      fadeDistanceMeters: 4,
      priority: 1
    });
    manager.addPortal({
      id: "door-1",
      center: [1, 1.5, 0],
      normal: [1, 0, 0],
      widthMeters: 1.5,
      heightMeters: 2.4,
      fromZoneId: "cathedral",
      toZoneId: "studio",
      openness: 1.0
    });

    const inCathedral = manager.evaluateAt([-5, 2, 0]);
    const inThreshold = manager.evaluateAt([1, 2, 0]);
    const inStudio = manager.evaluateAt([6, 2, 0]);

    expect(inCathedral.dominantZoneId).toBe("cathedral");
    expect(inStudio.dominantZoneId).toBe("studio");
    expect(inThreshold.activeZones.length).toBe(2);
    expect(inThreshold.wetMix).toBeGreaterThan(inStudio.wetMix);
    expect(inThreshold.wetMix).toBeLessThan(inCathedral.wetMix);
    expect(inCathedral.earlyReflections.length).toBe(6);
    expect(inCathedral.jotFdn8.delaySamples.length).toBe(8);
    expect(inCathedral.dattorroPlate.decay).toBeGreaterThan(inStudio.dattorroPlate.decay);

    // Doorway portal routing scales with openness
    const doorOpen = manager.evaluateAt([6, 2, 0], [-5, 2, 0]);
    manager.setPortalOpenness("door-1", 0.1);
    const doorAlmostClosed = manager.evaluateAt([6, 2, 0], [-5, 2, 0]);
    expect(doorOpen.routedPortalId).toBe("door-1");
    expect(doorOpen.portalTransmission).toBeGreaterThan(doorAlmostClosed.portalTransmission * 5);
  });

  it("renders acyclic 128-sample MetaSounds graphs across all 9 DSP nodes with 0 steady-state pool reallocations", () => {
    expect(METASOUNDS_SUPPORTED_NODE_TYPES).toEqual([
      "osc", "noise", "biquad", "env", "delay", "gain", "mix", "fdnReverb", "wavefold"
    ]);

    const patch: MetaSoundGraphPatch = {
      sampleRate: 48000,
      outputNodeId: "out",
      nodes: [
        { id: "osc", type: "osc", params: { waveform: "saw", frequency: 220, gain: 0.6 } },
        { id: "noi", type: "noise", params: { color: "pink", gain: 0.15, seed: 77 } },
        { id: "mix", type: "mix", params: { gains: [0.8, 0.2] } },
        { id: "fld", type: "wavefold", params: { drive: 2.0, mix: 0.5 } },
        { id: "flt", type: "biquad", params: { filterType: "lowpass", frequency: 1800, q: 1.1 } },
        { id: "env", type: "env", params: { attack: 0.005, decay: 0.05, sustain: 0.7, release: 0.1, gate: true } },
        { id: "dly", type: "delay", params: { delayMs: 25, feedback: 0.3, mix: 0.4 } },
        { id: "rev", type: "fdnReverb", params: { rt60: 2.0, dampingHz: 4200, wet: 0.45 } },
        { id: "out", type: "gain", params: { gain: 0.85 } }
      ],
      edges: [
        { from: "osc", to: "mix" },
        { from: "noi", to: "mix" },
        { from: "mix", to: "fld" },
        { from: "fld", to: "flt" },
        { from: "flt", to: "env" },
        { from: "env", to: "dly" },
        { from: "dly", to: "rev" },
        { from: "rev", to: "out" }
      ]
    };

    const graph = new MetaSoundsAudioGraph(patch);
    const info = graph.getCompiledInfo();
    expect(info.hasCycles).toBe(false);
    expect(info.blockSize).toBe(METASOUNDS_ACYCLIC_BLOCK_SIZE);

    const poolRefBefore = graph.getBufferPoolRef();
    const allocsBefore = graph.getPoolAllocationCount();
    const out = new Float32Array(128);
    let peak = 0;
    for (let block = 0; block < 20; block++) {
      renderAudioGraphBlock(graph, out);
      for (let i = 0; i < out.length; i++) {
        expect(Number.isFinite(out[i]!)).toBe(true);
        peak = Math.max(peak, Math.abs(out[i]!));
      }
    }
    expect(peak).toBeGreaterThan(0.05);
    expect(graph.getBufferPoolRef()).toBe(poolRefBefore);
    expect(graph.getPoolAllocationCount()).toBe(allocsBefore);
  });

  it("drops feedback cycles to 16-sample sub-blocks with [-8, 8] rail clamping and zero NaN/Infinity runaway", () => {
    const runawayCyclePatch: MetaSoundGraphPatch = {
      sampleRate: 48000,
      outputNodeId: "fbGain",
      nodes: [
        { id: "src", type: "osc", params: { waveform: "square", frequency: 440, gain: 2.0 } },
        { id: "sum", type: "mix" },
        { id: "dly", type: "delay", params: { delayMs: 0.5, feedback: 0.9, mix: 1.0 } },
        // Extreme 50x feedback gain that would hit Infinity/NaN without rail clamping
        { id: "fbGain", type: "gain", params: { gain: 50.0 } }
      ],
      edges: [
        { from: "src", to: "sum" },
        { from: "sum", to: "dly" },
        { from: "dly", to: "fbGain" },
        { from: "fbGain", to: "sum" }
      ]
    };

    const compiled = compileMetaSoundGraph(runawayCyclePatch);
    expect(compiled.hasCycles).toBe(true);
    expect(compiled.blockSize).toBe(METASOUNDS_CYCLE_SUBBLOCK_SIZE);
    expect(compiled.feedbackEdgeCount).toBeGreaterThanOrEqual(1);
    expect(compiled.cycleNodeIds).toEqual(expect.arrayContaining(["sum", "dly", "fbGain"]));

    const graph = new MetaSoundsAudioGraph(runawayCyclePatch);
    const out = new Float32Array(2048);
    graph.renderBlock(out, out.length);

    let maxAbs = 0;
    for (let i = 0; i < out.length; i++) {
      const s = out[i]!;
      expect(Number.isFinite(s)).toBe(true);
      expect(Math.abs(s)).toBeLessThanOrEqual(METASOUNDS_RAIL_LIMIT);
      if (Math.abs(s) > maxAbs) maxAbs = Math.abs(s);
    }
    // Rail clamp actively engaged at [-8, 8]
    expect(maxAbs).toBeCloseTo(METASOUNDS_RAIL_LIMIT, 4);
  });

  it("preserves reverb tails and envelope state on hotSwap({ keepState: true }) and diffs graph patches declaratively", () => {
    const patchV1: MetaSoundGraphPatch = {
      sampleRate: 48000,
      outputNodeId: "out",
      nodes: [
        { id: "osc", type: "osc", params: { waveform: "saw", frequency: 330, gain: 0.9 } },
        { id: "env", type: "env", params: { attack: 0.002, decay: 0.02, sustain: 0.85, release: 0.5, gate: true } },
        { id: "rev", type: "fdnReverb", params: { rt60: 3.0, dampingHz: 4800, wet: 1.0, dry: 0.0 } },
        { id: "out", type: "gain", params: { gain: 1.0 } }
      ],
      edges: [
        { from: "osc", to: "env" },
        { from: "env", to: "rev" },
        { from: "rev", to: "out" }
      ]
    };

    // V2 mutes source oscillator and adds a gentle lowpass filter while preserving env + rev state
    const patchV2: MetaSoundGraphPatch = {
      sampleRate: 48000,
      outputNodeId: "out",
      nodes: [
        { id: "osc", type: "osc", params: { waveform: "saw", frequency: 330, gain: 0.0 } },
        { id: "env", type: "env", params: { attack: 0.002, decay: 0.02, sustain: 0.85, release: 0.5, gate: true } },
        { id: "rev", type: "fdnReverb", params: { rt60: 3.5, dampingHz: 4200, wet: 1.0, dry: 0.0 } },
        { id: "lp", type: "biquad", params: { filterType: "lowpass", frequency: 3000, q: 0.707 } },
        { id: "out", type: "gain", params: { gain: 1.0 } }
      ],
      edges: [
        { from: "osc", to: "env" },
        { from: "env", to: "rev" },
        { from: "rev", to: "lp" },
        { from: "lp", to: "out" }
      ]
    };

    const diff = diffAudioGraph(patchV1, patchV2);
    expect(diff.hasChanges).toBe(true);
    expect(diff.topologyChanged).toBe(true);
    expect(diff.addedNodes.map((n) => n.id)).toEqual(["lp"]);
    expect(diff.removedNodeIds).toEqual([]);
    expect(diff.updatedNodes.map((u) => u.id)).toEqual(expect.arrayContaining(["osc", "rev"]));
    expect(diff.unchangedNodeIds).toEqual(expect.arrayContaining(["env", "out"]));

    // Pump energy into both identical graphs before hot-swap
    const gKeep = new MetaSoundsAudioGraph(patchV1);
    const gReset = new MetaSoundsAudioGraph(patchV1);
    const warmBuf = new Float32Array(128);
    for (let i = 0; i < 40; i++) {
      gKeep.renderBlock(warmBuf, 128);
      gReset.renderBlock(warmBuf, 128);
    }

    const resKeep = gKeep.hotSwap(patchV2, { keepState: true });
    const resReset = gReset.hotSwap(patchV2, { keepState: false });
    expect(resKeep.preservedNodeIds).toEqual(expect.arrayContaining(["osc", "env", "rev", "out"]));
    expect(resKeep.resetNodeIds).toEqual(["lp"]);
    expect(resReset.preservedNodeIds).toEqual([]);

    // With source muted in V2, keepState:true continues ringing reverb tail & env level; keepState:false outputs silence
    const tailKeep = gKeep.renderBlock(new Float32Array(512), 512);
    const tailReset = gReset.renderBlock(new Float32Array(512), 512);
    expect(rms(tailKeep)).toBeGreaterThan(0.01);
    expect(rms(tailReset)).toBeLessThan(1e-6);
    expect(gKeep.getNodeStateSnapshot("env").envLevel).toBeGreaterThan(0.5);
    expect(gKeep.getNodeStateSnapshot("rev").fdnEnergy).toBeGreaterThan(0.1);
  });

  it("validates WGSL compute shader structure (64-bit fixed-point carry, 3 bands, early/late splits) and worklet JS syntax", () => {
    assertBalancedDelimiters(ACOUSTICS_RAY_WALK_WGSL, "ACOUSTICS_RAY_WALK_WGSL");
    expect(ACOUSTICS_RAY_WALK_WGSL).toContain("@compute @workgroup_size(64)");
    expect(ACOUSTICS_RAY_WALK_WGSL).toContain("vec3<f32>(125.0, 790.0, 5600.0)");
    expect(ACOUSTICS_RAY_WALK_WGSL).toContain("atomic<u32>");
    expect(ACOUSTICS_RAY_WALK_WGSL).toContain("atomicAdd(&earlyBins[binIndex].lo[band]");
    expect(ACOUSTICS_RAY_WALK_WGSL).toContain("atomicAdd(&earlyBins[binIndex].hi[band], hiPart + carry)");
    expect(ACOUSTICS_RAY_WALK_WGSL).toContain("atomicAdd(&lateBins[binIndex].lo[band]");
    expect(ACOUSTICS_RAY_WALK_WGSL).toContain("earlySplitSec");

    // Verify AudioWorkletProcessor JS source parses cleanly
    expect(METASOUNDS_WORKLET_PROCESSOR_SOURCE).toContain(METASOUNDS_WORKLET_PROCESSOR_NAME);
    expect(METASOUNDS_WORKLET_PROCESSOR_SOURCE).toContain("registerProcessor");
    expect(() => new Function("AudioWorkletProcessor", "registerProcessor", "sampleRate", METASOUNDS_WORKLET_PROCESSOR_SOURCE)).not.toThrow();
  });

  it("enforces RangeError guards on invalid acoustic and DSP graph inputs", () => {
    expect(() => computeEyringRt60({ volumeM3: 0, surfaceAreaM2: 100, meanAbsorption: 0.2 })).toThrow(RangeError);
    expect(() => computeEyringRt60({ volumeM3: 100, surfaceAreaM2: -5, meanAbsorption: 0.2 })).toThrow(RangeError);
    expect(() => computeEyringRt60({ volumeM3: 100, surfaceAreaM2: 50, meanAbsorption: 1.5 })).toThrow(RangeError);

    expect(() => computeButterworthOcclusionCoeffs(0, 48000)).toThrow(RangeError);
    expect(() => computeButterworthOcclusionCoeffs(24000, 48000)).toThrow(RangeError);
    expect(() => computeButterworthOcclusionCoeffs(1000, -48000)).toThrow(RangeError);

    expect(() => evaluateKnifeEdgeDiffraction({ fresnelNumber: Number.NaN })).toThrow(RangeError);
    expect(() => evaluateKnifeEdgeDiffraction({ detourMeters: 1, frequencyHz: 0 })).toThrow(RangeError);

    expect(() =>
      evaluateRetardedTimeDoppler({
        sourcePosition: [1, 0, 0],
        listenerPosition: [0, 0, 0],
        pathLengthMeters: -1
      })
    ).toThrow(RangeError);
    expect(() =>
      evaluateRetardedTimeDoppler({
        sourcePosition: [Number.NaN, 0, 0],
        listenerPosition: [0, 0, 0]
      })
    ).toThrow(RangeError);

    expect(() => buildNativeHrtfProbeConfig({ impulseLengthSamples: 16 })).toThrow(RangeError);
    expect(() => buildNativeHrtfProbeConfig({ elevationDegrees: [95] })).toThrow(RangeError);

    expect(() => new RaytracedAcousticsEngine({ rayCount: 0 })).toThrow(RangeError);
    expect(() => new RaytracedAcousticsEngine({ maxBounces: 0 })).toThrow(RangeError);

    const mgr = new ReverbZoneManager();
    expect(() =>
      mgr.addZone({
        id: "bad-box",
        shape: { kind: "box", min: [5, 0, 0], max: [1, 2, 2] }
      })
    ).toThrow(RangeError);
    expect(() => mgr.setPortalOpenness("missing", 0.5)).toThrow(RangeError);

    expect(() => compileMetaSoundGraph({ nodes: [], edges: [], outputNodeId: "out" })).toThrow(RangeError);
    expect(() =>
      compileMetaSoundGraph({
        nodes: [{ id: "a", type: "osc" }, { id: "a", type: "gain" }],
        edges: [],
        outputNodeId: "a"
      })
    ).toThrow(RangeError);
    expect(() =>
      compileMetaSoundGraph({
        nodes: [{ id: "a", type: "osc" }],
        edges: [{ from: "a", to: "missing" }],
        outputNodeId: "a"
      })
    ).toThrow(RangeError);
    expect(() =>
      compileMetaSoundGraph({
        nodes: [{ id: "a", type: "osc", params: { frequency: Number.POSITIVE_INFINITY } }],
        edges: [],
        outputNodeId: "a"
      })
    ).toThrow(RangeError);
    expect(() =>
      compileMetaSoundGraph({
        nodes: [{ id: "a", type: "osc" }],
        edges: [],
        outputNodeId: "a",
        sampleRate: 100
      })
    ).toThrow(RangeError);
    expect(ACOUSTIC_MATERIAL_PRESETS.concrete.transmission[2]).toBeLessThan(
      ACOUSTIC_MATERIAL_PRESETS.concrete.transmission[0]
    );
  });
});
