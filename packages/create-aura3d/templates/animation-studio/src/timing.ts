/**
 * timing.ts — relative timing resolver (ExplainerMotion Part III P3-WP-4).
 *
 * Shots, editorial overlays, 3D explainer beats and sound events may carry a `TimeRef`
 * (`start` / `at`) instead of — or alongside — their absolute seconds:
 *   - `number`                 absolute episode seconds
 *   - `{ after: id, offset? }` the referenced item's END + offset
 *   - `{ with: id, offset? }`  the referenced item's START + offset
 *   - `{ label: name, offset? }` `doc.labels[name]` + offset
 * Ids are shared across kinds (shotId, overlay id, beat id, sound event id). Resolution is
 * topological (depth-first with memoisation); cycles, unknown ids/labels, ambiguous ids and
 * relative items without a duration are reported as errors. A relative item's duration comes
 * from `durationSec`, else its existing absolute window. Persisted documents keep their refs;
 * renderers consume the resolved copy (`resolveTimeline(doc).doc`), so retiming a shot ripples
 * to every item anchored to it.
 */
import type {
  EditorialOverlayCard,
  EpisodeDocument,
  Explainer3DBeat,
  ShotSpec,
  SoundEvent,
  TimeRef
} from "./episode-document";

type NodeKind = "shot" | "overlay" | "explainer3d" | "sound";

interface TimingNode {
  readonly kind: NodeKind;
  readonly id: string;
  readonly ref: TimeRef | undefined;
  readonly rawStart: number | undefined;
  readonly rawEnd: number | undefined;
  readonly durationSec: number | undefined;
  /** Sound events are instants. */
  readonly instant: boolean;
}

export interface ResolvedTimeline {
  readonly doc: EpisodeDocument;
  readonly errors: string[];
}

const round6 = (x: number): number => Math.round(x * 1e6) / 1e6;
const finite = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);

/** True when the value is a structurally valid TimeRef. */
export function isTimeRef(value: unknown): value is TimeRef {
  if (finite(value)) return true;
  if (!value || typeof value !== "object") return false;
  const v = value as Record<string, unknown>;
  const keys = ["after", "with", "label"].filter((k) => typeof v[k] === "string" && (v[k] as string).length > 0);
  if (keys.length !== 1) return false;
  return v.offset === undefined || finite(v.offset);
}

/** Human-readable TimeRef (`after:sb-02+0.3`). */
export function describeTimeRef(ref: TimeRef): string {
  if (typeof ref === "number") return String(ref);
  const offset = ref.offset ? `${ref.offset > 0 ? "+" : ""}${ref.offset}` : "";
  if ("after" in ref) return `after:${ref.after}${offset}`;
  if ("with" in ref) return `with:${ref.with}${offset}`;
  return `label:${ref.label}${offset}`;
}

function collectNodes(doc: EpisodeDocument): TimingNode[] {
  const nodes: TimingNode[] = [];
  // `?? []` tolerates partial JSON documents (compose-editorial reads a structural subset).
  for (const s of doc.shots ?? []) {
    nodes.push({ kind: "shot", id: s.shotId, ref: s.start, rawStart: s.startTime, rawEnd: s.endTime, durationSec: s.durationSec, instant: false });
  }
  for (const o of doc.editorial?.overlays ?? []) {
    nodes.push({ kind: "overlay", id: o.id, ref: o.start, rawStart: o.startSec, rawEnd: o.endSec, durationSec: o.durationSec, instant: false });
  }
  for (const b of doc.explainer3d ?? []) {
    nodes.push({ kind: "explainer3d", id: b.id, ref: b.start, rawStart: b.startSec, rawEnd: b.endSec, durationSec: b.durationSec, instant: false });
  }
  for (const e of doc.soundEvents ?? []) {
    nodes.push({ kind: "sound", id: e.id, ref: e.at, rawStart: e.t, rawEnd: e.t, durationSec: undefined, instant: true });
  }
  return nodes;
}

/**
 * Resolve every TimeRef in the document. Returns a copy whose absolute fields
 * (`startTime/endTime`, `startSec/endSec`, `t`) reflect the refs; refs themselves are kept so
 * the result can be re-resolved. Items that fail to resolve keep their original absolute values.
 */
export function resolveTimeline(doc: EpisodeDocument): ResolvedTimeline {
  const errors = new Set<string>();
  const labels = doc.labels ?? {};
  for (const [name, value] of Object.entries(labels)) {
    if (!finite(value)) errors.add(`label "${name}" must be a finite number of seconds`);
  }

  const nodes = collectNodes(doc);
  const byId = new Map<string, TimingNode[]>();
  for (const n of nodes) {
    const list = byId.get(n.id);
    if (list) list.push(n);
    else byId.set(n.id, [n]);
  }

  const label = (n: TimingNode): string => `${n.kind} ${n.id}`;
  const starts = new Map<TimingNode, number>();
  const failed = new Set<TimingNode>();
  const visiting: TimingNode[] = [];

  const durationOf = (n: TimingNode): number | undefined => {
    if (n.instant) return 0;
    if (n.durationSec !== undefined) {
      if (finite(n.durationSec) && n.durationSec > 0) return n.durationSec;
      errors.add(`${label(n)}: durationSec must be a finite number > 0`);
      return undefined;
    }
    if (finite(n.rawStart) && finite(n.rawEnd) && n.rawEnd > n.rawStart) return n.rawEnd - n.rawStart;
    if (n.ref !== undefined && typeof n.ref !== "number") {
      errors.add(`${label(n)}: relative start ${describeTimeRef(n.ref)} needs durationSec (or a valid start/end window)`);
    }
    return undefined;
  };

  const target = (from: TimingNode, id: string): TimingNode | undefined => {
    const list = byId.get(id);
    if (!list) {
      errors.add(`${label(from)}: start references unknown id "${id}"`);
      return undefined;
    }
    if (list.length > 1) {
      errors.add(`${label(from)}: start references ambiguous id "${id}" (used by ${list.map((n) => n.kind).join(", ")}; ids must be unique across kinds)`);
      return undefined;
    }
    return list[0];
  };

  const startOf = (n: TimingNode): number | undefined => {
    if (starts.has(n)) return starts.get(n);
    if (failed.has(n)) return undefined;
    const cycleAt = visiting.indexOf(n);
    if (cycleAt >= 0) {
      const chain = [...visiting.slice(cycleAt), n].map((x) => x.id).join(" -> ");
      errors.add(`timing cycle: ${chain}`);
      return undefined;
    }
    visiting.push(n);
    let start: number | undefined;
    const ref = n.ref;
    if (ref === undefined) {
      if (finite(n.rawStart)) start = n.rawStart;
      else errors.add(`${label(n)}: has neither an absolute start nor a TimeRef`);
    } else if (!isTimeRef(ref)) {
      errors.add(`${label(n)}: invalid TimeRef ${JSON.stringify(ref)}`);
    } else if (typeof ref === "number") {
      start = ref;
    } else if ("label" in ref) {
      const base = labels[ref.label];
      if (base === undefined) errors.add(`${label(n)}: start references unknown label "${ref.label}"`);
      else if (finite(base)) start = base + (ref.offset ?? 0);
    } else {
      const id = "after" in ref ? ref.after : ref.with;
      const t = target(n, id);
      if (t === n) {
        errors.add(`timing cycle: ${n.id} -> ${n.id}`);
      } else if (t) {
        const base = startOf(t);
        if (base !== undefined) {
          if ("with" in ref) {
            start = base + (ref.offset ?? 0);
          } else {
            const d = durationOf(t);
            if (d !== undefined) start = base + d + (ref.offset ?? 0);
          }
        }
      }
    }
    visiting.pop();
    if (start !== undefined && start < -1e-9) {
      errors.add(`${label(n)}: resolves to negative time ${round6(start)}`);
      start = undefined;
    }
    if (start === undefined) {
      failed.add(n);
      return undefined;
    }
    const s = round6(Math.max(0, start));
    starts.set(n, s);
    return s;
  };

  const windows = new Map<TimingNode, { start: number; end: number }>();
  for (const n of nodes) {
    const relative = n.ref !== undefined;
    if (!relative && n.durationSec === undefined) continue;
    const s = startOf(n);
    if (s === undefined) continue;
    const d = durationOf(n);
    if (d === undefined) continue;
    windows.set(n, { start: s, end: round6(s + d) });
  }

  let i = 0;
  const shots: ShotSpec[] | undefined = doc.shots?.map((shot) => {
    const w = windows.get(nodes[i++]!);
    return w ? { ...shot, startTime: w.start, endTime: w.end } : shot;
  });
  const overlays: EditorialOverlayCard[] | undefined = doc.editorial?.overlays.map((card) => {
    const w = windows.get(nodes[i++]!);
    return w ? { ...card, startSec: w.start, endSec: w.end } : card;
  });
  const beats: Explainer3DBeat[] | undefined = doc.explainer3d?.map((beat) => {
    const w = windows.get(nodes[i++]!);
    return w ? { ...beat, startSec: w.start, endSec: w.end } : beat;
  });
  const sounds: SoundEvent[] | undefined = doc.soundEvents?.map((ev) => {
    const w = windows.get(nodes[i++]!);
    return w ? { ...ev, t: w.start } : ev;
  });

  if (windows.size === 0) return { doc, errors: [...errors] };
  const resolved: EpisodeDocument = {
    ...doc,
    ...(shots ? { shots } : {}),
    ...(doc.editorial && overlays ? { editorial: { ...doc.editorial, overlays } } : {}),
    ...(beats ? { explainer3d: beats } : {}),
    ...(sounds ? { soundEvents: sounds } : {})
  };
  return { doc: resolved, errors: [...errors] };
}


/**
 * Rewrite TimeRef ids after shots are re-cut (audio-sync `--repace` renames them).
 * `withIds` maps an old id to the new id whose START it should follow, `afterIds` to the new id
 * whose END it should follow (for a split shot: its first and last piece). A ref whose id is
 * neither mapped nor present any more is frozen to the item's current absolute time, so the
 * document never holds a dangling reference.
 */
export function remapTimeRefIds<T extends EpisodeDocument>(
  doc: T,
  withIds: ReadonlyMap<string, string>,
  afterIds: ReadonlyMap<string, string> = withIds
): T {
  const live = new Set(collectNodes(doc).map((n) => n.id));
  const remap = (ref: TimeRef | undefined): TimeRef | undefined | null => {
    if (ref === undefined || typeof ref === "number" || "label" in ref) return ref;
    if ("with" in ref && typeof ref.with === "string") {
      const id = withIds.get(ref.with) ?? (live.has(ref.with) ? ref.with : undefined);
      return id ? { ...ref, with: id } : null;
    }
    if ("after" in ref && typeof ref.after === "string") {
      const id = afterIds.get(ref.after) ?? (live.has(ref.after) ? ref.after : undefined);
      return id ? { ...ref, after: id } : null;
    }
    return ref;
  };
  const fix = <I extends object, K extends keyof I>(item: I, key: K): I => {
    const ref = item[key] as unknown as TimeRef | undefined;
    if (ref === undefined) return item;
    const next = remap(ref);
    if (next === ref) return item;
    if (next === null) {
      const { [key]: _drop, ...rest } = item as Record<string, unknown>;
      delete (rest as Record<string, unknown>).durationSec;
      return rest as I;
    }
    return { ...item, [key]: next };
  };
  const shots = doc.shots?.map((s) => fix(s, "start" as keyof ShotSpec));
  const overlays = doc.editorial?.overlays?.map((o) => fix(o, "start" as keyof EditorialOverlayCard));
  const explainer3d = doc.explainer3d?.map((b) => fix(b, "start" as keyof Explainer3DBeat));
  const soundEvents = doc.soundEvents?.map((e) => fix(e, "at" as keyof SoundEvent));
  return {
    ...doc,
    ...(shots ? { shots } : {}),
    ...(doc.editorial && overlays ? { editorial: { ...doc.editorial, overlays } } : {}),
    ...(explainer3d ? { explainer3d } : {}),
    ...(soundEvents ? { soundEvents } : {})
  };
}
