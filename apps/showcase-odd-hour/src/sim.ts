import { createCountedRng } from "@aura3d/engine";
import {
  DEFAULT_SEED,
  EMPTY_INPUT,
  EVENING_FRAMES,
  EVENING_SECONDS,
  INVESTIGATIONS,
  MAX_CLOCK_CHARGE,
  MAX_EVENINGS,
  clamp,
  type AnomalyMoment,
  type CaseTab,
  type EvidenceEntry,
  type GamePhase,
  type JournalEntry,
  type OddHourEvent,
  type OddHourInput,
  type OddHourSim,
  type OddHourState,
  type ResidentId
} from "./contract.js";
import {
  ANOMALIES,
  RESIDENTS,
  RESIDENT_BY_ID,
  RESIDENT_IDS,
  anomalyWindowAt,
  echoOrderForSeed,
  residentPoseAt
} from "./residents.js";

type Mutable<T> = T extends readonly (infer U)[]
  ? Mutable<U>[]
  : T extends object
    ? { -readonly [K in keyof T]: Mutable<T[K]> }
    : T;

type InternalState = Mutable<OddHourState>;

const ROUTINE_DETAILS: Record<AnomalyMoment, { title: string; detail: string; activity: string }> = {
  anticipation: {
    title: "A convenient coincidence",
    detail: "checks the time when the public bell sounds. The movement agrees with the written routine; no foreknowledge is established.",
    activity: "Waits until the public bell"
  },
  avoidance: {
    title: "An ordinary near miss",
    detail: "reacts only after the inn sign cracks loose. The flinch is visible, but it follows the accident instead of predicting it.",
    activity: "Reacts after the sign cracks"
  },
  recognition: {
    title: "Familiar, not remembered",
    detail: "waits for a companion to finish speaking before replying. The conversation matches the normal evening.",
    activity: "Waits for a companion to speak"
  }
};

function emptyNotes(): Record<ResidentId, string[]> {
  return { mara: [], tomas: [], sera: [], oren: [], ines: [] };
}

function objectiveFor(state: InternalState): string {
  if (state.phase === "tutorial") return "Learn the borough's routines. Begin when you are ready.";
  if (state.phase === "revelation") return `${RESIDENT_BY_ID[state.selected]?.name ?? "The Echo"} is identified. Review the outcome, then continue.`;
  if (state.phase === "won") return "The Odd Hour is broken. Every resident can reach tomorrow.";
  if (state.phase === "lost") return "The clock has wound down. Restart to try a new investigation.";
  const mine = state.evidence.filter((entry) => entry.investigation === state.investigation && entry.anomalous);
  const moments = new Set(mine.map((entry) => `${entry.residentId}:${entry.moment}`)).size;
  if (state.casebookOpen && state.caseTab === "present") return "Present two observations from one resident. A wrong accusation costs one clock charge.";
  if (moments >= 2) return "Two looping behaviors recorded. Visit the clockkeeper and present your case.";
  if (moments === 1) return "One impossible behavior recorded. Find a second anomaly from the same resident.";
  const next = ANOMALIES.find((entry) => state.eveningSecond < entry.start);
  return next
    ? `Observe interrupted routines. Next communal moment: ${next.cue.split(" · ")[0]}.`
    : "Review this evening's observations. The borough will repeat in a moment.";
}

function createInitialState(seed: number, echoes: readonly ResidentId[]): InternalState {
  return {
    seed,
    phase: "tutorial",
    investigation: 0,
    solved: 0,
    loop: 1,
    totalEvenings: 1,
    frame: 0,
    totalActiveFrames: 0,
    eveningSecond: 0,
    secondsRemaining: 60,
    charge: MAX_CLOCK_CHARGE,
    selected: "mara",
    followSelected: false,
    casebookOpen: false,
    caseTab: "evidence",
    residents: RESIDENTS.map((resident) => residentPoseAt(resident, 0, echoes[0]!, 0)),
    evidence: [],
    notes: emptyNotes(),
    journal: [{
      id: 1,
      investigation: 0,
      second: 0,
      kind: "system",
      text: "Casebook opened. Five residents. Three evenings. One person remembers."
    }],
    observations: 0,
    objective: "Learn the borough's routines. Begin when you are ready.",
    notice: "Select a resident, follow their route, and observe with E.",
    lastJudgement: null,
    rngDraws: RESIDENT_IDS.length - 1
  };
}

function clone(state: OddHourState): OddHourState {
  return JSON.parse(JSON.stringify(state)) as OddHourState;
}

/** Legal means presentable, not necessarily correct: coincidence can mislead. */
export function evidenceForSuspect(state: OddHourState, suspect: ResidentId): readonly EvidenceEntry[] {
  return state.evidence.filter((entry) => entry.investigation === state.investigation && entry.residentId === suspect);
}

export function canPresentCase(state: OddHourState, suspect: ResidentId): boolean {
  if (state.phase !== "playing" || !RESIDENT_IDS.includes(suspect)) return false;
  const moments = new Set(evidenceForSuspect(state, suspect).map((entry) => entry.moment));
  return moments.size >= 2;
}

export function anomalousEvidenceForSuspect(state: OddHourState, suspect: ResidentId): readonly EvidenceEntry[] {
  return evidenceForSuspect(state, suspect).filter((entry) => entry.anomalous);
}

export function createOddHourSim(initialSeed = DEFAULT_SEED): OddHourSim {
  let seed = initialSeed;
  let echoes = echoOrderForSeed(seed);
  let current = createInitialState(seed, echoes);
  let journalId = current.journal.length;

  function addJournal(kind: JournalEntry["kind"], text: string): void {
    current.journal.push({ id: ++journalId, investigation: current.investigation, second: current.eveningSecond, kind, text });
    if (current.journal.length > 60) current.journal.splice(0, current.journal.length - 60);
  }

  function refresh(): void {
    current.eveningSecond = current.frame / 60;
    current.secondsRemaining = Math.max(0, EVENING_SECONDS - current.eveningSecond);
    current.objective = objectiveFor(current);
  }

  function syncResidents(): void {
    current.residents = RESIDENTS.map((resident) => residentPoseAt(
      resident,
      current.eveningSecond,
      echoes[current.investigation]!,
      current.investigation
    ));
  }

  function changeTab(tab: CaseTab): void {
    current.caseTab = tab;
    current.casebookOpen = true;
    if (tab === "present") {
      current.followSelected = false;
      current.notice = "The clockkeeper will hear any two observations. Make sure they describe the loop, not coincidence.";
    }
  }

  function observe(): readonly OddHourEvent[] {
    const resident = RESIDENT_BY_ID[current.selected];
    current.observations += 1;
    const window = anomalyWindowAt(current.eveningSecond);
    if (!window) {
      const text = `${resident.name}: ${resident.job.toLowerCase()} routine observed at ${current.eveningSecond.toFixed(1)}s. Compare one of the three communal moments instead.`;
      current.notice = text;
      if (!current.notes[resident.id].includes("Baseline routine recorded. Communal moments are 0:08, 0:28 and 0:46.")) {
        current.notes[resident.id].push("Baseline routine recorded. Communal moments are 0:08, 0:28 and 0:46.");
      }
      addJournal("observation", text);
      return [{ type: "observe", text }];
    }

    const observed = current.residents.find((entry) => entry.id === resident.id)!;
    const anomalous = observed.anomaly === window.moment;
    const anomaly = ANOMALIES[window.index]!;
    const routine = ROUTINE_DETAILS[window.moment];
    const detail = anomalous ? `${resident.name} ${anomaly.detail}` : `${resident.name} ${routine.detail}`;
    const id = `${current.investigation}:${resident.id}:${window.moment}`;
    if (!current.evidence.some((entry) => entry.id === id)) {
      const entry: EvidenceEntry = {
        id,
        investigation: current.investigation,
        residentId: resident.id,
        moment: window.moment,
        anomalous,
        title: anomalous ? anomaly.title : routine.title,
        detail,
        observedSecond: Math.round(current.eveningSecond * 100) / 100,
        loop: current.loop
      };
      current.evidence.push(entry);
      const clueLabel = anomalous ? "LOOP ANOMALY" : "ROUTINE MATCH";
      current.notes[resident.id].push(`${anomaly.cue} — ${clueLabel}: ${anomalous ? anomaly.title : routine.title}`);
      addJournal("observation", `${clueLabel} · ${detail}`);
    } else {
      current.notice = `${resident.name}'s ${anomaly.moment} observation is already in the casebook.`;
      return [{ type: "observe", text: current.notice }];
    }
    current.notice = `${anomalous ? "Anomaly" : "Routine"} recorded: ${resident.name} · ${anomalous ? anomaly.title : routine.title}. Open the casebook to compare.`;
    return [{ type: anomalous ? "clue" : "observe", text: current.notice }];
  }

  function accuse(suspect: ResidentId): readonly OddHourEvent[] {
    if (!canPresentCase(current, suspect)) {
      current.lastJudgement = "illegal";
      current.notice = "The clockkeeper needs two different observations of one resident before hearing an accusation. No charge spent.";
      addJournal("judgement", current.notice);
      return [{ type: "denied", text: current.notice }];
    }
    const suspectName = RESIDENT_BY_ID[suspect].name;
    current.selected = suspect;
    if (suspect !== echoes[current.investigation]) {
      current.charge = Math.max(0, current.charge - 1);
      current.lastJudgement = "wrong";
      current.notice = `${suspectName}'s observations were coincidence, not memory. One clock charge lost.`;
      addJournal("judgement", current.notice);
      const wrong: OddHourEvent = { type: "wrong", text: current.notice };
      if (current.charge === 0) {
        current.phase = "lost";
        const loseText = "The last clock charge is spent. The borough forgets your case.";
        addJournal("judgement", loseText);
        current.notice = loseText;
        return [wrong, { type: "lose", text: loseText }];
      }
      return [wrong];
    }

    current.solved = current.investigation + 1;
    current.phase = "revelation";
    current.lastJudgement = "correct";
    current.followSelected = false;
    current.casebookOpen = false;
    current.notice = `${suspectName} remembers. ${INVESTIGATIONS[current.investigation]!.revelation}`;
    addJournal("judgement", `${suspectName} remembers previous loops. Echo sealed.`);
    return [{ type: "correct", text: current.notice }];
  }

  function continueInvestigation(): readonly OddHourEvent[] {
    if (current.phase !== "revelation") return [];
    if (current.solved >= 3) {
      current.phase = "won";
      current.casebookOpen = false;
      current.notice = "The Odd Hour is broken. At 0:60, the hands move onward for the first time.";
      addJournal("system", current.notice);
      return [{ type: "win", text: current.notice }];
    }
    if (current.totalEvenings >= MAX_EVENINGS) {
      current.phase = "lost";
      current.notice = "Five evenings have passed before the final case could begin.";
      return [{ type: "lose", text: current.notice }];
    }
    current.investigation += 1;
    current.totalEvenings += 1;
    current.loop = 1;
    current.frame = 0;
    current.evidence = [];
    current.notes = emptyNotes();
    current.lastJudgement = null;
    current.caseTab = "evidence";
    current.casebookOpen = false;
    current.phase = "playing";
    current.followSelected = false;
    syncResidents();
    const text = `${INVESTIGATIONS[current.investigation]!.title}: ${INVESTIGATIONS[current.investigation]!.brief}`;
    current.notice = text;
    addJournal("system", text);
    return [{ type: "start", text }];
  }

  function step(input: OddHourInput = EMPTY_INPUT): readonly OddHourEvent[] {
    const events: OddHourEvent[] = [];

    if (input.previous || input.next) {
      const index = RESIDENT_IDS.indexOf(current.selected);
      const offset = input.next ? 1 : -1;
      current.selected = RESIDENT_IDS[(index + offset + RESIDENT_IDS.length) % RESIDENT_IDS.length]!;
    } else if (input.select) {
      current.selected = input.select;
    }
    if (input.toggleFollow) current.followSelected = !current.followSelected;
    if (input.toggleCasebook) current.casebookOpen = !current.casebookOpen;
    if (input.tab) changeTab(input.tab);

    if (input.begin && current.phase === "tutorial") {
      current.phase = "playing";
      current.casebookOpen = false;
      current.notice = INVESTIGATIONS[0]!.brief;
      addJournal("system", current.notice);
      events.push({ type: "start", text: current.notice });
    }
    if (input.continue && current.phase === "revelation") events.push(...continueInvestigation());
    if (current.phase === "playing") {
      if (input.inspect) events.push(...observe());
      if (input.accuse) events.push(...accuse(input.accuse));
    }

    if (current.phase === "playing") {
      current.frame += 1;
      current.totalActiveFrames += 1;
      if (current.frame >= EVENING_FRAMES) {
        if (current.totalEvenings >= MAX_EVENINGS) {
          current.frame = EVENING_FRAMES;
          current.phase = "lost";
          current.casebookOpen = false;
          current.followSelected = false;
          current.notice = "Five identical evenings are spent. Without a complete case, the Odd Hour begins again.";
          addJournal("judgement", current.notice);
          events.push({ type: "lose", text: current.notice });
        } else {
          current.frame = 0;
          current.loop += 1;
          current.totalEvenings += 1;
          current.lastJudgement = null;
          current.notice = "The watch clicks back to 0:00. Routes repeat; your evidence remains.";
          addJournal("system", current.notice);
          events.push({ type: "loop", text: current.notice });
        }
      }
    }
    refresh();
    syncResidents();
    return events;
  }

  return {
    state: () => clone(current),
    step,
    reset(nextSeed = seed) {
      seed = nextSeed;
      echoes = echoOrderForSeed(seed);
      // Read and reset the library stream as part of the same seed contract;
      // identity selection above has its own exactly four draws.
      const rng = createCountedRng(seed);
      rng.reset(seed);
      current = createInitialState(seed, echoes);
      journalId = current.journal.length;
    },
    replay(inputs) {
      for (const input of inputs) step(input);
      return clone(current);
    }
  };
}
