/**
 * storyboard-timing.ts: retime storyboarded shots to the real narration.
 *
 * The storyboard writes one dialogue line per sentence and records, on `line.beats`, which shots
 * that sentence plays over and how many of its words belong to each. Once the voice track exists,
 * every shot moves to those words. Shot ids, cards, 3D beats, rails and blocking stay paired with
 * the words they were written for; nothing is re-cut.
 */
import type { DialogueLine, EpisodeDocument, ShotSpec } from "./episode-document";

/** Lead time a card leaves before its shot ends. */
export const CARD_TAIL_SEC = 0.2;
const MIN_CARD_SEC = 0.8;
const r3 = (x: number): number => Math.round(x * 1000) / 1000;

const wordCount = (text: string): number => text.split(/\s+/).filter(Boolean).length;

/** Start time of word `index` in a line, from its timestamps when they match the text. */
function wordStart(line: DialogueLine, index: number): { start: number; prevEnd: number } {
  const total = Math.max(1, wordCount(line.text));
  const words = line.words ?? [];
  if (words.length === total && words[index] && words[index - 1]) {
    return { start: words[index]!.startTime, prevEnd: words[index - 1]!.endTime };
  }
  const at = line.startTime + ((line.endTime - line.startTime) * index) / total;
  return { start: at, prevEnd: at };
}

/** True when every shot is covered, in order, by exactly one `line.beats` entry. */
export function hasStoryboardTiming(doc: Pick<EpisodeDocument, "shots" | "dialogue">): boolean {
  const ids = (doc.dialogue?.lines ?? []).flatMap((l) => (l.beats ?? []).map((b) => b.shotId));
  const shots = [...doc.shots].sort((a, b) => a.startTime - b.startTime);
  return ids.length > 0 && ids.length === shots.length && shots.every((s, i) => s.shotId === ids[i]);
}

/** Move storyboarded shots onto the narration. Returns `doc` unchanged when it has no beat map. */
export function retimeStoryboardShots(doc: EpisodeDocument): EpisodeDocument {
  if (!hasStoryboardTiming(doc)) return doc;
  const lines = doc.dialogue!.lines;
  const starts: number[] = [];
  lines.forEach((line, li) => {
    const beats = line.beats ?? [];
    // Beat word counts come from the source text; scale them for a rewritten or translated line.
    const planned = Math.max(1, beats.reduce((a, b) => a + b.words, 0));
    const actual = Math.max(1, wordCount(line.text));
    let before = 0;
    beats.forEach((beat, bi) => {
      if (starts.length === 0) starts.push(0);
      else if (bi === 0) starts.push(r3((lines[li - 1]!.endTime + line.startTime) / 2));
      else {
        const index = Math.min(actual - 1, Math.max(1, Math.round((before / planned) * actual)));
        const w = wordStart(line, index);
        starts.push(r3((w.prevEnd + w.start) / 2));
      }
      before += beat.words;
    });
  });

  const duration = r3(Math.max(lines[lines.length - 1]!.endTime + 0.5, starts[starts.length - 1]! + 0.5));
  const old = [...doc.shots].sort((a, b) => a.startTime - b.startTime);
  const shots: ShotSpec[] = old.map((s, i) => ({ ...s, startTime: starts[i]!, endTime: starts[i + 1] ?? duration }));
  const oldById = new Map(old.map((s) => [s.shotId, s]));
  const newById = new Map(shots.map((s) => [s.shotId, s]));

  /** Keep an anchored item inside its shot: same lead-in, stretched to the shot's new length. */
  const follow = <T extends { startSec: number; endSec: number; start?: unknown; durationSec?: number }>(item: T, tail: number): T => {
    const ref = item.start as { with?: string; offset?: number } | undefined;
    const shot = ref && typeof ref === "object" && ref.with ? newById.get(ref.with) : undefined;
    if (!shot) return item;
    const startSec = r3(shot.startTime + (ref!.offset ?? 0));
    const endSec = r3(Math.min(shot.endTime, Math.max(startSec + MIN_CARD_SEC, shot.endTime - tail)));
    return { ...item, startSec, endSec, durationSec: r3(endSec - startSec) };
  };

  /** A card on a shot too short to read it is dropped; the caption still carries the words. */
  const readable = (card: { kind: string; start?: unknown }): boolean => {
    const ref = card.start as { with?: string; offset?: number } | undefined;
    const shot = ref && typeof ref === "object" && ref.with ? newById.get(ref.with) : undefined;
    return !shot || card.kind === "end-card" || shot.endTime - shot.startTime - (ref!.offset ?? 0) - CARD_TAIL_SEC >= MIN_CARD_SEC;
  };

  /** A counter lands as the narrator says its figure, not seconds before. */
  const landOnWord = <T extends { startSec: number; endSec: number; data?: unknown }>(card: T): T => {
    const data = card.data as { type?: string; to?: number; landSec?: number } | undefined;
    if (data?.type !== "counter" || data.to === undefined) return card;
    const word = lines
      .flatMap((l) => l.words ?? [])
      .find((w) => w.startTime >= card.startSec - 0.3 && w.endTime <= card.endSec + 0.3 && Number.parseFloat(w.word.replace(/[^\d.]/g, "")) === data.to);
    return word ? { ...card, data: { ...data, landSec: r3(word.endTime) } } : card;
  };

  return {
    ...doc,
    duration,
    shots,
    blocking: doc.blocking.map((cb) => ({
      ...cb,
      shots: cb.shots.map((b) => {
        const from = oldById.get(b.shotId);
        const to = newById.get(b.shotId);
        if (!from || !to || !b.waypoints) return b;
        const scale = (to.endTime - to.startTime) / Math.max(1e-6, from.endTime - from.startTime);
        return { ...b, waypoints: b.waypoints.map((w) => ({ ...w, time: r3(to.startTime + (w.time - from.startTime) * scale) })) };
      })
    })),
    ...(doc.editorial ? { editorial: { ...doc.editorial, overlays: doc.editorial.overlays.filter(readable).map((o) => landOnWord(follow(o, o.kind === "end-card" ? 0 : CARD_TAIL_SEC))) } } : {}),
    ...(doc.explainer3d ? { explainer3d: doc.explainer3d.map((b) => follow(b, 0)) } : {})
  };
}
