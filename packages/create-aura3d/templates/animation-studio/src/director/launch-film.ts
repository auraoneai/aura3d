/**
 * launch-film.ts — SourcePayload → 6-beat launch-film EpisodeDocument (WP-8).
 *
 * Beats: hook (star counter / name) → problem (tagline quote) → install (`window-terminal`)
 * → features (`flow` for 3+, `compare-split` for 2) → proof (stars / license / language) → CTA
 * (`end-card`). 30 s for 16:9, 20 s for 9:16, contiguous shots from t = 0 on the
 * `broadcast-desk` 6.4.1 set. Built on top of `emptyDocument` (or a caller-supplied base doc,
 * whose cast is re-blocked onto the new shots). Every overlay `data` matches
 * `EXPLAINER_KIND_DATA_TYPES`; the payload is stored as `sourcePayload`.
 *
 * All on-screen copy comes from the payload (no invented numbers): the star counter uses
 * `payload.stars` verbatim so `thumbnail lab` evidence checks can match it.
 */

import { emptyDocument } from "../empty-document";
import type {
  CharacterBlocking,
  DialogueLine,
  EditorialOverlayCard,
  EpisodeDocument,
  ShotSpec,
  SourcePayload
} from "../episode-document";

export interface LaunchFilmOptions {
  readonly aspect?: "16:9" | "9:16";
  readonly stylePackId?: string;
  readonly baseDoc?: EpisodeDocument;
}

export const LAUNCH_FILM_DEFAULT_STYLE = "launch-day-reel";
export const LAUNCH_FILM_DURATION = { "16:9": 30, "9:16": 20 } as const;

type BeatId = "hook" | "problem" | "install" | "features" | "proof" | "cta";

/** Fraction of the runtime each beat occupies (sums to 1). */
const BEAT_WEIGHTS: readonly { readonly id: BeatId; readonly weight: number; readonly preset: string; readonly chapter: string }[] = [
  { id: "hook", weight: 0.15, preset: "establishing", chapter: "Meet" },
  { id: "problem", weight: 0.15, preset: "close-up", chapter: "Why it exists" },
  { id: "install", weight: 0.17, preset: "medium", chapter: "Install" },
  { id: "features", weight: 0.25, preset: "tracking", chapter: "Features" },
  { id: "proof", weight: 0.13, preset: "dolly-zoom", chapter: "Proof" },
  { id: "cta", weight: 0.15, preset: "establishing", chapter: "Try it" }
];

const NARRATOR = "narrator";

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

function slugify(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "source";
}

function trimTo(s: string, max: number): string {
  const clean = s.replace(/\s+/g, " ").trim();
  return clean.length <= max ? clean : `${clean.slice(0, max - 1).trimEnd()}…`;
}

function formatInt(n: number): string {
  return Math.round(n).toLocaleString("en-US");
}

/** Contiguous beat windows from t = 0 to `duration` (0.1 s grid; last beat absorbs rounding). */
export function launchBeatWindows(duration: number): { id: BeatId; start: number; end: number; preset: string; chapter: string }[] {
  let t = 0;
  return BEAT_WEIGHTS.map((b, i) => {
    const start = t;
    const end = i === BEAT_WEIGHTS.length - 1 ? duration : round1(start + duration * b.weight);
    t = end;
    return { id: b.id, start, end, preset: b.preset, chapter: b.chapter };
  });
}

function narrationFor(beat: BeatId, p: SourcePayload): string {
  const features = p.features.slice(0, 3);
  switch (beat) {
    case "hook":
      return typeof p.stars === "number" && p.stars > 0
        ? `Meet ${p.name}, with ${formatInt(p.stars)} stars on GitHub.`
        : `Meet ${p.name}.`;
    case "problem":
      return `${trimTo(p.tagline, 140).replace(/[.…]?$/, ".")}`;
    case "install":
      return p.installCommand ? `Getting started takes one line.` : `Getting started is quick.`;
    case "features":
      if (features.length >= 3) return `Three things stand out: ${features[0]}, ${features[1]}, and ${features[2]}.`;
      if (features.length === 2) return `Two things stand out: ${features[0]} and ${features[1]}.`;
      if (features.length === 1) return `The headline feature: ${features[0]}.`;
      return `Everything is built around one idea: ${trimTo(p.tagline, 80)}.`;
    case "proof": {
      const bits = [p.license ? `${p.license} licensed` : "", p.language ? `written in ${p.language}` : ""].filter(Boolean);
      return bits.length ? `It is ${bits.join(" and ")}.` : `It is ready to use today.`;
    }
    case "cta":
      return `Try ${p.name} today.`;
  }
}

function overlayFor(beat: BeatId, p: SourcePayload, start: number, end: number, portrait: boolean): EditorialOverlayCard {
  const id = `launch-${beat}`;
  const startSec = round1(start + 0.2);
  const endSec = round1(Math.max(startSec + 0.5, end - 0.15));
  const features = p.features.slice(0, 3);
  switch (beat) {
    case "hook":
      if (typeof p.stars === "number" && p.stars > 0) {
        return {
          id,
          startSec,
          endSec,
          kind: "counter",
          headline: p.name,
          subtext: "GitHub stars",
          metricValue: formatInt(p.stars),
          position: "center",
          data: { type: "counter", from: 0, to: p.stars, suffix: " ★", decimals: 0 }
        };
      }
      return { id, startSec, endSec, kind: "title", headline: p.name, subtext: trimTo(p.tagline, 80), position: "center" };
    case "problem":
      return {
        id,
        startSec,
        endSec,
        kind: "quote",
        headline: p.name,
        position: portrait ? "center" : "bottom-left",
        data: { type: "lines", lines: [trimTo(p.tagline, 120)] }
      };
    case "install":
      return {
        id,
        startSec,
        endSec,
        kind: "window-terminal",
        headline: "Install",
        position: "center",
        data: { type: "lines", lines: [p.installCommand ?? (p.url ? `open ${p.url}` : p.name)], prompt: "$" }
      };
    case "features":
      if (features.length === 2) {
        return {
          id,
          startSec,
          endSec,
          kind: "compare-split",
          headline: `What ${p.name} gives you`,
          position: "center",
          data: { type: "compare", left: { label: trimTo(features[0]!, 40) }, right: { label: trimTo(features[1]!, 40) } }
        };
      }
      if (features.length >= 3) {
        const nodes = features.map((f, i) => ({ id: `f${i + 1}`, label: trimTo(f, 36) }));
        return {
          id,
          startSec,
          endSec,
          kind: "flow",
          headline: `What ${p.name} gives you`,
          position: "center",
          data: { type: "graph", nodes, edges: nodes.slice(1).map((n, i) => ({ from: nodes[i]!.id, to: n.id })) }
        };
      }
      return {
        id,
        startSec,
        endSec,
        kind: "callout",
        headline: features[0] ? trimTo(features[0], 60) : trimTo(p.tagline, 60),
        position: portrait ? "center" : "top-left"
      };
    case "proof":
      if (typeof p.stars === "number" && p.stars > 0) {
        return {
          id,
          startSec,
          endSec,
          kind: "metric",
          headline: "GitHub stars",
          metricValue: formatInt(p.stars),
          subtext: [p.license, p.language].filter(Boolean).join(" · ") || undefined,
          position: portrait ? "center" : "top-right"
        };
      }
      return {
        id,
        startSec,
        endSec,
        kind: "lower-third",
        headline: p.name,
        subtext: [p.license ? `${p.license} license` : "", p.language ?? ""].filter(Boolean).join(" · ") || trimTo(p.tagline, 60),
        position: portrait ? "bottom-center" : "bottom-left"
      };
    case "cta":
      return {
        id,
        startSec,
        endSec: round1(end),
        kind: "end-card",
        headline: `Try ${p.name}`,
        subtext: p.installCommand ?? p.url ?? trimTo(p.tagline, 60),
        position: "center"
      };
  }
}

/** Re-block an existing cast onto new shots: each character holds its first mark + clip. */
function reblock(base: EpisodeDocument, shots: readonly ShotSpec[]): CharacterBlocking[] {
  return base.blocking.flatMap((b) => {
    const first = b.shots[0];
    const wp = first?.waypoints[0];
    if (!first || !wp) return [];
    return [
      {
        characterId: b.characterId,
        shots: shots.map((s) => ({ shotId: s.shotId, clip: first.clip, waypoints: [{ time: s.startTime, position: wp.position, yaw: wp.yaw }] }))
      }
    ];
  });
}

/** Build a 6-beat launch film from an ingested source. */
export function buildLaunchFilmDocument(payload: SourcePayload, opts: LaunchFilmOptions = {}): EpisodeDocument {
  const aspect = opts.aspect ?? "16:9";
  const portrait = aspect === "9:16";
  const duration = LAUNCH_FILM_DURATION[aspect];
  const base = opts.baseDoc ?? emptyDocument;
  const windows = launchBeatWindows(duration);
  const subject = base.shots[0]?.cameraSubject ?? ([0, 0.75, 0] as const);

  const shots: ShotSpec[] = windows.map((w, i) => ({
    shotId: `launch-${String(i + 1).padStart(2, "0")}-${w.id}`,
    presetId: w.preset,
    startTime: w.start,
    endTime: w.end,
    cameraSubject: subject,
    transitionIn: i === 0 ? "fade" : "cut",
    ...(portrait ? { cameraPortrait: { presetId: w.preset === "establishing" ? "medium" : w.preset, cameraSubject: subject } } : { chapterTitle: w.chapter })
  }));

  const lines: DialogueLine[] = windows.map((w, i) => {
    const text = narrationFor(w.id, payload);
    const startTime = round1(w.start + 0.15);
    const words = text.split(/\s+/).filter(Boolean).length;
    const est = Math.max(0.9, (words / 165) * 60 + 0.4);
    return { lineId: `launch-line-${i + 1}`, speakerId: NARRATOR, text, startTime, endTime: round1(Math.min(w.end - 0.05, startTime + est)) };
  });

  const overlays = windows.map((w) => overlayFor(w.id, payload, w.start, w.end, portrait));
  const title = trimTo(`${payload.name}: ${payload.tagline}`, 95);
  const description = [
    payload.tagline,
    payload.installCommand ? `Install: ${payload.installCommand}` : "",
    payload.url ? `Source: ${payload.url}` : "",
    "Made with the Aura3D Animation Studio."
  ]
    .filter(Boolean)
    .join("\n");

  return {
    ...base,
    id: `launch-${slugify(payload.name)}`,
    duration,
    set: {
      ...base.set,
      enhancement641: { ...(base.set.enhancement641 ?? {}), templateId: "broadcast-desk", renderHost: "aura-app" }
    },
    shots,
    blocking: reblock(base, shots),
    worldState: { glowSpanSeconds: duration },
    dialogue: { language: "en", lines },
    editorial: {
      composition: portrait ? "ShortsVertical" : "EpisodeCut",
      fps: 30,
      aspectRatios: [aspect],
      brandTitle: payload.name,
      burnCaptions: true,
      wordHighlightCaptions: true,
      shortsSafeArea: portrait,
      transitionStyle: "cut",
      overlays,
      thumbnail: { title: trimTo(payload.name, 40), subtitle: "LAUNCH", atSec: round1(windows[0]!.end / 2), vertical: portrait }
    },
    youtube: {
      format: portrait ? "short" : "long-form",
      title,
      description,
      tags: [payload.name, payload.language ?? "", "open source", "launch"].filter(Boolean).map((t) => t.toLowerCase()),
      containsSyntheticMedia: true,
      privacyStatus: "unlisted"
    },
    stylePackId: opts.stylePackId ?? base.stylePackId ?? LAUNCH_FILM_DEFAULT_STYLE,
    locale: "en",
    sourcePayload: payload,
    soundEvents: undefined,
    explainer3d: undefined
  };
}
