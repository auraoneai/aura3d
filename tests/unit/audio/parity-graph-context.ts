/**
 * Recording AudioContext for the three.js parity audio tests.
 *
 * It models the part of Web Audio the tests assert on: the node graph
 * (`connect`, and `disconnect` with or without a destination, exactly as the
 * specification defines them) and parameter values with their scheduled calls.
 * It renders no samples: nothing here plays or measures sound.
 */
import type { AudioContextLike } from "../../../packages/audio/src/AudioContextManager";

export interface ParamCall {
  readonly method: string;
  readonly args: readonly number[];
}

export class GraphParam {
  value: number;
  readonly calls: ParamCall[] = [];
  constructor(initial = 0) {
    this.value = initial;
  }
  setValueAtTime(value: number, time: number): void {
    this.calls.push({ method: "setValueAtTime", args: [value, time] });
    this.value = value;
  }
  setTargetAtTime(value: number, time: number, timeConstant: number): void {
    this.calls.push({ method: "setTargetAtTime", args: [value, time, timeConstant] });
    this.value = value;
  }
  linearRampToValueAtTime(value: number, time: number): void {
    this.calls.push({ method: "linearRampToValueAtTime", args: [value, time] });
    this.value = value;
  }
  cancelScheduledValues(time: number): void {
    this.calls.push({ method: "cancelScheduledValues", args: [time] });
  }
}

export class GraphNode {
  readonly outputs: GraphNode[] = [];
  constructor(readonly kind: string, readonly label = kind) {}
  connect(destination: GraphNode): GraphNode {
    if (!this.outputs.includes(destination)) this.outputs.push(destination);
    return destination;
  }
  disconnect(destination?: GraphNode): void {
    if (destination === undefined) {
      this.outputs.length = 0;
      return;
    }
    const index = this.outputs.indexOf(destination);
    // The specification raises InvalidAccessError for a connection that does not exist.
    if (index < 0) throw new Error(`InvalidAccessError: ${this.label} is not connected to ${destination.label}`);
    this.outputs.splice(index, 1);
  }
}

export class GraphGain extends GraphNode {
  readonly gain = new GraphParam(1);
  constructor() {
    super("gain");
  }
}

export class GraphBiquad extends GraphNode {
  type: BiquadFilterType = "lowpass";
  readonly frequency = new GraphParam(350);
  readonly Q = new GraphParam(1);
  readonly gain = new GraphParam(0);
  readonly detune = new GraphParam(0);
  constructor() {
    super("biquad");
  }
}

export class GraphBufferSource extends GraphNode {
  buffer: AudioBuffer | null = null;
  loop = false;
  loopStart = 0;
  loopEnd = 0;
  readonly playbackRate = new GraphParam(1);
  readonly detune = new GraphParam(0);
  onended: (() => void) | null = null;
  readonly started: Array<{ when: number; offset?: number; duration?: number }> = [];
  stopped = 0;
  constructor() {
    super("buffer-source");
  }
  start(when = 0, offset?: number, duration?: number): void {
    this.started.push({ when, offset, duration });
  }
  stop(): void {
    this.stopped += 1;
  }
  /** What the browser does when the buffer runs out. */
  finish(): void {
    this.onended?.();
  }
}

export class GraphPanner extends GraphNode {
  panningModel: PanningModelType = "equalpower";
  distanceModel: DistanceModelType = "inverse";
  refDistance = 1;
  maxDistance = 10_000;
  rolloffFactor = 1;
  coneInnerAngle = 360;
  coneOuterAngle = 360;
  coneOuterGain = 0;
  readonly positionX = new GraphParam(0);
  readonly positionY = new GraphParam(0);
  readonly positionZ = new GraphParam(0);
  readonly orientationX = new GraphParam(1);
  readonly orientationY = new GraphParam(0);
  readonly orientationZ = new GraphParam(0);
  constructor() {
    super("panner");
  }
}

export class GraphAnalyser extends GraphNode {
  fftSize = 2048;
  minDecibels = -100;
  maxDecibels = -30;
  smoothingTimeConstant = 0.8;
  spectrum: readonly number[] = [];
  constructor() {
    super("analyser");
  }
  get frequencyBinCount(): number {
    return this.fftSize / 2;
  }
  getByteFrequencyData(target: Uint8Array): void {
    for (let index = 0; index < target.length; index += 1) target[index] = this.spectrum[index] ?? 0;
  }
  getByteTimeDomainData(target: Uint8Array): void {
    target.fill(128);
  }
}

export class GraphListener {
  readonly positionX = new GraphParam(0);
  readonly positionY = new GraphParam(0);
  readonly positionZ = new GraphParam(0);
  readonly forwardX = new GraphParam(0);
  readonly forwardY = new GraphParam(0);
  readonly forwardZ = new GraphParam(-1);
  readonly upX = new GraphParam(0);
  readonly upY = new GraphParam(1);
  readonly upZ = new GraphParam(0);
}

export class GraphContext {
  state = "running";
  currentTime = 0;
  readonly destination = new GraphNode("destination");
  readonly listener = new GraphListener();
  readonly created: GraphNode[] = [];
  readonly mediaElements: unknown[] = [];
  readonly mediaStreams: unknown[] = [];
  private readonly stateListeners = new Set<() => void>();

  private track<T extends GraphNode>(node: T): T {
    this.created.push(node);
    return node;
  }
  createGain(): GraphGain { return this.track(new GraphGain()); }
  createBufferSource(): GraphBufferSource { return this.track(new GraphBufferSource()); }
  createBiquadFilter(): GraphBiquad { return this.track(new GraphBiquad()); }
  createPanner(): GraphPanner { return this.track(new GraphPanner()); }
  createAnalyser(): GraphAnalyser { return this.track(new GraphAnalyser()); }
  createConvolver(): GraphNode { return this.track(new GraphNode("convolver")); }
  createMediaElementSource(element: unknown): GraphNode {
    this.mediaElements.push(element);
    return this.track(new GraphNode("media-element-source"));
  }
  createMediaStreamSource(stream: unknown): GraphNode {
    this.mediaStreams.push(stream);
    return this.track(new GraphNode("media-stream-source"));
  }
  async resume(): Promise<void> { this.setState("running"); }
  async suspend(): Promise<void> { this.setState("suspended"); }
  async close(): Promise<void> { this.setState("closed"); }
  addEventListener(_type: "statechange", listener: () => void): void { this.stateListeners.add(listener); }
  removeEventListener(_type: "statechange", listener: () => void): void { this.stateListeners.delete(listener); }
  get stateListenerCount(): number { return this.stateListeners.size; }
  setState(state: string): void {
    this.state = state;
    for (const listener of [...this.stateListeners]) listener();
  }

  ofKind<T extends GraphNode>(kind: string): T[] {
    return this.created.filter((node) => node.kind === kind) as T[];
  }
  /** The context typed as the audio package expects it. */
  get like(): AudioContextLike {
    return this as unknown as AudioContextLike;
  }
}

/**
 * Every signal path from `from` to the context destination, each as a list of
 * node labels. A sound that reaches the output along exactly one path returns
 * one entry; a sound that reaches it nowhere returns none.
 */
export function pathsToDestination(from: GraphNode, destination: GraphNode): string[][] {
  const paths: string[][] = [];
  const walk = (node: GraphNode, trail: string[], seen: Set<GraphNode>): void => {
    if (node === destination) {
      paths.push([...trail, node.label]);
      return;
    }
    if (seen.has(node)) return;
    const next = new Set(seen).add(node);
    for (const output of node.outputs) walk(output, [...trail, node.label], next);
  };
  walk(from, [], new Set());
  return paths;
}

/** Cast a recording node to the DOM type the audio package's signatures use. */
export function asNode<T = AudioNode>(node: GraphNode): T {
  return node as unknown as T;
}
