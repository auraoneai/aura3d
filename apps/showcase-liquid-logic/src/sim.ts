import {
  COMMISSIONS, E, FIXED_STEP, GAME_SEED, MAX_SIM_SECONDS, N, S, W, opposite,
  portBetween, rotatePorts,
  type Commission, type Direction, type EdgeSpec, type Phase, type Shape, type SocketSpec,
} from "./config";

export { FIXED_STEP, GAME_SEED, MAX_SIM_SECONDS };
export type Tint = "blue" | "amber" | "mixed";
export interface Fitting { kind: "valve" | "pump"; direction: Direction; level: 0 | 1 | 2 | 3; }
export interface FluidPacket { volume: number; blue: number; amber: number; heat: number; }
export interface ReceiverState extends FluidPacket {
  id: string; purity: number; temperature: number; pressure: number; head: number;
}
export interface FlowState {
  edgeId: string; volume: number; rate: number; pressure: number;
  blue: number; amber: number; temperature: number; tint: Tint;
}
export interface SocketState { id: string; rotation: number; shape: Shape; }
export type Action =
  | { type: "start" | "run" | "pause" | "restart" | "step"; steps?: number }
  | { type: "select"; id: string }
  | { type: "edge"; id: string }
  | { type: "rotate"; id?: string; direction?: 1 | -1 }
  | { type: "shape"; id?: string }
  | { type: "fit"; id?: string; kind: "valve" | "pump" }
  | { type: "remove"; id?: string }
  | { type: "direction"; id?: string; direction?: Direction }
  | { type: "pump"; id?: string; level: 0 | 1 | 2 | 3 }
  | { type: "next" }
  | { type: "commission"; id: number };

export interface Result { commissionId: number; stars: number; score: number; title: string; }
export interface TraceRow {
  tick: number; phase: Phase; selected: string; edge: string;
  rotations: number[]; receivers: number[]; temperatures: number[];
  flows: number[]; used: number[]; spill: number; pressure: number;
  budget: number; steps: number; result: number;
}
export interface ReplayRecord { version: 1; seed: number; commissionId: number; actions: Array<{ tick: number; action: Action }>; }

export interface Snapshot {
  seed: number; commissionId: number; commission: Commission; tick: number; elapsed: number; phase: Phase;
  sockets: Readonly<Record<string, SocketState>>; fittings: Readonly<Record<string, Fitting | undefined>>;
  receivers: readonly ReceiverState[]; flows: readonly FlowState[]; selected: string; selectedEdge: string;
  used: Readonly<Record<string, number>>; budget: number; spent: number;
  valves: number; pumps: number; spill: number; maxPressure: number;
  notice: string; failure: string; warning: string; connected: readonly string[]; openPorts: readonly string[];
  lastAction: string; effects: readonly string[]; commands: number; completions: number; results: readonly Result[];
  temperature: number; purity: number; inTarget: boolean; safetyMet: boolean;
  stableTicks: number; drawCalls: number; quality: "glass" | "faceted-study";
}

export const DEFAULT_COMMISSIONS = COMMISSIONS;

const EPSILON = 1e-8;
const GRAVITY_HEAD = 18;
const PUMP_HEAD = 15;
const VALVE_COST = 6;
const PUMP_COST = 10;
const SHAPE_COST = 4;
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const num = (v: number) => Math.abs(v) < 1e-12 ? 0 : v;

export class LiquidLogicSim {
  readonly seed: number;
  commissionId: number;
  private completions: number;
  private results: Result[];
  private seedState: number;
  private _phase: Phase = "title";
  private _sockets: Record<string, SocketState> = {};
  private _fittings: Record<string, Fitting> = {};
  private _receivers: Record<string, ReceiverState> = {};
  private _used: Record<string, number> = {};
  private _flows: Record<string, FlowState> = {};
  private _tick = 0;
  private _elapsedTicks = 0;
  private _selected: string;
  private _selectedEdge: string;
  private _budget = 0;
  private _spent = 0;
  private _spill = 0;
  private _maxPressure = 0;
  private _notice = "";
  private _failure = "";
  private _warning = "";
  private _lastAction = "";
  private _effects: string[] = [];
  private _commands = 0;
  private _stableTicks = 0;
  private _actions: Array<{ tick: number; action: Action }> = [];
  private _connected: string[] = [];
  private _openPorts: string[] = [];
  /** Test/visualisation hook only: normal commands never alter volumes directly. */
  flowModel: "quasi-static-network" = "quasi-static-network";

  constructor(commissionId = 0, seed = GAME_SEED, unlocked = 1) {
    if (!Number.isInteger(seed)) throw new Error("Seed must be an integer");
    this.seed = seed >>> 0;
    this.seedState = this.seed;
    this.completions = Math.max(1, Math.min(COMMISSIONS.length, unlocked));
    this.commissionId = clamp(Math.floor(commissionId), 0, this.completions - 1);
    this._selected = this.commission.sockets[0]?.id ?? "";
    this._selectedEdge = "";
    this.results = [];
    this.reset();
  }

  get commission(): Commission { return COMMISSIONS[this.commissionId]!; }
  get phase(): Phase { return this._phase; }
  get socketStates(): Readonly<Record<string, SocketState>> { return this._sockets; }
  get fittings(): Readonly<Record<string, Fitting | undefined>> { return this._fittings; }
  get receiverStates(): Readonly<Record<string, ReceiverState>> { return this._receivers; }
  get flowStates(): Readonly<Record<string, FlowState>> { return this._flows; }
  get failure(): string { return this._failure; }
  get totalSpill(): number { return this._spill; }

  private reset(): void {
    this._phase = "ready";
    this._sockets = {};
    for (const socket of this.commission.sockets) {
      this._sockets[socket.id] = {
        id: socket.id,
        rotation: socket.rotation,
        shape: Array.isArray(socket.shape) ? socket.shape[0]! : socket.shape,
      };
    }
    this._fittings = {};
    for (const [id, fitting] of Object.entries(this.commission.initialFittings ?? {})) {
      this._fittings[id] = { ...fitting, level: fitting.level ?? 0 };
    }
    this._receivers = {};
    for (const receiver of this.commission.receivers) {
      const volume = receiver.initial ?? 0;
      this._receivers[receiver.id] = { id: receiver.id, volume, blue: volume, amber: 0, heat: volume * 21,
        purity: receiver.accept === "amber" ? 0 : 1, temperature: 21, pressure: 0, head: 0 };
    }
    this._used = Object.fromEntries(this.commission.sources.map(source => [source.id, 0]));
    this._flows = {};
    for (const edge of this.commission.edges) this._flows[edge.id] = this.emptyFlow(edge.id);
    this._tick = 0;
    this._elapsedTicks = 0;
    this._selected = this.commission.sockets[0]?.id ?? "";
    this._selectedEdge = this.defaultEdge(this._selected);
    this._budget = this.commission.budget;
    this._spent = 0;
    this._spill = 0;
    this._maxPressure = 0;
    this._failure = "";
    this._warning = "";
    this._stableTicks = 0;
    this._effects = [];
    this._actions = [];
    this._notice = "Select a socket, then rotate its ceramic collars into alignment.";
    this.seedState = this.seed;
    this.readTopology();
  }

  private emptyFlow(edgeId: string): FlowState {
    return { edgeId, volume: 0, rate: 0, pressure: 0, blue: 0, amber: 0, temperature: 20, tint: "blue" };
  }

  private action(action: Action): string | false {
    if (action.type === "select") {
      if (!this.socket(action.id)) return "That socket is not on this commission.";
      this._selected = action.id;
      this._selectedEdge = this.defaultEdge(action.id);
      return "Selected";
    }
    if (action.type === "edge") {
      if (!this.commission.edges.some(edge => edge.id === action.id)) return "Unknown pipe run.";
      this._selectedEdge = action.id;
      return "Pipe selected";
    }
    const rawId = "id" in action ? action.id : undefined;
    const id = typeof rawId === "string" ? rawId : this._selected;
    if (action.type === "rotate") {
      const socket = this.socket(id);
      if (!socket || socket.rotationsEnabled === false) return "That fitting is fixed. Choose a ceramic socket.";
      const before = this._sockets[socket.id]!;
      const rotation = before.rotation + (action.direction ?? 1);
      if (rotation === before.rotation) return "This crossover is symmetrical; select a different shape.";
      before.rotation = rotation;
      this.charge(1);
      this._lastAction = "ROTATE";
      this._effects.push("rotate");
      return "Pipe rotated one quarter-turn · 1 material";
    }
    if (action.type === "shape") {
      const socket = this.socket(id);
      if (!socket || !Array.isArray(socket.shape) || socket.shape.length < 2 ||
          this._sockets[id]!.shape === "cross") return "This socket is shipped with its certified pipe shape.";
      const shapes = socket.shape;
      const next = shapes[(shapes.indexOf(this._sockets[id]!.shape) + 1) % shapes.length]!;
      this._sockets[id]!.shape = next;
      this.charge(SHAPE_COST);
      this._effects.push("install");
      return `${next === "cross" ? "Isolated crossover" : next === "tee" ? "Mixing tee" : "Elbow"} fitted · 4 material`;
    }
    const edgeId = typeof rawId === "string" ? rawId : undefined;
    const edge = this.commission.edges.find(candidate => candidate.id === (edgeId ?? this._selectedEdge));
    if (!edge) return "Select a pipe run first. Use the piping list or the next-fitting control.";
    if (action.type === "fit") {
      if (action.kind === "pump" && this.commission.pumpBudget === 0) return "This commission does not authorise pumps.";
      const current = this._fittings[edge.id];
      const addingKind = action.kind + "s" as "valves" | "pumps";
      if (current && current.kind === action.kind) return `A ${action.kind} is already mounted on this run. Adjust it or remove it first.`;
      if (this.installed(addingKind) >= this.commission[addingKind === "valves" ? "valveBudget" : "pumpBudget"]) return "Inventory limit reached; remove a fitting before rearranging it.";
      if (this._budget < (action.kind === "valve" ? VALVE_COST : PUMP_COST)) {
        this.fail("Material budget exhausted before the network was commissioned."); return "Not enough material.";
      }
      this.charge(action.kind === "valve" ? VALVE_COST : PUMP_COST);
      this._fittings[edge.id] = { kind: action.kind, direction: "forward", level: action.kind === "pump" ? 1 : 0 };
      this._effects.push("install");
      return `${action.kind === "valve" ? "One-way valve" : "Adjustable lift pump, stage I"} mounted`;
    }
    if (!this._fittings[edge.id]) return "No mounted fitting to adjust here. Install an arrow valve or a lift pump first.";
    const fitting = this._fittings[edge.id]!;
    if (action.type === "remove") {
      delete this._fittings[edge.id];
      this._effects.push("rotate");
      return "Fitting returned to the drawer. Material is not refunded.";
    }
    if (action.type === "direction") {
      fitting.direction = action.direction ?? (fitting.direction === "forward" ? "reverse" : "forward");
      this.charge(1);
      return `${fitting.kind === "pump" ? "Pump" : "Valve"} arrow now points ${this.directionDescription(edge.id, fitting.direction)}`;
    }
    if (action.type === "pump") {
      if (fitting.kind !== "pump") return "Only an installed pump has adjustable lift stages.";
      fitting.level = action.level;
      this.charge(.5);
      return `Pump stage ${["off", "I", "II", "III"][fitting.level]} set`;
    }
    return false;
  }

  dispatch(action: Action): boolean {
    if (action.type === "restart") {
      this.reset(); this._notice = "Fresh glass, clean bench. Commission restarted."; return true;
    }
    if (action.type === "start") {
      if (this._phase === "title") { this.reset(); return true; }
      return false;
    }
    if (action.type === "commission") {
      if (!Number.isInteger(action.id) || action.id < 0 || action.id >= this.completions) {
        this._notice = "Complete the previous commission to unlock this order."; return false;
      }
      this.commissionId = action.id; this.reset(); return true;
    }
    if (action.type === "next") {
      if (this._phase !== "won") return false;
      if (this.commissionId + 1 < this.completions) {
        this.commissionId++; this.reset(); return true;
      }
      this._notice = "All three commissions are complete. Your results are in the ledger."; return false;
    }
    if (action.type === "pause") {
      if (this._phase === "running") {
        this._phase = "paused"; this._notice = "Paused · supply held, volumes unchanged."; this._effects.push("pause"); return true;
      }
      if (this._phase === "paused") { this._phase = "running"; this._notice = "Supply resumed."; return true; }
      return false;
    }
    if (action.type === "run") {
      if (this._phase === "ready" || this._phase === "paused") {
        this._phase = "running"; this._notice = "Supply open. Watch the levels, purity, temperature, and pressure.";
        this._effects.push("run"); this.record(action); return true;
      }
      if (this._phase === "running") return this.dispatch({ type: "pause" });
      return false;
    }
    if (action.type === "step") {
      const count = Math.floor(clamp(action.steps ?? 30, 1, 180));
      if (this._phase === "paused" || this._phase === "ready") {
        this._phase = "running";
        for (let i = 0; i < count && this._phase === "running"; i++) this.advance();
        this._phase = "paused";
        this._notice = `Advanced exactly ${count} ticks and paused again.`;
        this.record(action); return true;
      }
      return false;
    }
    if (this._phase !== "ready") {
      this._notice = this._phase === "running" ? "Changing fittings under pressure is locked. Pause or stop for a reset." : "Restart the commission to rebuild the network.";
      return false;
    }
    const result = this.action(action);
    if (result !== false) {
      this._commands++;
      this._notice = result;
      this.readTopology();
      this.record(action);
      return true;
    }
    return false;
  }

  private record(action: Action): void { this._actions.push({ tick: this._tick, action: { ...action } }); }
  replayRecord(): ReplayRecord { return { version: 1, seed: this.seed, commissionId: this.commissionId, actions: this._actions.map(item => ({ ...item, action: { ...item.action } })) }; }
  restoreReplay(replay: ReplayRecord): void {
    if (replay.version !== 1 || replay.seed !== this.seed) throw new Error("Incompatible replay");
    this.dispatch({ type: "commission", id: replay.commissionId });
    for (const { tick, action } of replay.actions) {
      while (this._tick < tick && this._phase === "running") this.advance();
      this.dispatch(action);
    }
    this.readTopology();
  }

  private socket(id: string): SocketSpec | undefined { return this.commission.sockets.find(socket => socket.id === id); }
  private defaultEdge(id: string): string {
    const recommended = this.commission.edges.find(edge => edge.recommended && (edge.from === id || edge.to === id));
    return recommended?.id ?? this.commission.edges.find(edge => edge.from === id || edge.to === id)?.id ?? this.commission.edges[0]?.id ?? "";
  }
  directionDescription(edgeId: string, direction: Direction): string {
    const edge = this.commission.edges.find(candidate => candidate.id === edgeId)!;
    return direction === "forward" ? `${edge.from} → ${edge.to}` : `${edge.to} → ${edge.from}`;
  }
  private charge(cost: number): boolean {
    if (cost > 0 && this._budget + EPSILON < cost) {
      this.fail("Material budget exhausted. Restart to rethink the network before spending more.");
      return false;
    }
    this._spent = num(this._spent + cost); this._budget = num(this._budget - cost); return true;
  }
  private installed(kind: "valves" | "pumps"): number {
    return Object.values(this._fittings).filter(fitting => fitting.kind === kind.slice(0,-1)).length;
  }

  private nodePosition(id: string) {
    return this.commission.sockets.find(node => node.id === id)?.position ??
      [...this.commission.sources, ...this.commission.receivers, ...(this.commission.other ?? [])].find(node => node.id === id)?.position;
  }
  private port(id: string, toward: string): number {
    const a = this.nodePosition(id), b = this.nodePosition(toward);
    if (!a || !b) return 0;
    const port = portBetween(a, b);
    const socket = this.socket(id);
    if (!socket) return port;
    const state = this._sockets[id]!;
    if (state.shape === "cross") return port; // Both opposite bores have both collars, but no flow mixing.
    const base = Array.isArray(socket.shape) ? this.basePorts(socket, state.shape) : socket.ports;
    return rotatePorts(base, state.rotation) & port;
  }
  private basePorts(socket: SocketSpec, shape: Shape): number {
    if (shape === "cross") return N | E | S | W;
    if (shape === "tee") return N | E | W;
    if (shape === "straight") return E | W;
    return N | W;
  }
  private pathOnCross(socketId: string, incoming: string, outgoing: string): boolean {
    const socket = this.socket(socketId);
    if (!socket || this._sockets[socketId]!.shape !== "cross") return true;
    const a = this.nodePosition(socketId)!;
    const from = this.nodePosition(incoming)!, to = this.nodePosition(outgoing)!;
    return portBetween(a, from) === opposite(portBetween(a, to));
  }
  connected(edge: EdgeSpec): boolean {
    return this.port(edge.from, edge.to) !== 0 && this.port(edge.to, edge.from) !== 0;
  }
  private travel(edge: EdgeSpec, from: string, to: string): boolean {
    if (!this.connected(edge)) return false;
    const fitting = this._fittings[edge.id];
    if (fitting?.kind === "valve") return (edge.from === from) === (fitting.direction === "forward");
    if (fitting?.kind === "pump") return (edge.from === from) === (fitting.direction === "forward");
    return true;
  }
  private readTopology(): void {
    this._connected = this.commission.edges.filter(edge => this.connected(edge)).map(edge => edge.id);
    this._openPorts = [];
    const supplied = new Set<string>();
    let changed = true;
    const sourceIds = new Set(this.commission.sources.map(source => source.id));
    for (const id of sourceIds) supplied.add(id);
    const terminals = new Set(this.commission.receivers.map(receiver => receiver.id));
    while (changed) {
      changed = false;
      for (const edge of this.commission.edges) {
        if (!this.connected(edge)) continue;
        for (const [from, to] of [[edge.from, edge.to], [edge.to, edge.from]] as const) {
          if (!supplied.has(from) || supplied.has(to) || terminals.has(to) || !this.travel(edge, from, to)) continue;
          if (!this.pathOnCross(from, edge.from === from ? edge.to : edge.from, to)) continue;
          supplied.add(to); changed = true;
        }
      }
    }
    for (const socket of this.commission.sockets) {
      if (!supplied.has(socket.id)) continue;
      const ports = rotatePorts(this.basePorts(socket, this._sockets[socket.id]!.shape), this._sockets[socket.id]!.rotation);
      if (ports === 15) continue;
      for (const bit of [1,2,4,8]) {
        if (!(ports & bit)) continue;
        const neighbour = this.commission.edges.some(edge => {
          if (edge.from !== socket.id && edge.to !== socket.id) return false;
          if (!this.connected(edge)) return false;
          const other = edge.from === socket.id ? edge.to : edge.from;
          return this.port(socket.id, other) === bit;
        });
        if (!neighbour) this._openPorts.push(socket.id);
      }
    }
    // A travel-reachable chamber is pressurised even when its sole downstream receiver is full.
    this._warning = this._openPorts.length ? "Open collars on a supplied branch · close the network before running." : "";
  }

  private route(sourceId: string, receiverId: string): { edges: string[]; heads: number[]; head: number; pumpLift: number } | undefined {
    const source = this.commission.sources.find(node => node.id === sourceId)!;
    const receiver = this.commission.receivers.find(node => node.id === receiverId)!;
    const nodes = [...this.commission.sources, ...this.commission.receivers, ...(this.commission.other ?? []), ...this.commission.sockets].map(node => node.id);
    const heads: Record<string, number> = {};
    const previous: Record<string, { node: string; edge: string; lift: number } | undefined> = {};
    const unvisited = new Set(nodes);
    heads[sourceId] = source.head;
    let pumpLift = 0;
    while (unvisited.size) {
      let at = "", best = -Infinity;
      for (const id of unvisited) if ((heads[id] ?? -Infinity) > best) { at = id; best = heads[id]!; }
      if (!at || best < 0) break;
      unvisited.delete(at);
      if (at === receiverId) {
        const edges: string[] = [], pathHeads: number[] = [best];
        let node = at, lift = 0;
        while (node !== sourceId) {
          const step = previous[node]!;
          edges.unshift(step.edge); lift += step.lift; node = step.node; pathHeads.push(heads[node]!);
        }
        pathHeads.reverse();
        return { edges, heads: pathHeads, head: best, pumpLift: lift };
      }
      const atPosition = this.nodePosition(at)!;
      for (const edge of this.commission.edges) {
        if (edge.from !== at && edge.to !== at) continue;
        const to = edge.from === at ? edge.to : edge.from;
        if (!unvisited.has(to) || this.nodeIsReceiver(to) && to !== receiverId || !this.travel(edge, at, to)) continue;
        const incoming = previous[at]?.node ?? at;
        if (!this.pathOnCross(at, incoming, to)) continue;
        const fitting = this._fittings[edge.id];
        const lift = fitting?.kind === "pump" ? fitting.level * PUMP_HEAD : 0;
        const next = best + lift + GRAVITY_HEAD * ((atPosition[1] - this.nodePosition(to)![1])) - (edge.friction ?? 3);
        if (next > 0 && (heads[to] ?? -Infinity) < next) {
          heads[to] = next; previous[to] = { node: at, edge: edge.id, lift }; pumpLift = lift;
        }
      }
    }
    return undefined;
  }
  private nodeIsReceiver(id: string): boolean { return this.commission.receivers.some(receiver => receiver.id === id); }

  private receiverPressure(id: string): number {
    const receiver = this.commission.receivers.find(r => r.id === id)!;
    const volume = this._receivers[id]!.volume;
    // A mechanical float regulates the last few litres; it cannot protect against
    // excessive upstream pressure or an uncontrolled open-collar spill.
    return 5 + volume * .10 + (volume >= receiver.target ? 240 : 0);
  }

  advance(): void {
    if (this._phase !== "running") return;
    this._effects = [];
    this._tick++;
    this._elapsedTicks++;
    this._maxPressure = 0;
    const perEdgeWithdrawal: Record<string, FluidPacket & { head: number }> = {};
    const deliveries: Record<string, FluidPacket & { head: number; totalHead: number }> = {};
    const remaining: Record<string, number> = {};
    for (const source of this.commission.sources) remaining[source.id] = source.stock - this._used[source.id]!;
    for (const receiver of this.commission.receivers) {
      const target = this._receivers[receiver.id]!;
      deliveries[receiver.id] = { volume: 0, blue: 0, amber: 0, heat: 0, head: 0, totalHead: 0 };
      target.head = 0;
    }
    for (const edge of this.commission.edges) this._flows[edge.id] = this.emptyFlow(edge.id);

    for (const source of this.commission.sources) {
      // The largest relative deficit receives the feed first each fixed step.
      // A receiver behind its float consumes no more once it reaches its setpoint.
      const candidates = this.commission.receivers
        .filter(receiver => this._receivers[receiver.id]!.volume < receiver.target - EPSILON && remaining[source.id]! > EPSILON)
        .map(receiver => {
          const route = this.route(source.id, receiver.id);
          if (!route) return undefined;
          const head = route.head - this.receiverPressure(receiver.id);
          const demand = receiver.target - this._receivers[receiver.id]!.volume;
          return { receiver, route, head, demand, deficit: demand / receiver.target };
        })
        .filter(candidate => candidate !== undefined && candidate.head > 0)
        .sort((a, b) => b!.deficit - a!.deficit || a!.receiver.id.localeCompare(b!.receiver.id));
      for (const candidate of candidates) {
        if (!candidate || remaining[source.id]! <= EPSILON) continue;
        const { receiver, route } = candidate;
        const state = this._receivers[receiver.id]!;
        const pressure = route.head;
        const rate = source.flowRate * Math.max(.05, (pressure - this.receiverPressure(receiver.id)) / source.head);
        const volume = Math.min(rate * FIXED_STEP, remaining[source.id]!, receiver.target - state.volume);
        if (volume <= EPSILON) continue;
        const destination = deliveries[receiver.id]!;
        destination.volume += volume;
        destination.blue += source.accept === "blue" ? volume : 0;
        destination.amber += source.accept === "amber" ? volume : 0;
        destination.heat += volume * source.temperature;
        destination.head += pressure * volume;
        destination.totalHead = Math.max(destination.totalHead, pressure);
        remaining[source.id]! -= volume;
        this._used[source.id]! += volume;
        for (const edgeId of route.edges) {
          const flow = this._flows[edgeId]!;
          flow.volume += volume;
          flow.blue += source.accept === "blue" ? volume : 0;
          flow.amber += source.accept === "amber" ? volume : 0;
          flow.temperature = (flow.temperature * (flow.volume - volume) + source.temperature * volume) / flow.volume;
          flow.pressure = Math.max(flow.pressure, (route.heads[route.edges.indexOf(edgeId) + 1] ?? route.head));
          const previous = perEdgeWithdrawal[edgeId];
          if (previous) previous.head += pressure * volume;
          else perEdgeWithdrawal[edgeId] = { volume, blue: source.accept === "blue" ? volume : 0, amber: source.accept === "amber" ? volume : 0, heat: source.temperature * volume, head: pressure * volume };
        }
      }
    }

    for (const edge of this.commission.edges) {
      const flow = this._flows[edge.id]!;
      if (flow.volume <= 0) continue;
      flow.rate = flow.volume / FIXED_STEP;
      flow.tint = flow.blue > 0 && flow.amber > 0 ? "mixed" : flow.amber > 0 ? "amber" : "blue";
      this._maxPressure = Math.max(this._maxPressure, flow.pressure);
    }

    for (const receiver of this.commission.receivers) {
      const state = this._receivers[receiver.id]!, delivery = deliveries[receiver.id]!;
      state.head = delivery.totalHead;
      state.pressure = delivery.volume > 0 ? state.head : this.receiverPressure(receiver.id);
      state.volume += delivery.volume;
      state.blue += delivery.blue;
      state.amber += delivery.amber;
      state.heat += delivery.heat;
      // Small, bounded Newton cooling term, applied once per fixed tick.
      state.heat = Math.max(state.volume * 4, state.heat - state.volume * Math.max(0, state.heat / Math.max(EPSILON, state.volume) - 20) * .0015 * FIXED_STEP);
      state.temperature = state.volume > 0 ? state.heat / state.volume : 20;
      state.purity = state.volume <= EPSILON ? 1 : receiver.accept === "blue" ? state.blue / state.volume : receiver.accept === "amber" ? state.amber / state.volume : 1;
      if (delivery.volume > 0 && state.pressure > receiver.pressureLimit + EPSILON) {
        this.addSpill(delivery.volume * .08);
        this.fail(`PRESSURE LIMIT · ${receiver.id} inlet reached ${state.pressure.toFixed(0)} kPa (limit ${receiver.pressureLimit}).`);
      }
      if (state.volume > receiver.capacity + EPSILON) {
        this.addSpill(state.volume - receiver.capacity); state.volume = receiver.capacity;
        this.fail(`OVERFLOW · ${receiver.id} exceeded its ${receiver.capacity} litre capacity.`);
      }
      if (receiver.accept !== "mixed" && state.volume > .35 && state.purity + EPSILON < (this.commission.goal.purity ?? .98)) {
        this.fail(`CONTAMINATION · ${receiver.id} received the wrong tint (${(state.purity * 100).toFixed(1)}% pure).`);
      }
    }

    if (this._openPorts.length && this.remainingSupply() > 0) {
      const leakSource = this.commission.sources[0]!;
      const leak = Math.min(.13, remaining[leakSource.id] ?? 0);
      this._used[leakSource.id]! += leak;
      this.addSpill(leak);
      if (this._elapsedTicks % 60 === 0) this._effects.push("drip");
    }
    if (this._spill > 2.5 && this._phase === "running") this.fail("SPILL LIMIT · More than 2.5 L reached the bench. Close every unused collar, then restart.");

    const nowInTarget = this.inTarget();
    const temperatureOkay = this.temperatureOkay();
    const purityOkay = this.purityOkay();
    const safetyMet = this.safetyMet();
    const thermalVolume = this.commission.receivers.reduce((total, receiver) => total + this._receivers[receiver.id]!.volume, 0);
    if (this.commission.goal.temperature && thermalVolume > 3 && !temperatureOkay) {
      this.fail(`THERMAL EXCURSION · Product left ${this.commission.goal.temperature[0]}–${this.commission.goal.temperature[1]} °C. Rebalance the pump before filling.`);
    }
    if (nowInTarget && temperatureOkay && purityOkay && safetyMet) this._stableTicks++;
    else this._stableTicks = 0;
    if (this._stableTicks >= 30 && this._phase === "running") {
      this.win(); return;
    }
    const exhausted = Object.entries(remaining).every(([, liters]) => liters <= EPSILON);
    if (exhausted && !nowInTarget && this._phase === "running") this.fail("SUPPLY EXHAUSTED · The finite source charge cannot meet the remaining target.");
    if (this._elapsedTicks >= this.commission.timeLimit * 60 && this._phase === "running") this.fail("COMMISSION EXPIRED · The bench must be restarted with a better layout.");
    if (this._elapsedTicks >= MAX_SIM_SECONDS * 60 && this._phase === "running") this.fail("Safety timer reached; no unbounded fluid domain was created.");
    if (this._tick % 20 === 0) this.readTopology();
  }

  private addSpill(volume: number): void { this._spill += volume; }
  remainingSupply(): number { return this.commission.sources.reduce((v, source) => v + source.stock - this._used[source.id]!, 0); }
  conservationError(): number {
    const volume = Object.values(this._used).reduce((a,b)=>a+b,0);
    const delivered = Object.values(this._receivers).reduce((sum,r)=> sum + Math.max(0, r.volume - (this.commission.receivers.find(c=>c.id===r.id)?.initial ?? 0)),0);
    return num(volume - delivered - this._spill);
  }
  private inTarget(): boolean { return this.commission.receivers.every(receiver => this._receivers[receiver.id]!.volume >= receiver.target - EPSILON); }
  private temperatureOkay(): boolean {
    const range = this.commission.goal.temperature;
    if (!range) return true;
    return this.commission.receivers.every(receiver => {
      if (this._receivers[receiver.id]!.volume < receiver.target - EPSILON) return true;
      const t = this._receivers[receiver.id]!.temperature;
      return t >= range[0] - EPSILON && t <= range[1] + EPSILON;
    });
  }
  private purityOkay(): boolean { return this.commission.receivers.every(receiver => this._receivers[receiver.id]!.purity >= (receiver.accept === "mixed" ? 0 : this.commission.goal.purity ?? .98)); }
  private safetyMet(): boolean {
    return this.installed("valves") >= (this.commission.goal.requiredValves ?? 0) &&
      this.installed("pumps") >= (this.commission.goal.requiredPumps ?? 0) && this._openPorts.length === 0;
  }
  reachability(): Record<string, string[]> {
    return Object.fromEntries(this.commission.sources.map(source => [source.id, this.commission.receivers.filter(receiver => {
      const route = this.route(source.id, receiver.id); return route !== undefined && route.head > this.receiverPressure(receiver.id);
    }).map(receiver => receiver.id)]));
  }
  private fail(message: string): void { this._failure = message; this._notice = message; this._effects.push("lose"); this._phase = "lost"; }
  private forceFail(message: string): void { this.fail(message); }
  private win(): void {
    const elapsed = this._elapsedTicks / 60;
    const timeRatio = elapsed / this.commission.timeLimit;
    const budgetRatio = this._spent / this.commission.budget;
    const stars = budgetRatio <= .78 && timeRatio <= .62 ? 3 : budgetRatio <= .94 && timeRatio <= .85 ? 2 : 1;
    const precision = this.commission.receivers.reduce((sum, receiver) => {
      const r = this._receivers[receiver.id]!;
      return sum + Math.round(180 * r.purity);
    }, 0);
    const thermal = this.commission.goal.temperature ? 0 : 1;
    this._effects.push("win");
    for (let i = 0; i < 5; i++) this._effects.push("confetti");
    const score =(array=>array)([]);
    void score; void thermal;
    const result: Result = {
      commissionId: this.commissionId, stars,
      score: Math.max(0, Math.round(1000 + precision + this._budget * 18 + Math.max(0, this.commission.timeLimit - elapsed) * 7)),
      title: this.commission.title,
    };
    this.results = this.results.filter(entry => entry.commissionId !== this.commissionId).concat(result).sort((a,b)=>a.commissionId-b.commissionId);
    this.completions = Math.max(this.completions, Math.min(COMMISSIONS.length, this.commissionId + 2));
    this._phase = "won"; this._notice = `Commission accepted · ${stars} stars · ${result.score} points`;
  }

  trace(): TraceRow {
    return {
      tick: this._tick, phase: this._phase, selected: this._selected, edge: this._selectedEdge,
      rotations: this.commission.sockets.map(s => this._sockets[s.id]!.rotation & 3),
      receivers: this.commission.receivers.map(r => this._receivers[r.id]!.volume),
      temperatures: this.commission.receivers.map(r => this._receivers[r.id]!.temperature),
      flows: this.commission.edges.map(e => this._flows[e.id]!.volume),
      used: this.commission.sources.map(s => this._used[s.id]!), spill: this._spill,
      pressure: this._maxPressure, budget: this._budget, steps: this._commands,
      result: this.results.find(r=>r.commissionId===this.commissionId)?.stars ?? 0,
    };
  }
  snapshot(): Snapshot {
    const phase = this._phase;
    return {
      seed: this.seed, commissionId: this.commissionId, commission: this.commission,
      tick: this._tick, elapsed: this._elapsedTicks / 60, phase,
      sockets: Object.fromEntries(Object.entries(this._sockets).map(([id,state])=>[id,{...state}])),
      fittings: Object.fromEntries(Object.entries(this._fittings).map(([id,fitting])=>[id,{...fitting}])),
      receivers: this.commission.receivers.map(receiver=>({...this._receivers[receiver.id]!})),
      flows: this.commission.edges.map(edge=>({...this._flows[edge.id]!})),
      selected: this._selected, selectedEdge: this._selectedEdge, used: {...this._used}, budget: this._budget,
      spent: this._spent, valves:this.installed("valves"), pumps:this.installed("pumps"), spill:this._spill,
      maxPressure:this._maxPressure, notice:this._notice, failure:this._failure, warning:this._warning,
      connected:[...this._connected], openPorts:[...this._openPorts], lastAction:this._lastAction,
      effects:[...this._effects], commands:this._commands, completions:this.completions,
      results:this.results.map(result=>({...result})), temperature:this._receivers[this.commission.receivers[0]?.id ?? ""]?.temperature ?? 0,
      purity:Math.min(...Object.values(this._receivers).map(r=>r.purity)), inTarget:this.inTarget(), safetyMet:this.safetyMet(),
      stableTicks:this._stableTicks, drawCalls:0, quality:"glass",
    };
  }
}

/** Normal command sequence shared by the HUD solver, ?autoplay=1, and unit tests. */
export function solutionActions(id: number): Action[] {
  const commission = COMMISSIONS[id]!;
  const result: Action[] = [{type:"start"}];
  for (const socket of commission.sockets) {
    const solution = commission.solution[socket.id] as {rotation?:number;shape?:Shape} | undefined;
    if (!solution) continue;
    result.push({type:"select", id:socket.id});
    if (solution.shape !== undefined && Array.isArray(socket.shape)) {
      const start = socket.shape.indexOf(socket.shape[0]!), target = socket.shape.indexOf(solution.shape);
      for (let step = start; step !== target && target >= 0; step = (step + 1) % socket.shape.length) result.push({type:"shape", id:socket.id});
    }
    let current = socket.rotation;
    const shape = solution.shape ?? (Array.isArray(socket.shape) ? socket.shape[0]! : socket.shape);
    const target = solution.rotation ?? socket.solution;
    const differences = shape === "cross" ? 0 : ((target - current) % 4 + 4) % 4;
    for (let rotation = 0; rotation < differences; rotation++) result.push({type:"rotate", id:socket.id, direction:1});
  }
  for (const edge of commission.edges) {
    const solution = commission.solution[edge.id] as {kind?:"valve"|"pump";direction?:Direction;level?:1|2|3} | undefined;
    if (!solution?.kind) continue;
    result.push({type:"edge", id:edge.id}, {type:"fit", id:edge.id, kind:solution.kind});
    if (solution.direction === "reverse") result.push({type:"direction", id:edge.id, direction:"reverse"});
    if (solution.kind === "pump") result.push({type:"pump", id:edge.id, level:solution.level ?? 1});
  }
  return result;
}

/** Returns either the next normal build action, or the tick duration to run. */
export function autoSolutionStep(sim: LiquidLogicSim): Action | { type: "wait"; ticks: number } {
  if (sim.phase === "title") return {type:"start"};
  if (sim.phase === "won") return {type:"next"};
  if (sim.phase === "lost") return {type:"restart"};
  const desired = new Map<string, Action[]>();
  const initial = solutionActions(sim.commissionId).filter(action=>action.type!=="start");
  for (const action of initial) {
    if (!["rotate","shape","fit","direction","pump"].includes(action.type)) continue;
    if (!("id" in action) || typeof action.id !== "string") continue;
    let commands = desired.get(action.id);
    if (!commands) { commands=[]; desired.set(action.id,commands); }
    commands.push(action);
  }
  for (const [id, actions] of desired) {
    const socket = sim.socketStates[id], fitting = sim.fittings[id];
    for (const action of actions) {
      if (action.type === "shape" && socket?.shape !== "cross") return {type:"edge",id:sid(id,sim)} as never;
      if (action.type === "rotate" && socket && socket.rotation !== (sim.commission.solution[id] as {rotation:number}).rotation) return action;
      if (action.type === "fit" && !fitting) return {type:"edge",id};
      if (action.type === "direction" && fitting?.direction !== action.direction) return {type:"edge",id};
      if (action.type === "pump" && fitting?.level !== action.level) return {type:"edge",id};
    }
  }
  // Work in normal command tokens, not hidden state writes. Consecutive rotation
  // commands execute at once; fitting actions deliberately stay discrete.
  for (const action of initial) {
    if (action.type === "select") {
      const socket = sim.socketStates[action.id];
      const goal = sim.commission.solution[action.id] as {rotation?:number};
      if (!socket || !goal) continue;
      if (socket.rotation !== goal.rotation) return action;
    }
    if (action.type === "edge") {
      if (sim.fittings[action.id]) continue;
      if (sim.commission.solution[action.id]) return action;
    }
  }
  if (sim.phase === "ready") return {type:"run"};
  if (sim.phase === "paused") return {type:"pause"};
  return {type:"wait",ticks:1};
}
function sid(id:string,sim:LiquidLogicSim):string { return sim.commission.edges.find(e=>e.from===id||e.to===id)?.id ?? ""; }

export function replay(record: ReplayRecord): { sim: LiquidLogicSim; trace: TraceRow[] } {
  const sim = new LiquidLogicSim(0, record.seed, COMMISSIONS.length);
  const trace: TraceRow[] = [];
  trace.push(sim.trace());
  let lastTick = 0;
  for (const {tick, action} of record.actions) {
    if (tick < lastTick) throw new Error("Replay actions must be chronological");
    while (sim.phase === "running" && lastTick < tick) { sim.advance(); trace.push(sim.trace()); lastTick++; }
    if (sim.phase === "title") sim.dispatch({type:"start"});
    sim.dispatch(action); trace.push(sim.trace());
  }
  while (sim.phase === "running") { sim.advance(); trace.push(sim.trace()); }
  return {sim,trace};
}

/** Exercise reset, pause and replay without asking a renderer for time or state. */
export function runCommission(id: number): {sim:LiquidLogicSim;commands:Action[];trace:TraceRow[]} {
  if (id < 0 || id >= COMMISSIONS.length) throw new Error("Invalid commission");
  const sim = new LiquidLogicSim(id, GAME_SEED, COMMISSIONS.length);
  const commands = solutionActions(id);
  sim.dispatch({type:"start"});
  for (const command of commands.slice(1)) sim.dispatch(command);
  sim.dispatch({type:"run"}); commands.push({type:"run"});
  const trace:TraceRow[] = [sim.trace()];
  const commandLog:Action[] = [{type:"start"},...commands.slice(1)];
  void commandLog;
  while (sim.phase === "running" && sim.snapshot().elapsed < MAX_SIM_SECONDS) {
    sim.advance(); trace.push(sim.trace());
  }
  return {sim,commands,trace};
}
