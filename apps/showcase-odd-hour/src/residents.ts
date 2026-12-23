import { createCountedRng } from "@aura3d/engine";
import {
  clamp,
  type AnomalyMoment,
  type ResidentDefinition,
  type ResidentId,
  type ResidentState,
  type RoutineStop,
  type Vec2
} from "./contract.js";

const stop = (at: number, x: number, z: number, place: string, activity: string): RoutineStop => ({ at, x, z, place, activity });

/**
 * Authored routines are the game's route-local behavior-tree substitute. Each
 * resident samples the same immutable keyframes from the fixed-step clock;
 * there is no engine AI, nav-mesh or nondeterministic steering claim here.
 */
export const RESIDENTS: readonly ResidentDefinition[] = [
  {
    id: "mara",
    name: "Mara Bell",
    job: "Baker",
    pronoun: "she",
    color: "#b85f47",
    accessory: "bread",
    relationship: "Supplies Ines's late typesetting shifts; saves the ends for Oren.",
    routineSummary: ["0:08 · Wait for the bakery bell", "0:27 · Cross the flour market", "0:46 · Deliver Ines's supper"],
    route: [
      stop(0, -6.2, 1.2, "Hearth & Crumb", "Closing the till"),
      stop(8, -6.2, 1.2, "Hearth & Crumb", "Waiting for the bakery bell"),
      stop(14, -6.2, 1.2, "Hearth & Crumb", "Listening for the bakery bell"),
      stop(27, -3.3, 1.5, "Flour market", "Balancing the bread tray"),
      stop(34, -3.3, 1.5, "Flour market", "Dusting flour from the tray"),
      stop(40, -4.6, -2.7, "Printer's Lane", "Taking Ines her supper"),
      stop(46, -5.1, -4.5, "Vale Press", "Sharing supper with Ines"),
      stop(52, -5.1, -4.5, "Vale Press", "Wrapping the empty supper cloth"),
      stop(60, -6.2, 1.2, "Hearth & Crumb", "Returning to the bakery")
    ]
  },
  {
    id: "tomas",
    name: "Tomas Rill",
    job: "Lamplighter",
    pronoun: "he",
    color: "#3f7b80",
    accessory: "lamp",
    relationship: "Oren's oldest friend; tunes the ferry lantern every evening.",
    routineSummary: ["0:08 · Polish the third lantern", "0:27 · Inspect the canal lamps", "0:46 · Tune Oren's ferry lamp"],
    route: [
      stop(0, 4.8, 0.6, "Lantern Walk", "Counting the unlit lamps"),
      stop(8, 4.8, 0.6, "Lantern Walk", "Polishing the third lantern"),
      stop(14, 4.8, 0.6, "Lantern Walk", "Waiting for the wick to cool"),
      stop(27, 3.1, 1.4, "Honey Bridge", "Testing the bridge lantern"),
      stop(34, 3.1, 1.4, "Honey Bridge", "Shielding the lamp flame"),
      stop(40, 5.1, 4.2, "Ferry Steps", "Carrying a spare wick to Oren"),
      stop(46, 5.5, 5.0, "Ferry Steps", "Tuning Oren's ferry lantern"),
      stop(52, 5.5, 5.0, "Ferry Steps", "Lowering the repaired lantern"),
      stop(60, 4.8, 0.6, "Lantern Walk", "Returning along Lantern Walk")
    ]
  },
  {
    id: "sera",
    name: "Sera Venn",
    job: "Floriographer",
    pronoun: "she",
    color: "#71805a",
    accessory: "flowers",
    relationship: "Rents the room above Mara's bakery; crosses Pale Bridge with cuttings.",
    routineSummary: ["0:08 · Mist the night flowers", "0:27 · Choose nine pale stems", "0:46 · Bring Mara moon-mint"],
    route: [
      stop(0, 6.1, 4.5, "Glasshouse", "Turning the night flowers"),
      stop(8, 6.1, 4.5, "Glasshouse", "Misting the night flowers"),
      stop(14, 6.1, 4.5, "Glasshouse", "Listening to the irrigation drip"),
      stop(27, 3.2, -3.1, "Pale Bridge", "Choosing nine pale stems"),
      stop(34, 3.2, -3.1, "Pale Bridge", "Counting the cut stems again"),
      stop(38, 1.4, -3.1, "Pale Bridge", "Crossing with a paper-wrapped bundle"),
      stop(42, -1.5, -3.1, "Pale Bridge", "Crossing toward Printer's Lane"),
      stop(46, -4.2, -4.6, "Vale Press", "Showing Mara the moon-mint"),
      stop(52, -2.0, -3.1, "Pale Bridge", "Returning the empty flower box"),
      stop(56, 1.5, -3.1, "Pale Bridge", "Crossing toward the glasshouse"),
      stop(60, 6.1, 4.5, "Glasshouse", "Returning to the night flowers")
    ]
  },
  {
    id: "oren",
    name: "Oren Wick",
    job: "Ferryman",
    pronoun: "he",
    color: "#445e83",
    accessory: "oar",
    relationship: "Keeps Tomas's lamp oil dry; owes Mara a supper and a story.",
    routineSummary: ["0:08 · Check the ferry knot", "0:27 · Clear the mooring path", "0:46 · Accept Tomas's repaired lamp"],
    route: [
      stop(0, 6.3, 6.2, "Little Ferry", "Checking the stern knot"),
      stop(8, 6.3, 6.2, "Little Ferry", "Checking the ferry knot twice"),
      stop(14, 6.3, 6.2, "Little Ferry", "Watching the canal current"),
      stop(27, 3.6, 3.0, "Ferry Approach", "Clearing the mooring path"),
      stop(34, 3.6, 3.0, "Ferry Approach", "Coiling the same blue rope"),
      stop(40, 5.8, 5.5, "Ferry Steps", "Meeting Tomas for lamp oil"),
      stop(46, 6.1, 5.0, "Ferry Steps", "Accepting Tomas's repaired lamp"),
      stop(52, 6.1, 5.0, "Ferry Steps", "Testing the repaired lamp"),
      stop(60, 6.3, 6.2, "Little Ferry", "Returning to the stern knot")
    ]
  },
  {
    id: "ines",
    name: "Ines Vale",
    job: "Printer",
    pronoun: "she",
    color: "#765a79",
    accessory: "papers",
    relationship: "Prints Mara's labels; Tomas trades her lamp oil for old paper.",
    routineSummary: ["0:08 · Proof the evening gazette", "0:27 · Collect spilled type", "0:46 · Read with Mara at supper"],
    route: [
      stop(0, -6.1, -5.7, "Vale Press", "Setting the evening headline"),
      stop(8, -6.1, -5.7, "Vale Press", "Proofing the evening gazette"),
      stop(14, -6.1, -5.7, "Vale Press", "Waiting for the ink to set"),
      stop(27, -3.8, -2.3, "Printer's Square", "Collecting spilled brass type"),
      stop(34, -3.8, -2.3, "Printer's Square", "Sorting the recovered type"),
      stop(40, -5.7, -4.8, "Vale Press", "Laying two places for supper"),
      stop(46, -5.6, -4.4, "Vale Press", "Reading proofs over Mara's supper"),
      stop(52, -5.6, -4.4, "Vale Press", "Folding the corrected proof"),
      stop(60, -6.1, -5.7, "Vale Press", "Returning to the press")
    ]
  }
] as const;

export const RESIDENT_IDS = RESIDENTS.map((resident) => resident.id) as readonly ResidentId[];
export const RESIDENT_BY_ID = Object.fromEntries(RESIDENTS.map((resident) => [resident.id, resident])) as Record<ResidentId, ResidentDefinition>;

export const ANOMALIES: readonly {
  readonly moment: AnomalyMoment;
  readonly start: number;
  readonly end: number;
  readonly cue: string;
  readonly activity: string;
  readonly title: string;
  readonly detail: string;
}[] = [
  {
    moment: "anticipation",
    start: 8,
    end: 13,
    cue: "0:08–0:13 · Before the ninth bell",
    activity: "Winds a watch before the bell",
    title: "Before the ninth bell",
    detail: "moves before the scheduled bell and checks a pocket watch. Their written routine says to wait for the sound."
  },
  {
    moment: "avoidance",
    start: 28,
    end: 33,
    cue: "0:28–0:33 · The falling inn sign",
    activity: "Steps clear before the sign falls",
    title: "The empty doorway",
    detail: "steps clear two seconds before the inn sign breaks loose. Nobody near them has reacted yet."
  },
  {
    moment: "recognition",
    start: 46,
    end: 51,
    cue: "0:46–0:51 · The unfinished conversation",
    activity: "Answers an unspoken question",
    title: "Yesterday's answer",
    detail: "answers a companion before the question is spoken and mentions having this same conversation yesterday."
  }
] as const;

export interface AnomalyWindow {
  readonly moment: AnomalyMoment;
  readonly start: number;
  readonly end: number;
  readonly index: number;
}

export function anomalyWindowAt(second: number): AnomalyWindow | null {
  const index = ANOMALIES.findIndex((entry) => second >= entry.start && second < entry.end);
  if (index < 0) return null;
  const entry = ANOMALIES[index]!;
  return { moment: entry.moment, start: entry.start, end: entry.end, index };
}

/** Seed determines identity only; schedules remain authored and reproducible. */
export function echoOrderForSeed(seed: number): readonly ResidentId[] {
  const rng = createCountedRng(seed);
  const order = [...RESIDENT_IDS];
  for (let index = order.length - 1; index > 0; index -= 1) {
    const other = rng.int(0, index + 1);
    [order[index], order[other]] = [order[other]!, order[index]!];
  }
  return order;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function basePoseAt(definition: ResidentDefinition, second: number): Omit<ResidentState, "anomaly"> {
  const route = definition.route;
  const time = clamp(second, 0, 60);
  let nextIndex = route.findIndex((stop) => stop.at >= time);
  if (nextIndex <= 0) nextIndex = 1;
  if (nextIndex < 0) nextIndex = route.length - 1;
  const next = route[nextIndex]!;
  const previous = route[nextIndex - 1]!;
  const duration = Math.max(0.0001, next.at - previous.at);
  const raw = clamp((time - previous.at) / duration, 0, 1);
  const t = raw * raw * (3 - 2 * raw);
  const x = lerp(previous.x, next.x, t);
  const z = lerp(previous.z, next.z, t);
  const distance = Math.hypot(next.x - previous.x, next.z - previous.z);
  const moving = distance > 0.05 && raw > 0.001 && raw < 0.999;
  const heading = moving
    ? Math.atan2(next.x - previous.x, next.z - previous.z)
    : Math.atan2(next.x - previous.x || 0, next.z - previous.z || 1);
  return {
    id: definition.id,
    x,
    z,
    heading,
    moving,
    place: moving ? `Toward ${next.place}` : previous.place,
    activity: moving ? previous.activity : previous.activity
  };
}

/** Anomaly offsets are visual and measurable consequences of remembering the loop. */
export function residentPoseAt(definition: ResidentDefinition, second: number, echoId: ResidentId, investigation: number): ResidentState {
  const base = basePoseAt(definition, second);
  if (definition.id !== echoId) return { ...base, anomaly: null };
  const window = anomalyWindowAt(second);
  if (!window) return { ...base, anomaly: null };
  const index = RESIDENT_IDS.indexOf(definition.id);
  const direction = index % 2 === 0 ? 1 : -1;
  let { x, z } = base;
  if (window.moment === "anticipation") {
    const anticipation = clamp((second - window.start) / (window.end - window.start), 0, 1);
    x += direction * anticipation * (0.6 + investigation * 0.12);
  } else if (window.moment === "avoidance") {
    const avoidance = Math.sin(clamp((second - window.start) / (window.end - window.start), 0, 1) * Math.PI);
    x += direction * avoidance * (0.95 + investigation * 0.14);
    z -= avoidance * 0.32;
  }
  const anomaly = ANOMALIES[window.index]!;
  return {
    ...base,
    x,
    z,
    moving: base.moving || window.moment !== "recognition",
    activity: anomaly.activity,
    anomaly: window.moment
  };
}

export function groundHeightAt(point: Vec2): number {
  const northBridge = Math.abs(point.z + 3.1) < 0.88;
  const southBridge = Math.abs(point.z - 3.0) < 0.78;
  return Math.abs(point.x) < 1.55 && (northBridge || southBridge) ? 0.64 : 0.2;
}
