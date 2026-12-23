export const FIXED_DT = 1 / 60;
export const EVENING_SECONDS = 60;
export const EVENING_FRAMES = EVENING_SECONDS * 60;
export const MAX_CLOCK_CHARGE = 3;
export const MAX_EVENINGS = 5;
export const DEFAULT_SEED = 7319;

export type ResidentId = "mara" | "tomas" | "sera" | "oren" | "ines";
export type CaseTab = "evidence" | "routines" | "present";
export type GamePhase = "tutorial" | "playing" | "revelation" | "won" | "lost";
export type AnomalyMoment = "anticipation" | "avoidance" | "recognition";
export type Judgement = "illegal" | "wrong" | "correct" | null;

export interface Vec2 {
  readonly x: number;
  readonly z: number;
}

export interface RoutineStop extends Vec2 {
  /** Seconds into the evening. */
  readonly at: number;
  readonly place: string;
  readonly activity: string;
}

export interface ResidentDefinition {
  readonly id: ResidentId;
  readonly name: string;
  readonly job: string;
  readonly pronoun: string;
  readonly color: string;
  readonly accessory: "bread" | "lamp" | "flowers" | "oar" | "papers";
  readonly relationship: string;
  readonly routineSummary: readonly string[];
  readonly route: readonly RoutineStop[];
}

export interface ResidentState extends Vec2 {
  readonly id: ResidentId;
  readonly heading: number;
  readonly moving: boolean;
  readonly place: string;
  readonly activity: string;
  readonly anomaly: AnomalyMoment | null;
}

export interface EvidenceEntry {
  readonly id: string;
  readonly investigation: number;
  readonly residentId: ResidentId;
  readonly moment: AnomalyMoment;
  readonly anomalous: boolean;
  readonly title: string;
  readonly detail: string;
  readonly observedSecond: number;
  readonly loop: number;
}

export interface JournalEntry {
  readonly id: number;
  readonly investigation: number;
  readonly second: number;
  readonly kind: "observation" | "system" | "judgement";
  readonly text: string;
}

export interface OddHourInput {
  readonly select?: ResidentId;
  readonly inspect?: boolean;
  readonly toggleFollow?: boolean;
  readonly toggleCasebook?: boolean;
  readonly tab?: CaseTab;
  readonly begin?: boolean;
  readonly continue?: boolean;
  readonly accuse?: ResidentId;
  readonly previous?: boolean;
  readonly next?: boolean;
}

export interface OddHourState {
  readonly seed: number;
  readonly phase: GamePhase;
  readonly investigation: number;
  readonly solved: number;
  readonly loop: number;
  readonly totalEvenings: number;
  readonly frame: number;
  readonly totalActiveFrames: number;
  readonly eveningSecond: number;
  readonly secondsRemaining: number;
  readonly charge: number;
  readonly selected: ResidentId;
  readonly followSelected: boolean;
  readonly casebookOpen: boolean;
  readonly caseTab: CaseTab;
  readonly residents: readonly ResidentState[];
  readonly evidence: readonly EvidenceEntry[];
  readonly notes: Readonly<Record<ResidentId, readonly string[]>>;
  readonly journal: readonly JournalEntry[];
  readonly observations: number;
  readonly objective: string;
  readonly notice: string;
  readonly lastJudgement: Judgement;
  readonly rngDraws: number;
}

export interface OddHourEvent {
  readonly type: "observe" | "clue" | "loop" | "denied" | "wrong" | "correct" | "win" | "lose" | "start";
  readonly text: string;
}

export interface OddHourSim {
  state(): OddHourState;
  step(input?: OddHourInput): readonly OddHourEvent[];
  reset(seed?: number): void;
  /** Pure script runner used by QA and tests; inputs last one fixed step each. */
  replay(inputs: readonly OddHourInput[]): OddHourState;
}

export const INVESTIGATIONS = [
  {
    title: "I · Borrowed Seconds",
    shortTitle: "Borrowed Seconds",
    brief: "Someone is leaving a breath before the bells. Two independent observations will make the clockkeeper listen.",
    revelation: "The first borrowed memory is sealed. Another resident begins to anticipate the evening."
  },
  {
    title: "II · Familiar Strangers",
    shortTitle: "Familiar Strangers",
    brief: "The Echo is bolder now: interrupted errands and evasions join half-finished conversations. Compare routines before naming anyone.",
    revelation: "The second memory settles. One final Echo is carrying whole conversations across the reset."
  },
  {
    title: "III · The Last Reprise",
    shortTitle: "The Last Reprise",
    brief: "The loop is thinning. Watch for prediction, impossible avoidance, and answers to words not yet spoken. Finish the case before five evenings pass.",
    revelation: "Three memories restored. The borough may finally reach the next minute."
  }
] as const;

export const EMPTY_INPUT: OddHourInput = {};

export function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

export function formatClock(seconds: number): string {
  const whole = Math.max(0, Math.floor(seconds));
  return `0:${String(whole).padStart(2, "0")}`;
}
