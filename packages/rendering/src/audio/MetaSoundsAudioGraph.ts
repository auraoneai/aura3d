/**
 * Aura3D 6.4.0 — UE5 Pillar 7: Single-Worklet Cycle-Safe MetaSounds DSP Graph.
 *
 * Inspired by MIT patchcord (single AudioWorklet DSP graph, functional graph
 * diffing, state-preserving hotSwap) and Public Domain Jot FDN / Dattorro reverb.
 *
 *  - Topological compiler + Tarjan SCC cycle detector:
 *      * Acyclic graphs process 128-sample blocks (`METASOUNDS_ACYCLIC_BLOCK_SIZE`).
 *      * Feedback cycles drop automatically to 16-sample sub-blocks
 *        (`METASOUNDS_CYCLE_SUBBLOCK_SIZE`) with `[-8, 8]` rail clamping and
 *        non-finite sanitization to guarantee zero NaN/Infinity runaway.
 *  - Preallocated flat `Float32Array` node buffer pool (0 steady-state allocations).
 *  - Live `hotSwap(nextPatch, { keepState: true })` preserving envelopes, delay
 *    buffers, biquad history, osc phase & FDN reverb tails seamlessly.
 *  - Supports all 9 DSP nodes in both CPU evaluator & AudioWorkletProcessor source:
 *    `osc`, `noise`, `biquad`, `env`, `delay`, `gain`, `mix`, `fdnReverb`, `wavefold`.
 */

export const METASOUNDS_ACYCLIC_BLOCK_SIZE = 128;
export const METASOUNDS_CYCLE_SUBBLOCK_SIZE = 16;
export const METASOUNDS_RAIL_LIMIT = 8;
export const METASOUNDS_DEFAULT_SAMPLE_RATE = 48000;
export const METASOUNDS_WORKLET_PROCESSOR_NAME = "aura3d-metasounds-graph";

export const METASOUNDS_SUPPORTED_NODE_TYPES = Object.freeze([
  "osc", "noise", "biquad", "env", "delay", "gain", "mix", "fdnReverb", "wavefold"
] as const);

export type MetaSoundNodeType = (typeof METASOUNDS_SUPPORTED_NODE_TYPES)[number];
export type MetaSoundInputPort = "in" | "mod" | "gate" | "in0" | "in1" | "in2" | "in3";
export type MetaSoundParamValue = number | string | boolean | readonly number[];

export interface MetaSoundNodeSpec {
  readonly id: string;
  readonly type: MetaSoundNodeType;
  readonly params?: Readonly<Record<string, MetaSoundParamValue>>;
}
export interface MetaSoundEdgeSpec {
  readonly from: string;
  readonly to: string;
  readonly inputPort?: MetaSoundInputPort;
  readonly gain?: number;
}
export interface MetaSoundGraphPatch {
  readonly nodes: readonly MetaSoundNodeSpec[];
  readonly edges: readonly MetaSoundEdgeSpec[];
  readonly outputNodeId: string;
  readonly sampleRate?: number;
}
export interface CompiledMetaSoundEdge {
  readonly fromIndex: number; readonly toIndex: number;
  readonly fromId: string; readonly toId: string;
  readonly inputPort: MetaSoundInputPort; readonly gain: number; readonly isFeedback: boolean;
}
export interface CompiledMetaSoundGraph {
  readonly sampleRate: number;
  readonly nodes: readonly MetaSoundNodeSpec[];
  readonly nodeIdToIndex: ReadonlyMap<string, number>;
  readonly executionOrder: readonly number[];
  readonly outputNodeIndex: number; readonly outputNodeId: string;
  readonly edges: readonly CompiledMetaSoundEdge[];
  readonly incomingEdges: readonly (readonly CompiledMetaSoundEdge[])[];
  readonly hasCycles: boolean; readonly cycleNodeIds: readonly string[];
  readonly feedbackEdgeCount: number; readonly blockSize: 128 | 16; readonly railLimit: number;
}
export interface MetaSoundNodeUpdateDiff {
  readonly id: string; readonly typeChanged: boolean;
  readonly changedParams: readonly string[]; readonly next: MetaSoundNodeSpec;
}
export interface MetaSoundGraphDiff {
  readonly addedNodes: readonly MetaSoundNodeSpec[];
  readonly removedNodeIds: readonly string[];
  readonly updatedNodes: readonly MetaSoundNodeUpdateDiff[];
  readonly unchangedNodeIds: readonly string[];
  readonly addedEdges: readonly MetaSoundEdgeSpec[];
  readonly removedEdges: readonly MetaSoundEdgeSpec[];
  readonly outputChanged: boolean; readonly topologyChanged: boolean; readonly hasChanges: boolean;
}
export interface MetaSoundHotSwapOptions { readonly keepState?: boolean; }
export interface MetaSoundHotSwapResult {
  readonly diff: MetaSoundGraphDiff;
  readonly preservedNodeIds: readonly string[]; readonly resetNodeIds: readonly string[];
  readonly hasCycles: boolean; readonly blockSize: 128 | 16;
}
export interface MetaSoundNodeStateSnapshot {
  readonly id: string; readonly type: MetaSoundNodeType;
  readonly envStage?: number; readonly envLevel?: number; readonly oscPhase?: number;
  readonly fdnEnergy?: number; readonly delayEnergy?: number;
}
export interface MetaSoundWorkletDescriptor {
  readonly processorName: string; readonly processorSource: string;
  readonly sampleRate: number; readonly blockSize: 128 | 16;
  readonly hasCycles: boolean; readonly nodeCount: number; readonly edgeCount: number;
}

const NODE_TYPE_SET = new Set<string>(METASOUNDS_SUPPORTED_NODE_TYPES);
const FDN_BASE_PRIMES = [557, 683, 821, 991, 1187, 1423, 1699, 2029] as const;

const assertFinite = (v: number, label: string): void => {
  if (typeof v !== "number" || !Number.isFinite(v)) throw new RangeError(`${label} must be finite (got ${String(v)}).`);
};
const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);
const railClamp = (v: number, limit: number): number => (!Number.isFinite(v) ? 0 : v > limit ? limit : v < -limit ? -limit : v);

function numParam(p: Readonly<Record<string, MetaSoundParamValue>> | undefined, key: string, fallback: number): number {
  const raw = p?.[key];
  if (raw === undefined) return fallback;
  if (typeof raw !== "number" || !Number.isFinite(raw)) throw new RangeError(`Param "${key}" must be finite.`);
  return raw;
}
const strParam = (p: Readonly<Record<string, MetaSoundParamValue>> | undefined, key: string, fb: string): string =>
  typeof p?.[key] === "string" ? (p[key] as string) : fb;
const boolParam = (p: Readonly<Record<string, MetaSoundParamValue>> | undefined, key: string, fb: boolean): boolean =>
  typeof p?.[key] === "boolean" ? (p[key] as boolean) : fb;

function paramsEqual(a: MetaSoundParamValue | undefined, b: MetaSoundParamValue | undefined): boolean {
  if (a === b) return true;
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((v, i) => v === b[i]);
  }
  return false;
}
const edgeKey = (e: MetaSoundEdgeSpec): string => `${e.from}->${e.to}@${e.inputPort ?? "in"}:${e.gain ?? 1}`;

/* --- 1. Declarative Functional Graph Diffing --- */

export function diffAudioGraph(prevPatch: MetaSoundGraphPatch, nextPatch: MetaSoundGraphPatch): MetaSoundGraphDiff {
  const prevMap = new Map(prevPatch.nodes.map((n) => [n.id, n] as const));
  const nextMap = new Map(nextPatch.nodes.map((n) => [n.id, n] as const));
  const addedNodes: MetaSoundNodeSpec[] = [], removedNodeIds: string[] = [];
  const updatedNodes: MetaSoundNodeUpdateDiff[] = [], unchangedNodeIds: string[] = [];

  for (const [id] of prevMap) if (!nextMap.has(id)) removedNodeIds.push(id);
  for (const [id, nextNode] of nextMap) {
    const prevNode = prevMap.get(id);
    if (!prevNode) { addedNodes.push(nextNode); continue; }
    const typeChanged = prevNode.type !== nextNode.type;
    const prevP = prevNode.params ?? {}, nextP = nextNode.params ?? {};
    const changedParams: string[] = [];
    for (const k of new Set([...Object.keys(prevP), ...Object.keys(nextP)])) {
      if (!paramsEqual(prevP[k], nextP[k])) changedParams.push(k);
    }
    if (typeChanged || changedParams.length > 0) updatedNodes.push({ id, typeChanged, changedParams, next: nextNode });
    else unchangedNodeIds.push(id);
  }

  const prevE = new Map(prevPatch.edges.map((e) => [edgeKey(e), e] as const));
  const nextE = new Map(nextPatch.edges.map((e) => [edgeKey(e), e] as const));
  const addedEdges: MetaSoundEdgeSpec[] = [], removedEdges: MetaSoundEdgeSpec[] = [];
  for (const [k, e] of nextE) if (!prevE.has(k)) addedEdges.push(e);
  for (const [k, e] of prevE) if (!nextE.has(k)) removedEdges.push(e);

  const outputChanged = prevPatch.outputNodeId !== nextPatch.outputNodeId;
  const topologyChanged =
    addedNodes.length > 0 || removedNodeIds.length > 0 || addedEdges.length > 0 || removedEdges.length > 0 ||
    outputChanged || updatedNodes.some((u) => u.typeChanged);
  return { addedNodes, removedNodeIds, updatedNodes, unchangedNodeIds, addedEdges, removedEdges, outputChanged, topologyChanged, hasChanges: topologyChanged || updatedNodes.length > 0 };
}

/* --- 2. Topological Graph Compiler & Tarjan SCC Cycle Detector --- */

export function compileMetaSoundGraph(patch: MetaSoundGraphPatch): CompiledMetaSoundGraph {
  if (!patch || !Array.isArray(patch.nodes) || patch.nodes.length === 0) {
    throw new RangeError("MetaSoundGraphPatch must contain at least one node.");
  }
  const sampleRate = patch.sampleRate ?? METASOUNDS_DEFAULT_SAMPLE_RATE;
  assertFinite(sampleRate, "sampleRate");
  if (sampleRate < 8000 || sampleRate > 384000) throw new RangeError(`sampleRate (${sampleRate}) must be in [8000, 384000].`);

  const nodeIdToIndex = new Map<string, number>();
  const nodes: MetaSoundNodeSpec[] = [];
  for (let i = 0; i < patch.nodes.length; i++) {
    const n = patch.nodes[i]!;
    if (!n.id || typeof n.id !== "string" || !n.id.trim()) throw new RangeError(`Node[${i}] needs a non-empty id.`);
    if (nodeIdToIndex.has(n.id)) throw new RangeError(`Duplicate MetaSound node id "${n.id}".`);
    if (!NODE_TYPE_SET.has(n.type)) throw new RangeError(`Unknown MetaSound node type "${String(n.type)}".`);
    if (n.params) {
      for (const [k, v] of Object.entries(n.params)) {
        if (typeof v === "number" && !Number.isFinite(v)) throw new RangeError(`Node "${n.id}" param "${k}" must be finite.`);
      }
    }
    nodeIdToIndex.set(n.id, i);
    nodes.push({ id: n.id, type: n.type, params: n.params ? { ...n.params } : undefined });
  }

  const outputNodeIndex = nodeIdToIndex.get(patch.outputNodeId);
  if (outputNodeIndex === undefined) throw new RangeError(`outputNodeId "${patch.outputNodeId}" not found.`);

  const nCount = nodes.length;
  const adj: number[][] = Array.from({ length: nCount }, () => []);
  const rawEdges: { fromIdx: number; toIdx: number; edge: MetaSoundEdgeSpec }[] = [];
  for (const e of patch.edges ?? []) {
    const fromIdx = nodeIdToIndex.get(e.from), toIdx = nodeIdToIndex.get(e.to);
    if (fromIdx === undefined) throw new RangeError(`Edge references unknown source "${e.from}".`);
    if (toIdx === undefined) throw new RangeError(`Edge references unknown target "${e.to}".`);
    assertFinite(e.gain ?? 1, `edge(${e.from}->${e.to}).gain`);
    adj[fromIdx]!.push(toIdx);
    rawEdges.push({ fromIdx, toIdx, edge: e });
  }

  // Tarjan SCC detection
  let time = 0;
  const disc = new Int32Array(nCount).fill(-1), low = new Int32Array(nCount);
  const onStack = new Uint8Array(nCount), inCycle = new Uint8Array(nCount);
  const stack: number[] = [];
  const dfs = (u: number): void => {
    disc[u] = low[u] = time++;
    stack.push(u); onStack[u] = 1;
    for (const v of adj[u]!) {
      if (v === u) inCycle[u] = 1;
      if (disc[v] === -1) { dfs(v); low[u] = Math.min(low[u]!, low[v]!); }
      else if (onStack[v]) low[u] = Math.min(low[u]!, disc[v]!);
    }
    if (low[u] === disc[u]) {
      const comp: number[] = [];
      while (stack.length > 0) { const w = stack.pop()!; onStack[w] = 0; comp.push(w); if (w === u) break; }
      if (comp.length > 1) for (const idx of comp) inCycle[idx] = 1;
    }
  };
  for (let i = 0; i < nCount; i++) if (disc[i] === -1) dfs(i);

  const cycleNodeIds: string[] = [];
  for (let i = 0; i < nCount; i++) if (inCycle[i]) cycleNodeIds.push(nodes[i]!.id);
  const hasCycles = cycleNodeIds.length > 0;

  // Deterministic topological order with cycle-breaking fallback
  const inDeg = new Int32Array(nCount);
  for (const r of rawEdges) if (r.fromIdx !== r.toIdx) inDeg[r.toIdx]! += 1;
  const queue: number[] = [], order: number[] = [];
  const placed = new Uint8Array(nCount);
  for (let i = 0; i < nCount; i++) if (inDeg[i] === 0) queue.push(i);
  const drain = (): void => {
    while (queue.length > 0) {
      const u = queue.shift()!;
      if (placed[u]) continue;
      placed[u] = 1; order.push(u);
      for (const v of adj[u]!) if (!placed[v] && --inDeg[v]! <= 0) queue.push(v);
    }
  };
  drain();
  while (order.length < nCount) {
    let pick = -1;
    for (let i = 0; i < nCount; i++) if (!placed[i] && nodes[i]!.type !== "delay") { pick = i; break; }
    if (pick === -1) for (let i = 0; i < nCount; i++) if (!placed[i]) { pick = i; break; }
    queue.push(pick); drain();
  }

  const orderPos = new Int32Array(nCount);
  for (let i = 0; i < order.length; i++) orderPos[order[i]!] = i;

  const incomingEdges: CompiledMetaSoundEdge[][] = Array.from({ length: nCount }, () => []);
  const compiledEdges: CompiledMetaSoundEdge[] = [];
  let feedbackEdgeCount = 0;
  for (const r of rawEdges) {
    const isFeedback = orderPos[r.fromIdx]! >= orderPos[r.toIdx]!;
    if (isFeedback) feedbackEdgeCount += 1;
    const ce: CompiledMetaSoundEdge = {
      fromIndex: r.fromIdx, toIndex: r.toIdx, fromId: r.edge.from, toId: r.edge.to,
      inputPort: r.edge.inputPort ?? "in", gain: r.edge.gain ?? 1, isFeedback
    };
    compiledEdges.push(ce);
    incomingEdges[r.toIdx]!.push(ce);
  }

  return {
    sampleRate, nodes, nodeIdToIndex, executionOrder: order, outputNodeIndex, outputNodeId: patch.outputNodeId,
    edges: compiledEdges, incomingEdges, hasCycles, cycleNodeIds, feedbackEdgeCount,
    blockSize: hasCycles ? METASOUNDS_CYCLE_SUBBLOCK_SIZE : METASOUNDS_ACYCLIC_BLOCK_SIZE,
    railLimit: METASOUNDS_RAIL_LIMIT
  };
}

/* --- 3. Preallocated Node Runtime State & Biquad Coefficients --- */

interface NodeRuntimeState {
  readonly id: string; readonly type: MetaSoundNodeType;
  params: Record<string, MetaSoundParamValue>;
  oscPhase: number; noiseSeed: number; pinkB0: number; pinkB1: number; pinkB2: number;
  bqZ1: number; bqZ2: number;
  envStage: number; envLevel: number; envGate: boolean;
  delayBuf: Float32Array | null; delayWriteIdx: number;
  fdnLines: Float32Array[] | null; fdnIndices: Int32Array | null; fdnLpState: Float32Array | null;
}

function createNodeState(spec: MetaSoundNodeSpec, sr: number): NodeRuntimeState {
  const p: Record<string, MetaSoundParamValue> = spec.params ? { ...spec.params } : {};
  const delayBuf = spec.type === "delay"
    ? new Float32Array(Math.max(64, Math.ceil((clamp(numParam(p, "maxDelayMs", 1000), 1, 10000) * sr) / 1000) + 4))
    : null;
  const fdnLines = spec.type === "fdnReverb"
    ? FDN_BASE_PRIMES.map((pr) => new Float32Array(Math.max(32, Math.round(pr * clamp(numParam(p, "roomScale", 1), 0.25, 3) * (sr / 48000)))))
    : null;
  const gate = boolParam(p, "gate", true);
  return {
    id: spec.id, type: spec.type, params: p,
    oscPhase: numParam(p, "phase", 0),
    noiseSeed: (Math.floor(numParam(p, "seed", 2463534242)) >>> 0) || 1,
    pinkB0: 0, pinkB1: 0, pinkB2: 0, bqZ1: 0, bqZ2: 0,
    envStage: gate ? 1 : 0, envLevel: 0, envGate: gate,
    delayBuf, delayWriteIdx: 0,
    fdnLines, fdnIndices: fdnLines ? new Int32Array(8) : null, fdnLpState: fdnLines ? new Float32Array(8) : null
  };
}

function biquadCoeffs(type: string, freq: number, q: number, gainDb: number, sr: number): [number, number, number, number, number] {
  const w0 = (2 * Math.PI * clamp(freq, 15, sr * 0.48)) / sr;
  const cw = Math.cos(w0), alpha = Math.sin(w0) / (2 * clamp(q, 0.1, 24));
  const A = Math.pow(10, clamp(gainDb, -24, 24) / 40);
  let b0 = (1 - cw) * 0.5, b1 = 1 - cw, b2 = b0, a0 = 1 + alpha, a1 = -2 * cw, a2 = 1 - alpha;
  if (type === "highpass") { b0 = (1 + cw) * 0.5; b1 = -(1 + cw); b2 = b0; }
  else if (type === "bandpass") { b0 = alpha; b1 = 0; b2 = -alpha; }
  else if (type === "notch") { b0 = 1; b1 = -2 * cw; b2 = 1; }
  else if (type === "lowshelf") {
    const beta = 2 * Math.sqrt(A) * alpha;
    b0 = A * (A + 1 - (A - 1) * cw + beta); b1 = 2 * A * (A - 1 - (A + 1) * cw); b2 = A * (A + 1 - (A - 1) * cw - beta);
    a0 = A + 1 + (A - 1) * cw + beta; a1 = -2 * (A - 1 + (A + 1) * cw); a2 = A + 1 + (A - 1) * cw - beta;
  } else if (type === "highshelf") {
    const beta = 2 * Math.sqrt(A) * alpha;
    b0 = A * (A + 1 + (A - 1) * cw + beta); b1 = -2 * A * (A - 1 + (A + 1) * cw); b2 = A * (A + 1 + (A - 1) * cw - beta);
    a0 = A + 1 - (A - 1) * cw + beta; a1 = 2 * (A - 1 - (A + 1) * cw); a2 = A + 1 - (A - 1) * cw - beta;
  }
  const inv = 1 / a0;
  return [b0 * inv, b1 * inv, b2 * inv, a1 * inv, a2 * inv];
}

/* --- 4. MetaSoundsAudioGraph Runtime Class --- */

export class MetaSoundsAudioGraph {
  private patch: MetaSoundGraphPatch;
  private compiled: CompiledMetaSoundGraph;
  private states: NodeRuntimeState[] = [];
  private poolCapNodes = 0;
  private readonly poolStride = METASOUNDS_ACYCLIC_BLOCK_SIZE;
  private nodeBufferPool = new Float32Array(0);
  private feedbackBufferPool = new Float32Array(0);
  private readonly inScratch = new Float32Array(METASOUNDS_ACYCLIC_BLOCK_SIZE);
  private readonly modScratch = new Float32Array(METASOUNDS_ACYCLIC_BLOCK_SIZE);
  private readonly gateScratch = new Float32Array(METASOUNDS_ACYCLIC_BLOCK_SIZE);
  private readonly fdnTapScratch = new Float32Array(8);
  private poolAllocationCount = 0;

  constructor(patch: MetaSoundGraphPatch) {
    this.patch = patch;
    this.compiled = compileMetaSoundGraph(patch);
    this.rebuildStates(null, false);
  }

  getCompiledInfo(): CompiledMetaSoundGraph { return this.compiled; }
  getPoolAllocationCount(): number { return this.poolAllocationCount; }
  getBufferPoolRef(): Float32Array { return this.nodeBufferPool; }
  getWorkletDescriptor(): MetaSoundWorkletDescriptor {
    return {
      processorName: METASOUNDS_WORKLET_PROCESSOR_NAME, processorSource: METASOUNDS_WORKLET_PROCESSOR_SOURCE,
      sampleRate: this.compiled.sampleRate, blockSize: this.compiled.blockSize,
      hasCycles: this.compiled.hasCycles, nodeCount: this.compiled.nodes.length, edgeCount: this.compiled.edges.length
    };
  }

  private rebuildStates(prevById: Map<string, NodeRuntimeState> | null, keepState: boolean): { preserved: string[]; reset: string[] } {
    const nCount = this.compiled.nodes.length;
    if (nCount > this.poolCapNodes) {
      this.poolCapNodes = nCount;
      this.nodeBufferPool = new Float32Array(nCount * this.poolStride);
      this.feedbackBufferPool = new Float32Array(nCount * this.poolStride);
      this.poolAllocationCount += 1;
    } else if (!keepState) {
      this.nodeBufferPool.fill(0); this.feedbackBufferPool.fill(0);
    }

    const preserved: string[] = [], reset: string[] = [], nextStates: NodeRuntimeState[] = [];
    for (const node of this.compiled.nodes) {
      const prev = keepState ? prevById?.get(node.id) : undefined;
      if (prev && prev.type === node.type) {
        prev.params = node.params ? { ...node.params } : {};
        if (node.type === "env" && node.params && "gate" in node.params) {
          const g = boolParam(node.params, "gate", prev.envGate);
          if (g && !prev.envGate) prev.envStage = 1;
          else if (!g && prev.envGate && prev.envStage !== 0) prev.envStage = 4;
          prev.envGate = g;
        }
        nextStates.push(prev); preserved.push(node.id);
      } else {
        nextStates.push(createNodeState(node, this.compiled.sampleRate)); reset.push(node.id);
      }
    }
    this.states = nextStates;
    return { preserved, reset };
  }

  hotSwap(nextPatch: MetaSoundGraphPatch, options: MetaSoundHotSwapOptions = {}): MetaSoundHotSwapResult {
    const keepState = options.keepState ?? true;
    const diff = diffAudioGraph(this.patch, nextPatch);
    const nextCompiled = compileMetaSoundGraph(nextPatch);
    const prevById = new Map(this.states.map((s) => [s.id, s] as const));
    const savedFb = keepState
      ? new Map(this.compiled.nodes.map((n, idx) => [n.id, this.feedbackBufferPool.slice(idx * this.poolStride, idx * this.poolStride + METASOUNDS_CYCLE_SUBBLOCK_SIZE)] as const))
      : null;

    this.patch = nextPatch;
    this.compiled = nextCompiled;
    const { preserved, reset } = this.rebuildStates(prevById, keepState);
    if (keepState && savedFb) {
      this.feedbackBufferPool.fill(0);
      for (const n of nextCompiled.nodes) {
        const fb = savedFb.get(n.id), idx = nextCompiled.nodeIdToIndex.get(n.id);
        if (fb && idx !== undefined) this.feedbackBufferPool.set(fb, idx * this.poolStride);
      }
    }
    return { diff, preservedNodeIds: preserved, resetNodeIds: reset, hasCycles: this.compiled.hasCycles, blockSize: this.compiled.blockSize };
  }

  setParam(nodeId: string, key: string, value: MetaSoundParamValue): void {
    const idx = this.compiled.nodeIdToIndex.get(nodeId);
    if (idx === undefined) throw new RangeError(`Unknown MetaSound node "${nodeId}".`);
    if (typeof value === "number" && !Number.isFinite(value)) throw new RangeError(`Param "${key}" must be finite.`);
    this.states[idx]!.params[key] = value;
    if (this.states[idx]!.type === "env" && key === "gate" && typeof value === "boolean") this.triggerGate(nodeId, value);
  }

  triggerGate(nodeId: string, open: boolean): void {
    const idx = this.compiled.nodeIdToIndex.get(nodeId);
    if (idx === undefined) throw new RangeError(`Unknown MetaSound node "${nodeId}".`);
    const st = this.states[idx]!;
    if (st.type !== "env") throw new RangeError(`Node "${nodeId}" is not an "env" node.`);
    st.envGate = open; st.params.gate = open;
    if (open) st.envStage = 1;
    else if (st.envStage !== 0) st.envStage = 4;
  }

  reset(): void { this.rebuildStates(null, false); }

  getNodeStateSnapshot(nodeId: string): MetaSoundNodeStateSnapshot {
    const idx = this.compiled.nodeIdToIndex.get(nodeId);
    if (idx === undefined) throw new RangeError(`Unknown MetaSound node "${nodeId}".`);
    const st = this.states[idx]!;
    const sumSq = (arr: Float32Array): number => { let e = 0; for (let i = 0; i < arr.length; i++) e += arr[i]! * arr[i]!; return e; };
    const fdnEnergy = st.fdnLines ? st.fdnLines.reduce((a, l) => a + sumSq(l), 0) : undefined;
    const delayEnergy = st.delayBuf ? sumSq(st.delayBuf) : undefined;
    return {
      id: st.id, type: st.type,
      ...(st.type === "env" ? { envStage: st.envStage, envLevel: st.envLevel } : {}),
      ...(st.type === "osc" ? { oscPhase: st.oscPhase } : {}),
      ...(fdnEnergy !== undefined ? { fdnEnergy } : {}),
      ...(delayEnergy !== undefined ? { delayEnergy } : {})
    };
  }

  renderBlock(output?: Float32Array, frameCount = METASOUNDS_ACYCLIC_BLOCK_SIZE): Float32Array {
    if (!Number.isInteger(frameCount) || frameCount < 1) throw new RangeError(`frameCount must be a positive integer.`);
    const target = output ?? new Float32Array(frameCount);
    if (target.length < frameCount) throw new RangeError("output Float32Array shorter than frameCount.");
    const subSize = this.compiled.blockSize;
    for (let off = 0; off < frameCount; off += subSize) {
      const chunk = Math.min(subSize, frameCount - off);
      this.evaluateSubBlock(chunk);
      const outBase = this.compiled.outputNodeIndex * this.poolStride;
      for (let i = 0; i < chunk; i++) target[off + i] = this.nodeBufferPool[outBase + i]!;
    }
    return target;
  }

  private evaluateSubBlock(frames: number): void {
    const sr = this.compiled.sampleRate, stride = this.poolStride, rail = this.compiled.railLimit, cyclic = this.compiled.hasCycles;
    for (let oi = 0; oi < this.compiled.executionOrder.length; oi++) {
      const ni = this.compiled.executionOrder[oi]!;
      const st = this.states[ni]!, incoming = this.compiled.incomingEdges[ni]!, outBase = ni * stride;
      let hasIn = false, hasMod = false, hasGate = false;
      for (let i = 0; i < frames; i++) { this.inScratch[i] = 0; this.modScratch[i] = 0; this.gateScratch[i] = 0; }
      const mixGains = st.type === "mix" && Array.isArray(st.params.gains) ? (st.params.gains as readonly number[]) : null;
      for (let ei = 0; ei < incoming.length; ei++) {
        const edge = incoming[ei]!, pool = edge.isFeedback ? this.feedbackBufferPool : this.nodeBufferPool;
        const sb = edge.fromIndex * stride, g = edge.gain * (mixGains?.[ei] ?? 1);
        if (edge.inputPort === "mod") { hasMod = true; for (let i = 0; i < frames; i++) this.modScratch[i]! += pool[sb + i]! * g; }
        else if (edge.inputPort === "gate") { hasGate = true; for (let i = 0; i < frames; i++) this.gateScratch[i]! += pool[sb + i]! * g; }
        else { hasIn = true; for (let i = 0; i < frames; i++) this.inScratch[i]! += pool[sb + i]! * g; }
      }
      this.runKernel(st, frames, sr, outBase, hasIn, hasMod, hasGate, incoming.length);
      for (let i = 0; i < frames; i++) {
        const v = this.nodeBufferPool[outBase + i]!;
        const safe = cyclic ? railClamp(v, rail) : Number.isFinite(v) ? v : 0;
        this.nodeBufferPool[outBase + i] = safe;
        if (cyclic) this.feedbackBufferPool[outBase + i] = safe;
      }
    }
  }

  private runKernel(st: NodeRuntimeState, frames: number, sr: number, outBase: number, hasIn: boolean, hasMod: boolean, hasGate: boolean, inCount: number): void {
    const out = this.nodeBufferPool, p = st.params;
    switch (st.type) {
      case "osc": {
        const baseF = clamp(numParam(p, "frequency", 220), 0.01, sr * 0.48) * Math.pow(2, numParam(p, "detune", 0) / 1200);
        const gain = numParam(p, "gain", 1), fm = numParam(p, "fmDepth", 100), wf = strParam(p, "waveform", "sine");
        let ph = st.oscPhase;
        const twoPi = 2 * Math.PI;
        for (let i = 0; i < frames; i++) {
          const f = clamp(baseF + (hasMod ? this.modScratch[i]! * fm : 0), 0.01, sr * 0.48);
          const np = ((ph % twoPi) + twoPi) % twoPi;
          let s: number;
          if (wf === "saw") s = np / Math.PI - 1;
          else if (wf === "square") s = np < Math.PI ? 1 : -1;
          else if (wf === "triangle") { const t = np / twoPi; s = t < 0.25 ? 4 * t : t < 0.75 ? 2 - 4 * t : 4 * t - 4; }
          else s = Math.sin(np);
          out[outBase + i] = s * gain;
          ph += (twoPi * f) / sr;
        }
        st.oscPhase = ph % twoPi;
        break;
      }
      case "noise": {
        const pink = strParam(p, "color", "white") === "pink", gain = numParam(p, "gain", 0.5);
        let seed = st.noiseSeed, b0 = st.pinkB0, b1 = st.pinkB1, b2 = st.pinkB2;
        for (let i = 0; i < frames; i++) {
          seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5;
          const w = ((seed >>> 0) / 2147483648) - 1;
          if (pink) {
            b0 = 0.99765 * b0 + w * 0.099046; b1 = 0.963 * b1 + w * 0.2965164; b2 = 0.57 * b2 + w * 1.0526913;
            out[outBase + i] = (b0 + b1 + b2 + w * 0.1848) * 0.22 * gain;
          } else out[outBase + i] = w * gain;
        }
        st.noiseSeed = seed || 1; st.pinkB0 = b0; st.pinkB1 = b1; st.pinkB2 = b2;
        break;
      }
      case "biquad": {
        const [b0, b1, b2, a1, a2] = biquadCoeffs(strParam(p, "filterType", "lowpass"), numParam(p, "frequency", 1200), numParam(p, "q", 0.7071), numParam(p, "gainDb", 0), sr);
        let z1 = st.bqZ1, z2 = st.bqZ2;
        for (let i = 0; i < frames; i++) {
          const x = this.inScratch[i]!, y = b0 * x + z1;
          z1 = b1 * x - a1 * y + z2; z2 = b2 * x - a2 * y; out[outBase + i] = y;
        }
        st.bqZ1 = Number.isFinite(z1) ? z1 : 0; st.bqZ2 = Number.isFinite(z2) ? z2 : 0;
        break;
      }
      case "env": {
        const atk = 1 / (Math.max(0.0005, numParam(p, "attack", 0.01)) * sr);
        const sus = clamp(numParam(p, "sustain", 0.7), 0, 1);
        const dec = (1 - sus) / (Math.max(0.0005, numParam(p, "decay", 0.1)) * sr);
        const rel = Math.max(sus, 0.001) / (Math.max(0.0005, numParam(p, "release", 0.2)) * sr);
        let stage = st.envStage, lv = st.envLevel, gate = st.envGate;
        for (let i = 0; i < frames; i++) {
          if (hasGate) { const gh = this.gateScratch[i]! > 0.5; if (gh && !gate) stage = 1; else if (!gh && gate && stage !== 0) stage = 4; gate = gh; }
          if (stage === 1) { lv += atk; if (lv >= 1) { lv = 1; stage = 2; } }
          else if (stage === 2) { lv -= dec; if (lv <= sus) { lv = sus; stage = 3; } }
          else if (stage === 3) lv = sus;
          else if (stage === 4) { lv -= rel; if (lv <= 0) { lv = 0; stage = 0; } }
          out[outBase + i] = hasIn ? this.inScratch[i]! * lv : lv;
        }
        st.envStage = stage; st.envLevel = lv; st.envGate = gate;
        break;
      }
      case "delay": {
        const buf = st.delayBuf!, len = buf.length;
        const dSamp = clamp((clamp(numParam(p, "delayMs", 120), 0.1, (len - 2) * (1000 / sr)) * sr) / 1000, 1, len - 2);
        const fb = clamp(numParam(p, "feedback", 0), -0.99, 0.99), mix = clamp(numParam(p, "mix", 1), 0, 1);
        let w = st.delayWriteIdx;
        for (let i = 0; i < frames; i++) {
          const rp = (w - dSamp + len) % len, i0 = Math.floor(rp), f = rp - i0;
          const del = buf[i0]! * (1 - f) + buf[(i0 + 1) % len]! * f, dry = this.inScratch[i]!;
          buf[w] = railClamp(dry + del * fb, METASOUNDS_RAIL_LIMIT);
          w = (w + 1) % len; out[outBase + i] = dry * (1 - mix) + del * mix;
        }
        st.delayWriteIdx = w;
        break;
      }
      case "gain": {
        const g = numParam(p, "gain", 1), bias = numParam(p, "bias", 0);
        for (let i = 0; i < frames; i++) out[outBase + i] = this.inScratch[i]! * g * (hasMod ? this.modScratch[i]! : 1) + bias;
        break;
      }
      case "mix": {
        const sc = boolParam(p, "normalize", false) && inCount > 1 ? 1 / inCount : 1;
        for (let i = 0; i < frames; i++) out[outBase + i] = this.inScratch[i]! * sc;
        break;
      }
      case "fdnReverb": {
        const lines = st.fdnLines!, idxs = st.fdnIndices!, lp = st.fdnLpState!, taps = this.fdnTapScratch;
        const rt60 = clamp(numParam(p, "rt60", 1.8), 0.1, 15), damp = clamp(numParam(p, "dampingHz", 4500), 200, sr * 0.45);
        const wet = clamp(numParam(p, "wet", 0.35), 0, 1), dry = clamp(numParam(p, "dry", 1 - wet), 0, 1);
        const lpC = clamp(1 - Math.exp((-2 * Math.PI * damp) / sr), 0.01, 0.999);
        for (let i = 0; i < frames; i++) {
          const x = this.inScratch[i]!;
          let sum = 0;
          for (let c = 0; c < 8; c++) {
            const line = lines[c]!, ptr = idxs[c]!;
            const g = Math.min(0.998, Math.pow(10, (-3 * line.length) / (rt60 * sr)));
            lp[c] = lp[c]! + lpC * (line[ptr]! - lp[c]!);
            taps[c] = lp[c]! * g; sum += taps[c]!;
          }
          const mean = sum * 0.25, inj = x * 0.35355339;
          let wetS = 0;
          for (let c = 0; c < 8; c++) {
            const line = lines[c]!, ptr = idxs[c]!;
            line[ptr] = railClamp(taps[c]! - mean + inj, METASOUNDS_RAIL_LIMIT);
            idxs[c] = (ptr + 1) % line.length;
            wetS += (c & 1 ? -1 : 1) * taps[c]!;
          }
          out[outBase + i] = x * dry + wetS * 0.35355339 * wet;
        }
        break;
      }
      case "wavefold": {
        const drive = clamp(numParam(p, "drive", 2.5), 0.1, 32), sym = clamp(numParam(p, "symmetry", 0), -1, 1), mix = clamp(numParam(p, "mix", 1), 0, 1);
        for (let i = 0; i < frames; i++) {
          const x = this.inScratch[i]!;
          out[outBase + i] = x * (1 - mix) + Math.sin((x * drive + sym) * Math.PI * 0.5) * mix;
        }
        break;
      }
    }
  }
}

export function renderAudioGraphBlock(
  graphOrPatch: MetaSoundsAudioGraph | MetaSoundGraphPatch,
  outputOrFrameCount?: Float32Array | number
): Float32Array {
  const g = graphOrPatch instanceof MetaSoundsAudioGraph ? graphOrPatch : new MetaSoundsAudioGraph(graphOrPatch);
  return outputOrFrameCount instanceof Float32Array
    ? g.renderBlock(outputOrFrameCount, outputOrFrameCount.length)
    : g.renderBlock(undefined, outputOrFrameCount ?? METASOUNDS_ACYCLIC_BLOCK_SIZE);
}

/* --- 5. Single-Worklet AudioWorkletProcessor Source (all 9 DSP nodes) --- */

export const METASOUNDS_WORKLET_PROCESSOR_SOURCE = `
class AuraMetaSoundsProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super();
    this.railLimit = ${METASOUNDS_RAIL_LIMIT};
    this.nodes = []; this.edges = []; this.order = []; this.outputIndex = 0;
    this.hasCycles = false; this.subBlockSize = ${METASOUNDS_ACYCLIC_BLOCK_SIZE};
    this.pool = new Float32Array(0); this.fbPool = new Float32Array(0);
    this.inBuf = new Float32Array(${METASOUNDS_ACYCLIC_BLOCK_SIZE});
    this.states = [];
    if (options && options.processorOptions && options.processorOptions.patch) this._loadPatch(options.processorOptions.patch, false);
    this.port.onmessage = (ev) => {
      const m = ev.data || {};
      if (m.type === "load-patch") this._loadPatch(m.patch, false);
      else if (m.type === "hot-swap") this._loadPatch(m.patch, m.keepState !== false);
      else if (m.type === "set-param") { const s = this.states.find((x) => x.id === m.nodeId); if (s) s.params[m.key] = m.value; }
      else if (m.type === "trigger-gate") { const s = this.states.find((x) => x.id === m.nodeId); if (s && s.type === "env") { s.envGate = !!m.open; s.envStage = m.open ? 1 : 4; } }
    };
  }
  _rail(v) { return !Number.isFinite(v) ? 0 : v > this.railLimit ? this.railLimit : v < -this.railLimit ? -this.railLimit : v; }
  _loadPatch(patch, keepState) {
    const prev = new Map(this.states.map((s) => [s.id, s]));
    this.nodes = patch.nodes || [];
    const idx = new Map(this.nodes.map((n, i) => [n.id, i]));
    this.outputIndex = idx.get(patch.outputNodeId) || 0;
    this.edges = (patch.edges || []).map((e) => {
      const from = idx.get(e.from) || 0, to = idx.get(e.to) || 0;
      return { from, to, gain: e.gain == null ? 1 : e.gain, isFeedback: from >= to };
    });
    const n = this.nodes.length;
    this.order = Array.from({ length: n }, (_, i) => i);
    this.hasCycles = this.edges.some((e) => e.isFeedback);
    this.subBlockSize = this.hasCycles ? ${METASOUNDS_CYCLE_SUBBLOCK_SIZE} : ${METASOUNDS_ACYCLIC_BLOCK_SIZE};
    if (this.pool.length < n * 128) { this.pool = new Float32Array(n * 128); this.fbPool = new Float32Array(n * 128); }
    this.states = this.nodes.map((node) => {
      const old = keepState ? prev.get(node.id) : null;
      if (old && old.type === node.type) { old.params = Object.assign({}, node.params); return old; }
      return {
        id: node.id, type: node.type, params: Object.assign({}, node.params),
        phase: 0, seed: 2463534242, z1: 0, z2: 0, envStage: 1, envLevel: 0, envGate: true,
        delayBuf: node.type === "delay" ? new Float32Array(Math.ceil(sampleRate)) : null, delayPtr: 0,
        fdn: node.type === "fdnReverb" ? [557,683,821,991,1187,1423,1699,2029].map((l) => new Float32Array(l)) : null,
        fdnPtr: new Int32Array(8), fdnLp: new Float32Array(8)
      };
    });
  }
  process(_inputs, outputs) {
    const outCh = outputs[0] && outputs[0][0];
    if (!outCh || this.nodes.length === 0) return true;
    for (let off = 0; off < outCh.length; off += this.subBlockSize) {
      const len = Math.min(this.subBlockSize, outCh.length - off);
      for (let oi = 0; oi < this.order.length; oi++) {
        const ni = this.order[oi], st = this.states[ni], base = ni * 128;
        this.inBuf.fill(0, 0, len);
        let inCount = 0;
        for (let ei = 0; ei < this.edges.length; ei++) {
          const e = this.edges[ei]; if (e.to !== ni) continue; inCount++;
          const src = e.isFeedback ? this.fbPool : this.pool, sb = e.from * 128;
          for (let i = 0; i < len; i++) this.inBuf[i] += src[sb + i] * e.gain;
        }
        for (let i = 0; i < len; i++) {
          let y = this.inBuf[i];
          if (st.type === "osc") {
            const f = st.params.frequency || 220;
            y = Math.sin(st.phase) * (st.params.gain == null ? 1 : st.params.gain);
            st.phase = (st.phase + (2 * Math.PI * f) / sampleRate) % (2 * Math.PI);
          } else if (st.type === "noise") {
            st.seed ^= st.seed << 13; st.seed ^= st.seed >>> 17; st.seed ^= st.seed << 5;
            y = (((st.seed >>> 0) / 2147483648) - 1) * (st.params.gain == null ? 0.5 : st.params.gain);
          } else if (st.type === "biquad") {
            const w0 = (2 * Math.PI * Math.min(sampleRate * 0.45, Math.max(20, st.params.frequency || 1200))) / sampleRate;
            const cw = Math.cos(w0), al = Math.sin(w0) / (2 * Math.max(0.1, st.params.q || 0.7071)), inv = 1 / (1 + al);
            const b0 = ((1 - cw) * 0.5) * inv, b1 = (1 - cw) * inv, a1 = (-2 * cw) * inv, a2 = (1 - al) * inv;
            const x = y; y = b0 * x + st.z1; st.z1 = b1 * x - a1 * y + st.z2; st.z2 = b0 * x - a2 * y;
          } else if (st.type === "env") {
            const sus = st.params.sustain == null ? 0.7 : st.params.sustain;
            if (st.envStage === 1) { st.envLevel += 1 / (Math.max(0.001, st.params.attack || 0.01) * sampleRate); if (st.envLevel >= 1) { st.envLevel = 1; st.envStage = 2; } }
            else if (st.envStage === 2) { st.envLevel -= (1 - sus) / (Math.max(0.001, st.params.decay || 0.1) * sampleRate); if (st.envLevel <= sus) { st.envLevel = sus; st.envStage = 3; } }
            else if (st.envStage === 4) { st.envLevel -= Math.max(sus, 0.001) / (Math.max(0.001, st.params.release || 0.2) * sampleRate); if (st.envLevel <= 0) { st.envLevel = 0; st.envStage = 0; } }
            y = inCount > 0 ? y * st.envLevel : st.envLevel;
          } else if (st.type === "delay" && st.delayBuf) {
            const dS = Math.max(1, Math.min(st.delayBuf.length - 1, Math.round(((st.params.delayMs || 100) * sampleRate) / 1000)));
            const d = st.delayBuf[(st.delayPtr - dS + st.delayBuf.length) % st.delayBuf.length];
            st.delayBuf[st.delayPtr] = this._rail(y + d * (st.params.feedback || 0));
            st.delayPtr = (st.delayPtr + 1) % st.delayBuf.length; y = d;
          } else if (st.type === "gain") {
            y = y * (st.params.gain == null ? 1 : st.params.gain);
          } else if (st.type === "mix") {
            if (st.params.normalize && inCount > 1) y /= inCount;
          } else if (st.type === "fdnReverb" && st.fdn) {
            const rt = Math.max(0.1, st.params.rt60 || 1.8), wet = st.params.wet == null ? 0.35 : st.params.wet;
            let sum = 0, wetS = 0; const taps = [0,0,0,0,0,0,0,0];
            for (let c = 0; c < 8; c++) { const l = st.fdn[c], p = st.fdnPtr[c]; st.fdnLp[c] += 0.35 * (l[p] - st.fdnLp[c]); taps[c] = st.fdnLp[c] * Math.min(0.998, Math.pow(10, (-3 * l.length) / (rt * sampleRate))); sum += taps[c]; }
            for (let c = 0; c < 8; c++) { const l = st.fdn[c], p = st.fdnPtr[c]; l[p] = this._rail(taps[c] - sum * 0.25 + y * 0.35355339); st.fdnPtr[c] = (p + 1) % l.length; wetS += (c & 1 ? -1 : 1) * taps[c]; }
            y = y * (1 - wet) + wetS * 0.35355339 * wet;
          } else if (st.type === "wavefold") {
            y = Math.sin(y * (st.params.drive || 2.5) * Math.PI * 0.5);
          }
          const safe = this.hasCycles ? this._rail(y) : (Number.isFinite(y) ? y : 0);
          this.pool[base + i] = safe;
          if (this.hasCycles) this.fbPool[base + i] = safe;
        }
      }
      const ob = this.outputIndex * 128;
      for (let i = 0; i < len; i++) outCh[off + i] = this.pool[ob + i];
    }
    return true;
  }
}
registerProcessor("${METASOUNDS_WORKLET_PROCESSOR_NAME}", AuraMetaSoundsProcessor);
`;
