import { FIXED_DT, MAX_SECONDS, SEED_DEFAULT, fingerprint, invariantErrors } from "./contract";
import type { Input, Recording, Snapshot } from "./contract";
import { createGame, startGame, stepGame } from "./sim";

export function replay(recording: Recording): { snapshots: Snapshot[]; hash: string; errors: string[] } {
  if (recording.version !== 1 || !Number.isInteger(recording.seed) || !Number.isFinite(recording.seed)) return { snapshots: [], hash: "", errors: ["Invalid recording identity."] };
  if (!Array.isArray(recording.inputs)) return { snapshots: [], hash: "", errors: ["Invalid input stream."] };
  const state = createGame(recording.seed); startGame(state);
  const snapshots: Snapshot[] = []; const errors: string[] = []; let previousTick = -1;
  let held: Input = { moveX: 0, moveY: 0, interact: false, tool: null, pause: false, restart: false, autoplay: false };
  for (const entry of recording.inputs) {
    if (!Number.isInteger(entry.tick) || entry.tick <= previousTick || !entry.input || typeof entry.input !== "object") { errors.push("Unordered or invalid recording tick."); continue; }
    previousTick = entry.tick;
    // Entries are edges: the previous input is sustained across unrecorded ticks.
    while (state.tick < entry.tick) stepGame(state, held);
    stepGame(state, entry.input);
    held = entry.input;
    if (state.tick % 60 === 0 || snapshots.length === 0) snapshots.push(snapshotFor(state));
    if (state.tick % 60 === 0) errors.push(...invariantErrors(state));
  }
  // The recording ends at its last input edge; the dive itself continues under
  // the sustained input until a terminal status (the sim self-terminates at the deadline).
  let guard = 0;
  while (state.status === "playing" && guard < MAX_SECONDS * 60 + 240) { stepGame(state, held); guard += 1; }
  if (snapshots.length === 0 || snapshots[snapshots.length - 1]!.tick !== state.tick) snapshots.push(snapshotFor(state));
  errors.push(...invariantErrors(state));
  return { snapshots, hash: fingerprint(state), errors: [...new Set(errors)] };
}
function snapshotFor(state: ReturnType<typeof createGame>): Snapshot {
  // Only pure simulation state enters replay evidence; no renderer is constructed.
  const { chambers, beds, pumps, fauna } = state;
  return { tick: state.tick, state: state.status, failure: state.failure, seconds: Math.round(state.elapsed * 1000) / 1000, position: [Math.round(state.player.x * 1000) / 1000, Math.round(state.player.z * 1000) / 1000], oxygen: Math.round(state.oxygen * 1000) / 1000, cuttings: state.cuttings,
    chambers: chambers.map((room, i) => ({ name: room.name, status: room.status, pressure: Math.round(room.pressure * 1000) / 1000, habitat: Math.round(room.habitat * 1000) / 1000, noise: Math.round((state.noise[i] ?? 0) * 1000) / 1000, allocation: state.allocation[i] ?? 0 })),
    pumps: pumps.map((pump) => ({ repair: Math.round(pump.repair * 1000) / 1000, online: pump.online })), beds: beds.map((bed) => ({ planted: bed.planted, growth: Math.round(bed.growth * 1000) / 1000, health: Math.round(bed.health * 1000) / 1000 })), fauna: fauna.map((animal) => ({ species: animal.species, state: animal.state, position: [Math.round(animal.position.x * 1000) / 1000, Math.round(animal.position.z * 1000) / 1000] })), biodiversity: state.biodiversity, score: state.score, bot: false, tool: state.tool, banner: state.banner };
}
export interface Recorder { recording: Recording; previous: Input | null; }
export function recordInput(recorder: Recorder, tick: number, input: Input): void {
  const old = recorder.previous;
  if (old && JSON.stringify(old) === JSON.stringify(input)) return;
  recorder.recording.inputs.push({ tick, input: { ...input } }); recorder.previous = { ...input };
}
export function createRecorder(seed = SEED_DEFAULT): Recorder { return { recording: { version: 1, seed, inputs: [{ tick: 0, input: { moveX: 0, moveY: 0, interact: false, tool: null, pause: false, restart: false, autoplay: false } }] }, previous: null }; }
export const FIXED_STEP = FIXED_DT;
export const playableHash = fingerprint;
