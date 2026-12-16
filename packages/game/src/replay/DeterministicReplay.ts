/**
 * Deterministic input recording, canonical state hashing, and frame-locked replay
 * for `@aura3d/game` (`@aura3d/engine/game`).
 */

import { GameRng } from "../feel/rng.js";

/** Schema identifier embedded in every serialized replay recording. */
export const REPLAY_SCHEMA = "aura3d.game-replay/1" as const;

export type GameReplayEventKind = "key" | "pointer" | "action";

export interface GameReplayEvent {
  readonly frame: number;
  readonly time: number;
  readonly kind: GameReplayEventKind;
  readonly code?: string;
  readonly action?: string;
  readonly pressed?: boolean;
  readonly value?: number;
  readonly x?: number;
  readonly y?: number;
  readonly button?: number;
}

export interface GameReplayCheckpoint {
  readonly frame: number;
  readonly hash: string;
  readonly summary?: Readonly<Record<string, number | string | boolean>>;
}

export interface GameReplayRecording {
  readonly schema: typeof REPLAY_SCHEMA;
  readonly gameId: string;
  readonly seed: number;
  readonly fixedDt: number;
  readonly createdAt: string;
  readonly frameCount: number;
  readonly events: readonly GameReplayEvent[];
  readonly checkpoints: readonly GameReplayCheckpoint[];
}

export interface GameReplayFrameSource {
  onFrame(callback: (frame: { readonly dt: number; readonly frame?: number; readonly time?: number }) => void): () => void;
}

export interface GameRecorderOptions {
  readonly gameId?: string;
  readonly seed?: number;
  readonly fixedDt?: number;
  /** Optional app or runtime exposing `onFrame` to advance frames automatically. */
  readonly app?: GameReplayFrameSource;
  /** Optional DOM EventTarget (canvas, element, or window) to capture pointer/key events from. */
  readonly target?: EventTarget | null;
  /** Optional dedicated keyboard EventTarget override. */
  readonly keyTarget?: EventTarget | null;
  /** Attach DOM keydown/keyup/pointerdown/pointerup/pointermove listeners (default true when a DOM target exists). */
  readonly attachDom?: boolean;
  /** Optional ISO timestamp override for deterministic metadata in tests. */
  readonly createdAt?: string;
}

export interface GameReplayRecorder {
  readonly active: boolean;
  readonly frame: number;
  readonly time: number;
  readonly seed: number;
  readonly gameId: string;
  advanceFrame(dt?: number): number;
  recordKey(code: string, pressed: boolean): GameReplayEvent | undefined;
  recordAction(action: string, value?: number): GameReplayEvent | undefined;
  recordPointer(x: number, y: number, button?: number, pressed?: boolean): GameReplayEvent | undefined;
  checkpoint(state: unknown, summary?: Readonly<Record<string, number | string | boolean>>): GameReplayCheckpoint | undefined;
  stop(): GameReplayRecording;
  toJSON(): string;
}

export interface GameReplayCheckpointMismatch {
  readonly frame: number;
  readonly expectedHash: string;
  readonly actualHash: string;
  readonly summary?: Readonly<Record<string, number | string | boolean>>;
}

export interface GameReplayCheckpointVerification {
  readonly frame: number;
  readonly hasCheckpoint: boolean;
  readonly matched: boolean;
  readonly expectedHash?: string;
  readonly actualHash?: string;
}

export interface GameReplayStepContext {
  readonly frame: number;
  readonly dt: number;
  readonly events: readonly GameReplayEvent[];
  readonly rng: GameRng;
}

export interface GameReplayResult {
  readonly ok: boolean;
  readonly gameId: string;
  readonly seed: number;
  readonly framesReplayed: number;
  readonly eventsDispatched: number;
  readonly checkpointsMatched: number;
  readonly checkpointsTotal: number;
  readonly deterministic: boolean;
  readonly mismatches: readonly GameReplayCheckpointMismatch[];
  readonly cancelled?: boolean;
}

export interface GameReplayOptions {
  /** Invoked for each event dispatched on its recorded frame. */
  readonly onEvent?: (event: GameReplayEvent) => void;
  /** Optional DOM target to dispatch synthetic KeyboardEvent / PointerEvent onto. */
  readonly target?: EventTarget | null;
  /** Optional app/runtime with `onFrame` for `playRealtime`. */
  readonly app?: GameReplayFrameSource;
  /** Optional state reader used during realtime replay to verify checkpoints. */
  readonly getState?: () => unknown;
  /** Optional per-frame simulation callback used during realtime replay. */
  readonly onFrame?: (ctx: GameReplayStepContext) => unknown;
}

export interface GameReplayRealtimeOptions {
  /** Playback speed multiplier (default `1`). */
  readonly speed?: number;
  /** Override app/runtime `onFrame` driver for realtime playback. */
  readonly app?: GameReplayFrameSource;
  /** Per-event listener for this playback. */
  readonly onEvent?: (event: GameReplayEvent) => void;
  /** Per-frame simulation callback for this playback. */
  readonly onFrame?: (ctx: GameReplayStepContext) => unknown;
  /** Optional state getter called at checkpoint frames. */
  readonly getState?: () => unknown;
}

export interface GameReplayRealtimePromise extends Promise<GameReplayResult> {
  cancel(): void;
}

export interface GameReplayController {
  readonly recording: GameReplayRecording;
  readonly rng: GameRng;
  readonly currentFrame: number;
  readonly done: boolean;
  stepFrame(dispatch?: (event: GameReplayEvent) => void): readonly GameReplayEvent[];
  verifyCheckpoint(frame: number, state: unknown): GameReplayCheckpointVerification;
  runHeadless(stepFn: (ctx: GameReplayStepContext) => unknown): GameReplayResult;
  playRealtime(options?: GameReplayRealtimeOptions): GameReplayRealtimePromise;
  reset(): void;
  getResult(): GameReplayResult;
}

const FNV_OFFSET_64 = 0xcbf29ce484222325n;
const FNV_PRIME_64 = 0x100000001b3n;
const FNV_MASK_64 = 0xffffffffffffffffn;
const DEFAULT_FIXED_DT = 1 / 60;

function roundCleanNumber(value: number): number {
  if (value === 0 || Math.abs(value) < 1e-12) return 0;
  const abs = Math.abs(value);
  let normalized: number;
  if (abs >= 1e6) {
    normalized = Number(value.toPrecision(12));
  } else if (abs >= 1e-9) {
    normalized = Math.round(value * 1e9) / 1e9;
  } else {
    normalized = Number(value.toPrecision(9));
  }
  return Object.is(normalized, -0) ? 0 : normalized;
}

function roundTime(seconds: number): number {
  if (!Number.isFinite(seconds) || seconds === 0) return 0;
  const rounded = Math.round(seconds * 1e9) / 1e9;
  return Object.is(rounded, -0) ? 0 : rounded;
}

function canonicalizeValue(value: unknown, ancestors: Set<object>): string {
  if (value === null) return "null";
  if (value === undefined) return "undefined";

  const valueType = typeof value;
  if (valueType === "boolean") return value ? "true" : "false";
  if (valueType === "string") return JSON.stringify(value);
  if (valueType === "bigint") return JSON.stringify(`${value}n`);
  if (valueType === "number") {
    const num = value as number;
    if (Number.isNaN(num)) return '"__NaN__"';
    if (num === Number.POSITIVE_INFINITY) return '"__Infinity__"';
    if (num === Number.NEGATIVE_INFINITY) return '"__-Infinity__"';
    return String(roundCleanNumber(num));
  }
  if (valueType !== "object") return "null";

  const obj = value as object;
  if (ancestors.has(obj)) return '"__Circular__"';

  if (obj instanceof Date) {
    const iso = Number.isNaN(obj.getTime()) ? "__InvalidDate__" : obj.toISOString();
    return `{"__date__":${JSON.stringify(iso)}}`;
  }

  ancestors.add(obj);
  try {
    if (Array.isArray(obj)) {
      const items = new Array<string>(obj.length);
      for (let i = 0; i < obj.length; i += 1) {
        const el = obj[i];
        items[i] = el === undefined || typeof el === "function" || typeof el === "symbol"
          ? "null"
          : canonicalizeValue(el, ancestors);
      }
      return `[${items.join(",")}]`;
    }

    if (ArrayBuffer.isView(obj)) {
      const typed = obj as unknown as ArrayLike<number | bigint>;
      const items: string[] = [];
      for (let i = 0; i < typed.length; i += 1) {
        items.push(canonicalizeValue(typed[i], ancestors));
      }
      return `[${items.join(",")}]`;
    }

    if (obj instanceof Map) {
      const entries: Array<[string, string]> = [];
      for (const [k, v] of obj.entries()) {
        entries.push([canonicalizeValue(k, ancestors), canonicalizeValue(v, ancestors)]);
      }
      entries.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
      return `{"__map__":[${entries.map(([k, v]) => `[${k},${v}]`).join(",")}]}`;
    }

    if (obj instanceof Set) {
      const items: string[] = [];
      for (const item of obj.values()) {
        items.push(canonicalizeValue(item, ancestors));
      }
      items.sort();
      return `{"__set__":[${items.join(",")}]}`;
    }

    const record = obj as Record<string, unknown>;
    const keys = Object.keys(record).sort();
    const parts: string[] = [];
    for (let i = 0; i < keys.length; i += 1) {
      const key = keys[i]!;
      const prop = record[key];
      if (prop === undefined || typeof prop === "function" || typeof prop === "symbol") {
        continue;
      }
      parts.push(`${JSON.stringify(key)}:${canonicalizeValue(prop, ancestors)}`);
    }
    return `{${parts.join(",")}}`;
  } finally {
    ancestors.delete(obj);
  }
}

function fnv1a64Hex(input: string): string {
  let hash = FNV_OFFSET_64;
  const feedByte = (byte: number): void => {
    hash ^= BigInt(byte & 0xff);
    hash = (hash * FNV_PRIME_64) & FNV_MASK_64;
  };

  for (let i = 0; i < input.length; i += 1) {
    let codePoint = input.charCodeAt(i);
    if (codePoint >= 0xd800 && codePoint <= 0xdbff && i + 1 < input.length) {
      const next = input.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        codePoint = 0x10000 + ((codePoint - 0xd800) << 10) + (next - 0xdc00);
        i += 1;
      }
    }
    if (codePoint < 0x80) {
      feedByte(codePoint);
    } else if (codePoint < 0x800) {
      feedByte(0xc0 | (codePoint >> 6));
      feedByte(0x80 | (codePoint & 0x3f));
    } else if (codePoint < 0x10000) {
      feedByte(0xe0 | (codePoint >> 12));
      feedByte(0x80 | ((codePoint >> 6) & 0x3f));
      feedByte(0x80 | (codePoint & 0x3f));
    } else {
      feedByte(0xf0 | (codePoint >> 18));
      feedByte(0x80 | ((codePoint >> 12) & 0x3f));
      feedByte(0x80 | ((codePoint >> 6) & 0x3f));
      feedByte(0x80 | (codePoint & 0x3f));
    }
  }

  return hash.toString(16).padStart(16, "0");
}

/**
 * Computes a deterministic 64-bit FNV-1a hex hash over a canonical JSON representation of `state`.
 *
 * Handles nested objects with sorted keys, cleanly rounded finite numbers (eliminating `-0` and
 * sub-1e-12 floating-point drift), arrays, typed arrays, Maps/Sets, primitives, circular references,
 * and `NaN` / `Infinity` / `-Infinity` safely.
 */
export function hashReplayState(state: unknown): string {
  const canonical = canonicalizeValue(state, new Set<object>());
  return fnv1a64Hex(canonical);
}

function cloneSummary(
  summary: Readonly<Record<string, number | string | boolean>> | undefined
): Readonly<Record<string, number | string | boolean>> | undefined {
  if (summary === undefined) return undefined;
  const out: Record<string, number | string | boolean> = {};
  for (const key of Object.keys(summary).sort()) {
    const val = summary[key];
    if (typeof val === "number" || typeof val === "string" || typeof val === "boolean") {
      out[key] = val;
    }
  }
  return Object.freeze(out);
}

function freezeEvent(event: GameReplayEvent): GameReplayEvent {
  return Object.freeze({ ...event });
}

function freezeCheckpoint(checkpoint: GameReplayCheckpoint): GameReplayCheckpoint {
  return Object.freeze({
    frame: checkpoint.frame,
    hash: checkpoint.hash,
    ...(checkpoint.summary !== undefined ? { summary: cloneSummary(checkpoint.summary) } : {})
  });
}

function freezeRecording(recording: GameReplayRecording): GameReplayRecording {
  return Object.freeze({
    schema: REPLAY_SCHEMA,
    gameId: recording.gameId,
    seed: recording.seed,
    fixedDt: recording.fixedDt,
    createdAt: recording.createdAt,
    frameCount: recording.frameCount,
    events: Object.freeze(recording.events.map(freezeEvent)),
    checkpoints: Object.freeze(recording.checkpoints.map(freezeCheckpoint))
  });
}

function hasEventListenerApi(target: unknown): target is EventTarget {
  return (
    typeof target === "object" &&
    target !== null &&
    typeof (target as EventTarget).addEventListener === "function" &&
    typeof (target as EventTarget).removeEventListener === "function"
  );
}

/**
 * Creates a deterministic input and checkpoint recorder.
 *
 * Optionally hooks `app.onFrame` to advance the frame counter automatically and attaches DOM
 * keyboard/pointer listeners when running in a browser (or against an explicit `target`).
 */
export function createInputRecorder(options: GameRecorderOptions = {}): GameReplayRecorder {
  const gameId = options.gameId ?? "aura3d-game";
  const seed = typeof options.seed === "number" && Number.isFinite(options.seed) ? options.seed : 0;
  const fixedDt = typeof options.fixedDt === "number" && Number.isFinite(options.fixedDt) && options.fixedDt > 0
    ? options.fixedDt
    : DEFAULT_FIXED_DT;
  const createdAt = options.createdAt ?? new Date().toISOString();

  let active = true;
  let frame = 0;
  let time = 0;
  let framesAdvanced = 0;
  const events: GameReplayEvent[] = [];
  const checkpoints: GameReplayCheckpoint[] = [];
  let frozenResult: GameReplayRecording | undefined;
  const cleanups: Array<() => void> = [];

  const advanceFrame = (dt?: number): number => {
    if (!active) return frame;
    const stepDt = typeof dt === "number" && Number.isFinite(dt) && dt >= 0 ? dt : fixedDt;
    frame += 1;
    framesAdvanced += 1;
    time = roundTime(time + stepDt);
    return frame;
  };

  const recordKey = (code: string, pressed: boolean): GameReplayEvent | undefined => {
    if (!active) return undefined;
    const event: GameReplayEvent = freezeEvent({
      frame,
      time,
      kind: "key",
      code,
      pressed: Boolean(pressed)
    });
    events.push(event);
    return event;
  };

  const recordAction = (action: string, value?: number): GameReplayEvent | undefined => {
    if (!active) return undefined;
    const event: GameReplayEvent = freezeEvent({
      frame,
      time,
      kind: "action",
      action,
      ...(value !== undefined ? { value } : {})
    });
    events.push(event);
    return event;
  };

  const recordPointer = (
    x: number,
    y: number,
    button?: number,
    pressed?: boolean
  ): GameReplayEvent | undefined => {
    if (!active) return undefined;
    const event: GameReplayEvent = freezeEvent({
      frame,
      time,
      kind: "pointer",
      x: roundCleanNumber(x),
      y: roundCleanNumber(y),
      ...(button !== undefined ? { button } : {}),
      ...(pressed !== undefined ? { pressed } : {})
    });
    events.push(event);
    return event;
  };

  const checkpoint = (
    state: unknown,
    summary?: Readonly<Record<string, number | string | boolean>>
  ): GameReplayCheckpoint | undefined => {
    if (!active) return undefined;
    const cp: GameReplayCheckpoint = freezeCheckpoint({
      frame,
      hash: hashReplayState(state),
      ...(summary !== undefined ? { summary } : {})
    });
    checkpoints.push(cp);
    return cp;
  };

  if (options.app !== undefined && typeof options.app.onFrame === "function") {
    const detachFrame = options.app.onFrame((f) => {
      if (!active) return;
      advanceFrame(f.dt);
    });
    cleanups.push(detachFrame);
  }

  const winTarget: EventTarget | undefined =
    typeof window !== "undefined" && hasEventListenerApi(window) ? window : undefined;
  const shouldAttachDom =
    options.attachDom !== undefined
      ? options.attachDom
      : options.target !== null && (hasEventListenerApi(options.target) || winTarget !== undefined);

  if (shouldAttachDom) {
    const pointerTarget: EventTarget | undefined =
      options.target === null
        ? undefined
        : hasEventListenerApi(options.target)
          ? options.target
          : winTarget;

    const keyTargets: EventTarget[] = [];
    if (options.keyTarget !== undefined) {
      if (hasEventListenerApi(options.keyTarget)) keyTargets.push(options.keyTarget);
    } else {
      if (hasEventListenerApi(options.target)) keyTargets.push(options.target);
      if (winTarget !== undefined && !keyTargets.includes(winTarget)) keyTargets.push(winTarget);
    }

    const seenEvents = new WeakSet<Event>();
    const onKeyDown = (raw: Event): void => {
      if (!active || seenEvents.has(raw)) return;
      const ev = raw as KeyboardEvent;
      if (ev.repeat) return;
      seenEvents.add(raw);
      const code = ev.code || ev.key || "";
      if (code) recordKey(code, true);
    };
    const onKeyUp = (raw: Event): void => {
      if (!active || seenEvents.has(raw)) return;
      const ev = raw as KeyboardEvent;
      seenEvents.add(raw);
      const code = ev.code || ev.key || "";
      if (code) recordKey(code, false);
    };

    for (const kt of keyTargets) {
      kt.addEventListener("keydown", onKeyDown);
      kt.addEventListener("keyup", onKeyUp);
      cleanups.push(() => {
        kt.removeEventListener("keydown", onKeyDown);
        kt.removeEventListener("keyup", onKeyUp);
      });
    }

    if (pointerTarget !== undefined) {
      const readCoords = (raw: Event): { x: number; y: number; button: number } => {
        const ev = raw as PointerEvent;
        const x = typeof ev.clientX === "number" && Number.isFinite(ev.clientX) ? ev.clientX : 0;
        const y = typeof ev.clientY === "number" && Number.isFinite(ev.clientY) ? ev.clientY : 0;
        const button = typeof ev.button === "number" && Number.isFinite(ev.button) ? ev.button : 0;
        return { x, y, button };
      };
      const onPointerDown = (raw: Event): void => {
        if (!active) return;
        const { x, y, button } = readCoords(raw);
        recordPointer(x, y, button, true);
      };
      const onPointerUp = (raw: Event): void => {
        if (!active) return;
        const { x, y, button } = readCoords(raw);
        recordPointer(x, y, button, false);
      };
      const onPointerMove = (raw: Event): void => {
        if (!active) return;
        const { x, y, button } = readCoords(raw);
        recordPointer(x, y, button);
      };

      pointerTarget.addEventListener("pointerdown", onPointerDown);
      pointerTarget.addEventListener("pointerup", onPointerUp);
      pointerTarget.addEventListener("pointermove", onPointerMove);
      cleanups.push(() => {
        pointerTarget.removeEventListener("pointerdown", onPointerDown);
        pointerTarget.removeEventListener("pointerup", onPointerUp);
        pointerTarget.removeEventListener("pointermove", onPointerMove);
      });
    }
  }

  const buildSnapshot = (): GameReplayRecording => {
    let maxEventFrame = -1;
    for (let i = 0; i < events.length; i += 1) {
      if (events[i]!.frame > maxEventFrame) maxEventFrame = events[i]!.frame;
    }
    let maxCheckpointFrame = -1;
    for (let i = 0; i < checkpoints.length; i += 1) {
      if (checkpoints[i]!.frame > maxCheckpointFrame) maxCheckpointFrame = checkpoints[i]!.frame;
    }
    const frameCount = framesAdvanced > 0
      ? Math.max(framesAdvanced, maxEventFrame + 1)
      : (events.length > 0 || checkpoints.length > 0 ? Math.max(maxEventFrame, maxCheckpointFrame) + 1 : 0);

    return freezeRecording({
      schema: REPLAY_SCHEMA,
      gameId,
      seed,
      fixedDt,
      createdAt,
      frameCount,
      events,
      checkpoints
    });
  };

  const stop = (): GameReplayRecording => {
    if (!active && frozenResult !== undefined) return frozenResult;
    active = false;
    while (cleanups.length > 0) {
      const fn = cleanups.pop()!;
      try {
        fn();
      } catch {
        /* best-effort listener teardown */
      }
    }
    frozenResult = buildSnapshot();
    return frozenResult;
  };

  return {
    get active() {
      return active;
    },
    get frame() {
      return frame;
    },
    get time() {
      return time;
    },
    get seed() {
      return seed;
    },
    get gameId() {
      return gameId;
    },
    advanceFrame,
    recordKey,
    recordAction,
    recordPointer,
    checkpoint,
    stop,
    toJSON(): string {
      return serializeReplayRecording(frozenResult ?? buildSnapshot());
    }
  };
}

function validateReplayRecordingObject(value: unknown): GameReplayRecording {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error("REPLAY_INVALID_RECORDING_V1: Replay recording must be a JSON object.");
  }
  const raw = value as Record<string, unknown>;
  if (raw.schema !== REPLAY_SCHEMA) {
    throw new Error(
      `REPLAY_INVALID_SCHEMA_V1: Expected schema "${REPLAY_SCHEMA}", received ${JSON.stringify(raw.schema)}.`
    );
  }
  if (typeof raw.gameId !== "string" || raw.gameId.length === 0) {
    throw new Error("REPLAY_INVALID_FIELD_V1: Replay recording requires a non-empty string 'gameId'.");
  }
  if (typeof raw.seed !== "number" || !Number.isFinite(raw.seed)) {
    throw new Error("REPLAY_INVALID_FIELD_V1: Replay recording requires a finite numeric 'seed'.");
  }
  if (typeof raw.fixedDt !== "number" || !Number.isFinite(raw.fixedDt) || raw.fixedDt <= 0) {
    throw new Error("REPLAY_INVALID_FIELD_V1: Replay recording requires a positive finite 'fixedDt'.");
  }
  if (typeof raw.createdAt !== "string") {
    throw new Error("REPLAY_INVALID_FIELD_V1: Replay recording requires a string 'createdAt'.");
  }
  if (typeof raw.frameCount !== "number" || !Number.isInteger(raw.frameCount) || raw.frameCount < 0) {
    throw new Error("REPLAY_INVALID_FIELD_V1: Replay recording requires a non-negative integer 'frameCount'.");
  }
  if (!Array.isArray(raw.events)) {
    throw new Error("REPLAY_INVALID_FIELD_V1: Replay recording requires an 'events' array.");
  }
  if (!Array.isArray(raw.checkpoints)) {
    throw new Error("REPLAY_INVALID_FIELD_V1: Replay recording requires a 'checkpoints' array.");
  }

  const parsedEvents: GameReplayEvent[] = [];
  for (let i = 0; i < raw.events.length; i += 1) {
    const item = raw.events[i];
    if (typeof item !== "object" || item === null || Array.isArray(item)) {
      throw new Error(`REPLAY_INVALID_EVENT_V1: Event at index ${i} must be an object.`);
    }
    const ev = item as Record<string, unknown>;
    if (typeof ev.frame !== "number" || !Number.isInteger(ev.frame) || ev.frame < 0) {
      throw new Error(`REPLAY_INVALID_EVENT_V1: Event at index ${i} requires a non-negative integer 'frame'.`);
    }
    if (typeof ev.time !== "number" || !Number.isFinite(ev.time)) {
      throw new Error(`REPLAY_INVALID_EVENT_V1: Event at index ${i} requires a finite numeric 'time'.`);
    }
    if (ev.kind !== "key" && ev.kind !== "pointer" && ev.kind !== "action") {
      throw new Error(`REPLAY_INVALID_EVENT_V1: Event at index ${i} has invalid kind ${JSON.stringify(ev.kind)}.`);
    }
    if (ev.code !== undefined && typeof ev.code !== "string") {
      throw new Error(`REPLAY_INVALID_EVENT_V1: Event at index ${i} field 'code' must be a string.`);
    }
    if (ev.action !== undefined && typeof ev.action !== "string") {
      throw new Error(`REPLAY_INVALID_EVENT_V1: Event at index ${i} field 'action' must be a string.`);
    }
    if (ev.pressed !== undefined && typeof ev.pressed !== "boolean") {
      throw new Error(`REPLAY_INVALID_EVENT_V1: Event at index ${i} field 'pressed' must be a boolean.`);
    }
    if (ev.value !== undefined && (typeof ev.value !== "number" || !Number.isFinite(ev.value))) {
      throw new Error(`REPLAY_INVALID_EVENT_V1: Event at index ${i} field 'value' must be a finite number.`);
    }
    if (ev.x !== undefined && (typeof ev.x !== "number" || !Number.isFinite(ev.x))) {
      throw new Error(`REPLAY_INVALID_EVENT_V1: Event at index ${i} field 'x' must be a finite number.`);
    }
    if (ev.y !== undefined && (typeof ev.y !== "number" || !Number.isFinite(ev.y))) {
      throw new Error(`REPLAY_INVALID_EVENT_V1: Event at index ${i} field 'y' must be a finite number.`);
    }
    if (ev.button !== undefined && (typeof ev.button !== "number" || !Number.isFinite(ev.button))) {
      throw new Error(`REPLAY_INVALID_EVENT_V1: Event at index ${i} field 'button' must be a finite number.`);
    }
    parsedEvents.push({
      frame: ev.frame,
      time: ev.time,
      kind: ev.kind,
      ...(ev.code !== undefined ? { code: ev.code } : {}),
      ...(ev.action !== undefined ? { action: ev.action } : {}),
      ...(ev.pressed !== undefined ? { pressed: ev.pressed } : {}),
      ...(ev.value !== undefined ? { value: ev.value } : {}),
      ...(ev.x !== undefined ? { x: ev.x } : {}),
      ...(ev.y !== undefined ? { y: ev.y } : {}),
      ...(ev.button !== undefined ? { button: ev.button } : {})
    });
  }

  const parsedCheckpoints: GameReplayCheckpoint[] = [];
  for (let i = 0; i < raw.checkpoints.length; i += 1) {
    const item = raw.checkpoints[i];
    if (typeof item !== "object" || item === null || Array.isArray(item)) {
      throw new Error(`REPLAY_INVALID_CHECKPOINT_V1: Checkpoint at index ${i} must be an object.`);
    }
    const cp = item as Record<string, unknown>;
    if (typeof cp.frame !== "number" || !Number.isInteger(cp.frame) || cp.frame < 0) {
      throw new Error(`REPLAY_INVALID_CHECKPOINT_V1: Checkpoint at index ${i} requires a non-negative integer 'frame'.`);
    }
    if (typeof cp.hash !== "string" || cp.hash.length === 0) {
      throw new Error(`REPLAY_INVALID_CHECKPOINT_V1: Checkpoint at index ${i} requires a non-empty string 'hash'.`);
    }
    let summary: Record<string, number | string | boolean> | undefined;
    if (cp.summary !== undefined) {
      if (typeof cp.summary !== "object" || cp.summary === null || Array.isArray(cp.summary)) {
        throw new Error(`REPLAY_INVALID_CHECKPOINT_V1: Checkpoint at index ${i} field 'summary' must be an object.`);
      }
      summary = {};
      for (const [k, v] of Object.entries(cp.summary as Record<string, unknown>)) {
        if (typeof v !== "number" && typeof v !== "string" && typeof v !== "boolean") {
          throw new Error(
            `REPLAY_INVALID_CHECKPOINT_V1: Checkpoint at index ${i} summary.${k} must be number, string, or boolean.`
          );
        }
        summary[k] = v;
      }
    }
    parsedCheckpoints.push({
      frame: cp.frame,
      hash: cp.hash,
      ...(summary !== undefined ? { summary } : {})
    });
  }

  return freezeRecording({
    schema: REPLAY_SCHEMA,
    gameId: raw.gameId,
    seed: raw.seed,
    fixedDt: raw.fixedDt,
    createdAt: raw.createdAt,
    frameCount: raw.frameCount,
    events: parsedEvents,
    checkpoints: parsedCheckpoints
  });
}

/** Serializes a validated replay recording to a JSON string. */
export function serializeReplayRecording(recording: GameReplayRecording): string {
  const validated = validateReplayRecordingObject(recording);
  return JSON.stringify(validated);
}

/** Parses and validates a JSON replay recording string. */
export function parseReplayRecording(json: string): GameReplayRecording {
  if (typeof json !== "string") {
    throw new Error("REPLAY_INVALID_JSON_V1: Expected a JSON string.");
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch (error) {
    throw new Error(`REPLAY_INVALID_JSON_V1: Failed to parse replay JSON: ${String(error)}`);
  }
  return validateReplayRecordingObject(parsed);
}

function dispatchSyntheticDomEvent(target: EventTarget, event: GameReplayEvent): void {
  if (typeof target.dispatchEvent !== "function") return;
  try {
    if (event.kind === "key") {
      const type = event.pressed ? "keydown" : "keyup";
      const code = event.code ?? "";
      const domEvent = typeof KeyboardEvent === "function"
        ? new KeyboardEvent(type, { code, key: code, bubbles: true, cancelable: true })
        : typeof CustomEvent === "function"
          ? new CustomEvent(type, { detail: event, bubbles: true, cancelable: true })
          : new Event(type, { bubbles: true, cancelable: true });
      target.dispatchEvent(domEvent);
      return;
    }
    if (event.kind === "pointer") {
      const type = event.pressed === true
        ? "pointerdown"
        : event.pressed === false
          ? "pointerup"
          : "pointermove";
      const init = {
        clientX: event.x ?? 0,
        clientY: event.y ?? 0,
        button: event.button ?? 0,
        bubbles: true,
        cancelable: true
      };
      const domEvent = typeof PointerEvent === "function"
        ? new PointerEvent(type, init)
        : typeof MouseEvent === "function"
          ? new MouseEvent(type, init)
          : typeof CustomEvent === "function"
            ? new CustomEvent(type, { detail: event, bubbles: true, cancelable: true })
            : new Event(type, { bubbles: true, cancelable: true });
      target.dispatchEvent(domEvent);
      return;
    }
    if (event.kind === "action" && typeof CustomEvent === "function") {
      target.dispatchEvent(new CustomEvent("aura3d:replay-action", { detail: event, bubbles: true }));
    }
  } catch {
    /* ignore synthetic dispatch errors in minimal test mocks */
  }
}

/**
 * Creates a deterministic replay controller for a recorded game session.
 *
 * Supports frame-by-frame manual stepping (`stepFrame`), synchronous headless verification
 * (`runHeadless`), and realtime playback (`playRealtime`) with cancellation.
 */
export function createDeterministicReplayer(
  recordingInput: GameReplayRecording,
  options: GameReplayOptions = {}
): GameReplayController {
  const recording = validateReplayRecordingObject(recordingInput);

  const eventsByFrame = new Map<number, GameReplayEvent[]>();
  for (let i = 0; i < recording.events.length; i += 1) {
    const ev = recording.events[i]!;
    let bucket = eventsByFrame.get(ev.frame);
    if (bucket === undefined) {
      bucket = [];
      eventsByFrame.set(ev.frame, bucket);
    }
    bucket.push(ev);
  }

  interface IndexedCheckpoint {
    readonly index: number;
    readonly checkpoint: GameReplayCheckpoint;
  }
  const checkpointsByFrame = new Map<number, IndexedCheckpoint[]>();
  for (let i = 0; i < recording.checkpoints.length; i += 1) {
    const cp = recording.checkpoints[i]!;
    let bucket = checkpointsByFrame.get(cp.frame);
    if (bucket === undefined) {
      bucket = [];
      checkpointsByFrame.set(cp.frame, bucket);
    }
    bucket.push({ index: i, checkpoint: cp });
  }

  let cursor = 0;
  let rng = new GameRng(recording.seed);
  let framesReplayed = 0;
  let eventsDispatched = 0;
  let checkedIndices = new Set<number>();
  let matchedIndices = new Set<number>();
  let mismatches: GameReplayCheckpointMismatch[] = [];

  const resetState = (): void => {
    cursor = 0;
    rng = new GameRng(recording.seed);
    framesReplayed = 0;
    eventsDispatched = 0;
    checkedIndices = new Set<number>();
    matchedIndices = new Set<number>();
    mismatches = [];
  };

  const dispatchFrameEvents = (
    frame: number,
    extraDispatch?: (event: GameReplayEvent) => void
  ): readonly GameReplayEvent[] => {
    const frameEvents = eventsByFrame.get(frame);
    if (frameEvents === undefined || frameEvents.length === 0) return Object.freeze([]);
    for (let i = 0; i < frameEvents.length; i += 1) {
      const ev = frameEvents[i]!;
      eventsDispatched += 1;
      extraDispatch?.(ev);
      options.onEvent?.(ev);
      if (options.target !== undefined && options.target !== null) {
        dispatchSyntheticDomEvent(options.target, ev);
      }
    }
    return Object.freeze([...frameEvents]);
  };

  const verifyCheckpointAt = (frame: number, state: unknown): GameReplayCheckpointVerification => {
    const list = checkpointsByFrame.get(frame);
    if (list === undefined || list.length === 0) {
      return { frame, hasCheckpoint: false, matched: true };
    }
    const actualHash = hashReplayState(state);
    let allMatched = true;
    let firstExpected = list[0]!.checkpoint.hash;
    for (let i = 0; i < list.length; i += 1) {
      const { index, checkpoint: cp } = list[i]!;
      const isMatch = actualHash === cp.hash;
      if (!checkedIndices.has(index)) {
        checkedIndices.add(index);
        if (isMatch) {
          matchedIndices.add(index);
        } else {
          mismatches.push(
            Object.freeze({
              frame,
              expectedHash: cp.hash,
              actualHash,
              ...(cp.summary !== undefined ? { summary: cp.summary } : {})
            })
          );
        }
      }
      if (!isMatch) {
        allMatched = false;
        firstExpected = cp.hash;
      }
    }
    return {
      frame,
      hasCheckpoint: true,
      matched: allMatched,
      expectedHash: firstExpected,
      actualHash
    };
  };

  const buildResult = (cancelled = false): GameReplayResult => {
    const deterministic = mismatches.length === 0;
    const ok = !cancelled && deterministic;
    return Object.freeze({
      ok,
      gameId: recording.gameId,
      seed: recording.seed,
      framesReplayed,
      eventsDispatched,
      checkpointsMatched: matchedIndices.size,
      checkpointsTotal: recording.checkpoints.length,
      deterministic,
      mismatches: Object.freeze([...mismatches]),
      ...(cancelled ? { cancelled: true } : {})
    });
  };

  const stepFrame = (dispatch?: (event: GameReplayEvent) => void): readonly GameReplayEvent[] => {
    const frame = cursor;
    cursor += 1;
    framesReplayed += 1;
    return dispatchFrameEvents(frame, dispatch);
  };

  const runHeadless = (stepFn: (ctx: GameReplayStepContext) => unknown): GameReplayResult => {
    resetState();
    let lastState: unknown = undefined;
    for (let frame = 0; frame < recording.frameCount; frame += 1) {
      const dispatched = stepFrame();
      lastState = stepFn({
        frame,
        dt: recording.fixedDt,
        events: dispatched,
        rng
      });
      if (checkpointsByFrame.has(frame)) {
        verifyCheckpointAt(frame, lastState);
      }
    }
    // Support final checkpoints recorded immediately after the final advanceFrame().
    if (checkpointsByFrame.has(recording.frameCount)) {
      verifyCheckpointAt(recording.frameCount, lastState);
    }
    return buildResult(false);
  };

  const playRealtime = (realtimeOptions: GameReplayRealtimeOptions = {}): GameReplayRealtimePromise => {
    const rawSpeed = realtimeOptions.speed ?? 1;
    const speed = typeof rawSpeed === "number" && Number.isFinite(rawSpeed) && rawSpeed > 0 ? rawSpeed : 1;
    const frameSource = realtimeOptions.app ?? options.app;
    const onEvent = realtimeOptions.onEvent;
    const onFrame = realtimeOptions.onFrame ?? options.onFrame;
    const getState = realtimeOptions.getState ?? options.getState;

    resetState();

    let settled = false;
    let accumulator = 0;
    let lastState: unknown = undefined;
    let detachSource: (() => void) | undefined;
    let rafHandle: number | undefined;
    let timerHandle: ReturnType<typeof setTimeout> | undefined;
    let resolvePromise!: (result: GameReplayResult) => void;

    const cleanup = (): void => {
      if (detachSource !== undefined) {
        const fn = detachSource;
        detachSource = undefined;
        try {
          fn();
        } catch {
          /* ignore */
        }
      }
      if (rafHandle !== undefined && typeof cancelAnimationFrame === "function") {
        cancelAnimationFrame(rafHandle);
        rafHandle = undefined;
      }
      if (timerHandle !== undefined) {
        clearTimeout(timerHandle);
        timerHandle = undefined;
      }
    };

    const finish = (cancelled: boolean): void => {
      if (settled) return;
      settled = true;
      cleanup();
      if (!cancelled && checkpointsByFrame.has(recording.frameCount)) {
        const finalState = getState !== undefined ? getState() : lastState;
        verifyCheckpointAt(recording.frameCount, finalState);
      }
      resolvePromise(buildResult(cancelled));
    };

    const runOneFrame = (): void => {
      const frame = cursor;
      const dispatched = stepFrame(onEvent);
      const stepState = onFrame?.({
        frame,
        dt: recording.fixedDt,
        events: dispatched,
        rng
      });
      lastState = stepState;
      if (checkpointsByFrame.has(frame)) {
        const cpState = getState !== undefined ? getState() : stepState;
        verifyCheckpointAt(frame, cpState);
      }
    };

    const tick = (dt: number): void => {
      if (settled) return;
      if (recording.frameCount === 0) {
        finish(false);
        return;
      }
      const safeDt = typeof dt === "number" && Number.isFinite(dt) && dt > 0 ? dt : recording.fixedDt;
      accumulator += safeDt * speed;
      const maxStepsPerTick = Math.max(16, Math.ceil(speed * 8));
      let steps = 0;
      const threshold = recording.fixedDt - 1e-9;
      while (accumulator >= threshold && framesReplayed < recording.frameCount && steps < maxStepsPerTick) {
        accumulator = Math.max(0, accumulator - recording.fixedDt);
        runOneFrame();
        steps += 1;
      }
      if (framesReplayed >= recording.frameCount) {
        finish(false);
      }
    };

    const promise = new Promise<GameReplayResult>((resolve) => {
      resolvePromise = resolve;

      if (recording.frameCount === 0) {
        queueMicrotask(() => finish(false));
        return;
      }

      if (frameSource !== undefined && typeof frameSource.onFrame === "function") {
        detachSource = frameSource.onFrame((f) => tick(f.dt));
        return;
      }

      if (typeof requestAnimationFrame === "function") {
        let lastTime: number | undefined;
        const stepRaf = (nowMs: number): void => {
          if (settled) return;
          const dt = lastTime === undefined
            ? recording.fixedDt
            : Math.min(0.1, Math.max(0, (nowMs - lastTime) / 1000));
          lastTime = nowMs;
          tick(dt);
          if (!settled) {
            rafHandle = requestAnimationFrame(stepRaf);
          }
        };
        rafHandle = requestAnimationFrame(stepRaf);
        return;
      }

      const intervalMs = Math.max(0, Math.round((recording.fixedDt * 1000) / speed));
      const stepTimeout = (): void => {
        if (settled) return;
        tick(recording.fixedDt);
        if (!settled) {
          timerHandle = setTimeout(stepTimeout, intervalMs);
        }
      };
      timerHandle = setTimeout(stepTimeout, intervalMs);
    }) as GameReplayRealtimePromise;

    promise.cancel = (): void => {
      finish(true);
    };

    return promise;
  };

  return {
    get recording() {
      return recording;
    },
    get rng() {
      return rng;
    },
    get currentFrame() {
      return cursor;
    },
    get done() {
      return framesReplayed >= recording.frameCount;
    },
    stepFrame,
    verifyCheckpoint: verifyCheckpointAt,
    runHeadless,
    playRealtime,
    reset: resetState,
    getResult: () => buildResult(false)
  };
}
