/**
 * pacing-lint.ts — retention / pacing advisories RL001–RL013 (ExplainerMotion WP-9, PRD §3.6;
 * RL013 contact Foley coverage, Part II LR-WP-7).
 *
 *   tsx scripts/pacing-lint.ts [--strict] [--json]
 *
 * Advisories never block a ship: the CLI exits 0 unless `--strict` is given and at least one
 * `warn` advisory fires (exit 1). `runPacingLint(doc, pack?)` is pure and is also consumed by
 * the QC report's `advisories` array.
 */
import { pathToFileURL } from "node:url";
import {
  EXPLAINER_OVERLAY_KINDS,
  type EditorialOverlayCard,
  type EpisodeDocument,
  type ShotSpec
} from "../src/episode-document.js";
import { documentPrimaryAspect, loadStylePacks, relativeLuminance, shotLengthBand, type StylePack } from "../src/style-pack.js";
import { argFlag, loadWorkingDoc } from "./lib/doc-store.js";

export interface PacingAdvisory {
  readonly code: `RL${string}`;
  readonly severity: "info" | "warn";
  readonly t?: number;
  readonly shotId?: string;
  readonly message: string;
  readonly fix?: string;
}

/** Overlay entrance duration (matches editorial windowEnvelope in/out 0.35 s). */
export const OVERLAY_ENTER_SEC = 0.35;
export const DEFAULT_MAX_ONSCREEN_TEXT = 2;
export const DEFAULT_HOLD_AFTER_PUNCH_SEC = 0.8;
export const CAPTION_CHARS_16X9 = 42;
export const CAPTION_CHARS_9X16 = 28;
/** Captions are shown in at most this many rows. */
export const CAPTION_MAX_ROWS = 2;
/** RL013: a declared contact needs a sound event within this many seconds of its onset. */
export const CONTACT_SOUND_TOLERANCE_SEC = 0.06;
/** RL009: two contact events may be this close (footsteps); every other pair keeps 0.25 s. */
export const CONTACT_MIN_SPACING_SEC = 0.08;

const EPS = 1e-6;
const PUNCH_KINDS = new Set(["stamp", "counter", "metric"]);
const ANIMATED_KINDS = new Set<string>([...EXPLAINER_OVERLAY_KINDS, "metric", "chapter", "lower-third", "date-stamp"]);
const CTA_RE = /\b(subscribe|follow|watch next|next episode|try it|install|get started|learn more|link below|link in|sign up|download|share)\b/i;

const round = (n: number): number => Math.round(n * 100) / 100;

function overlapsWindow(a0: number, a1: number, b0: number, b1: number): boolean {
  return a0 < b1 - EPS && b0 < a1 - EPS;
}

function shotHasMotion(shot: ShotSpec): boolean {
  if (!shot.cameraRail) return false;
  const r = shot.cameraRail;
  const moved = r.from.some((v, i) => Math.abs(v - r.to[i]!) > 1e-3);
  const looked = r.lookAtFrom && r.lookAtTo ? r.lookAtFrom.some((v, i) => Math.abs(v - r.lookAtTo![i]!) > 1e-3) : false;
  const zoomed = r.fovFrom !== undefined && r.fovTo !== undefined && Math.abs(r.fovFrom - r.fovTo) > 1e-3;
  return moved || looked || zoomed;
}

/** Document format: YouTube format, else primary aspect (9:16 → short). */
export function documentFormat(doc: EpisodeDocument): "short" | "long-form" {
  if (doc.youtube?.format) return doc.youtube.format;
  return documentPrimaryAspect(doc) === "9:16" ? "short" : "long-form";
}

export function documentAspects(doc: EpisodeDocument): readonly ("16:9" | "9:16")[] {
  return doc.editorial?.aspectRatios?.length ? doc.editorial.aspectRatios : [documentPrimaryAspect(doc)];
}

/**
 * Greedy word wrap at `limit` characters. A single word longer than `limit` becomes its own
 * (over-long) row so the caller can flag it.
 */
/** Units that must stay on the same caption row as the number before them ("$1.2 million"). */
const CAPTION_UNIT_RE =
  /^(million|billion|trillion|thousand|hundred|percent|per|%|km|m|cm|kg|g|mph|km\/h|miles?|metres?|meters?|feet|ft|years?|days?|hours?|minutes?|seconds?|light|light-years?|times|x)[.,;:!?)]*$/i;

/** Split into words, gluing a number to the unit that follows it so wraps never separate them. */
export function captionWords(line: string): string[] {
  const raw = line.trim().split(/\s+/).filter(Boolean);
  const out: string[] = [];
  for (const word of raw) {
    const prev = out[out.length - 1];
    if (prev !== undefined && /[0-9]/.test(prev) && !/[.,;:!?]$/.test(prev) && CAPTION_UNIT_RE.test(word)) {
      out[out.length - 1] = `${prev} ${word}`;
    } else {
      out.push(word);
    }
  }
  return out;
}

export function wrapCaption(text: string, limit: number): string[] {
  const rows: string[] = [];
  for (const hard of text.split("\n")) {
    let row = "";
    for (const word of captionWords(hard)) {
      if (row.length === 0) row = word;
      else if (row.length + 1 + word.length <= limit) row += ` ${word}`;
      else {
        rows.push(row);
        row = word;
      }
    }
    if (row.length > 0) rows.push(row);
  }
  return rows;
}

function isTextOverlay(card: EditorialOverlayCard): boolean {
  return card.headline.trim().length > 0 || Boolean(card.subtext) || Boolean(card.metricValue);
}

/** All 12 pacing rules. Pure: same document + pack → same advisories. */
export function runPacingLint(doc: EpisodeDocument, pack?: StylePack): PacingAdvisory[] {
  const out: PacingAdvisory[] = [];
  const overlays = [...(doc.editorial?.overlays ?? [])].sort((a, b) => a.startSec - b.startSec || a.id.localeCompare(b.id));
  const shots = [...doc.shots].sort((a, b) => a.startTime - b.startTime);
  const beats = doc.explainer3d ?? [];
  const aspects = documentAspects(doc);
  const format = documentFormat(doc);
  const maxText = pack?.rules.maxOnscreenTextItems ?? DEFAULT_MAX_ONSCREEN_TEXT;
  const hold = pack?.rules.holdAfterPunchSec ?? DEFAULT_HOLD_AFTER_PUNCH_SEC;

  // RL001 — no title-card-only shot in the first 3.5 s.
  for (const shot of shots.filter((s) => s.startTime < 3.5)) {
    const inShot = overlays.filter((o) => overlapsWindow(o.startSec, o.endSec, shot.startTime, Math.min(shot.endTime, 3.5)));
    const has3d = beats.some((b) => overlapsWindow(b.startSec, b.endSec, shot.startTime, Math.min(shot.endTime, 3.5)));
    if (inShot.length > 0 && inShot.every((o) => o.kind === "title") && !shotHasMotion(shot) && !has3d) {
      out.push({
        code: "RL001",
        severity: "warn",
        t: shot.startTime,
        shotId: shot.shotId,
        message: `hook shot ${shot.shotId} is a static title card (title overlay, no camera move, no 3D beat)`,
        fix: "add a cameraRail push, an explainer3d beat or a data overlay to the opening shot"
      });
    }
  }

  // RL002 — a motion source starts within 0.5 s.
  const firstShot = shots[0];
  const motionAtStart =
    (firstShot !== undefined && firstShot.startTime <= 0.5 && shotHasMotion(firstShot)) ||
    beats.some((b) => b.startSec <= 0.5) ||
    overlays.some((o) => o.startSec <= 0.5 && ANIMATED_KINDS.has(o.kind));
  if (shots.length > 0 && !motionAtStart) {
    out.push({
      code: "RL002",
      severity: "warn",
      t: 0,
      message: "nothing moves in the first 0.5 s (no camera rail, explainer3d beat or animated overlay)",
      fix: "give the first shot a cameraRail or start the hook overlay at ≤ 0.5 s"
    });
  }

  // RL003 — concurrent on-screen text items ≤ budget (overlays + burned captions).
  const captionsOn = Boolean(doc.editorial?.burnCaptions || doc.editorial?.wordHighlightCaptions);
  const lines = doc.dialogue?.lines ?? [];
  const probeTimes = new Set<number>();
  for (const o of overlays) probeTimes.add(o.startSec + EPS * 10);
  const reported3 = new Set<string>();
  for (const t of [...probeTimes].sort((a, b) => a - b)) {
    const active = overlays.filter((o) => isTextOverlay(o) && o.startSec <= t && t < o.endSec);
    const caption = captionsOn && lines.some((l) => l.startTime <= t && t < l.endTime) ? 1 : 0;
    const count = active.length + caption;
    const key = active.map((o) => o.id).join("|");
    if (count > maxText && !reported3.has(key)) {
      reported3.add(key);
      out.push({
        code: "RL003",
        severity: "warn",
        t: round(t),
        message: `${count} text items on screen at ${round(t)} s (budget ${maxText}): ${active.map((o) => o.id).join(", ")}${caption ? " + caption" : ""}`,
        fix: "stagger or shorten overlays so they do not overlap"
      });
    }
  }

  // RL004 — no more than 3 overlays sharing a start time (±0.05 s).
  for (let i = 0; i < overlays.length; ) {
    let j = i;
    while (j + 1 < overlays.length && overlays[j + 1]!.startSec - overlays[i]!.startSec <= 0.05 + EPS) j += 1;
    const group = overlays.slice(i, j + 1);
    if (group.length > 3) {
      out.push({
        code: "RL004",
        severity: "warn",
        t: overlays[i]!.startSec,
        message: `${group.length} overlays start together at ${overlays[i]!.startSec} s: ${group.map((o) => o.id).join(", ")}`,
        fix: "build progressively: stagger starts by ≥ 0.3 s"
      });
    }
    i = j + 1;
  }

  // RL005 — earned hold after a punch overlay lands.
  for (let i = 0; i < overlays.length; i += 1) {
    const card = overlays[i]!;
    if (!PUNCH_KINDS.has(card.kind)) continue;
    const land = card.startSec + OVERLAY_ENTER_SEC;
    const next = overlays.slice(i + 1).find((o) => o.startSec > card.startSec + EPS);
    if (next && next.startSec - land < hold - EPS) {
      out.push({
        code: "RL005",
        severity: "warn",
        t: next.startSec,
        message: `${next.id} starts ${round(next.startSec - land)} s after ${card.kind} ${card.id} lands (hold ${hold} s)`,
        fix: `start ${next.id} at ≥ ${round(land + hold)} s`
      });
    }
  }

  // RL006 — cadence band.
  const [minLen, maxLen] = shotLengthBand(format, pack);
  for (const shot of shots) {
    const len = shot.endTime - shot.startTime;
    if (len < minLen - EPS || len > maxLen + EPS) {
      out.push({
        code: "RL006",
        severity: "warn",
        t: shot.startTime,
        shotId: shot.shotId,
        message: `shot ${shot.shotId} lasts ${round(len)} s; ${format} band is ${minLen}–${maxLen} s`,
        fix: len < minLen ? "merge with a neighbour or extend the beat" : "split the beat into two shots"
      });
    }
  }

  // RL007 — ≤ 2 consecutive shots with the same overlay kind.
  const shotKinds = shots.map((s) => overlays.find((o) => o.startSec >= s.startTime - EPS && o.startSec < s.endTime - EPS)?.kind);
  let run = 1;
  for (let i = 1; i < shots.length; i += 1) {
    if (shotKinds[i] !== undefined && shotKinds[i] === shotKinds[i - 1]) {
      run += 1;
      if (run === 3) {
        out.push({
          code: "RL007",
          severity: "warn",
          t: shots[i]!.startTime,
          shotId: shots[i]!.shotId,
          message: `three consecutive shots use ${shotKinds[i]} overlays (ending ${shots[i]!.shotId})`,
          fix: "swap one for a different visual from the pack's preferred overlays"
        });
      }
    } else run = 1;
  }

  // RL008 — dark-UI monoculture.
  if (pack && !pack.rules.darkUiAllowed && overlays.length > 0) {
    const paper = doc.editorial?.palette?.paper ?? pack.palette.paper;
    const cc = doc.set.clearColor;
    const darkBg = relativeLuminance(paper) < 0.18 || 0.2126 * cc[0] + 0.7152 * cc[1] + 0.0722 * cc[2] < 0.12;
    const cards = overlays.filter((o) => o.kind === "callout" || o.kind === "metric").length;
    if (darkBg && cards / overlays.length > 0.6) {
      out.push({
        code: "RL008",
        severity: "warn",
        message: `${Math.round((cards / overlays.length) * 100)} % of overlays are callout/metric cards on a dark background; pack ${pack.id} avoids dark UI`,
        fix: "replace some cards with charts, maps or editorial marks"
      });
    }
  }

  // RL009 — SFX density and spacing. Contact Foley (footsteps, grips) is diegetic and tied to
  // picture: it is exempt from the density ceiling and may sit 80 ms from another contact event.
  const allEvents = [...(doc.soundEvents ?? [])].sort((a, b) => a.t - b.t);
  const densityEvents = allEvents.filter((e) => e.source !== "contact");
  if (densityEvents.length > 0 && doc.duration > 0 && densityEvents.length / doc.duration > 1 / 0.6 + EPS) {
    out.push({
      code: "RL009",
      severity: "warn",
      message: `${densityEvents.length} sound events in ${round(doc.duration)} s exceeds 1 per 0.6 s`,
      fix: "remove the lowest-priority SFX (data_tick, whoosh) until density ≤ 1/0.6 s"
    });
  }
  for (let i = 1; i < allEvents.length; i += 1) {
    const gap = allEvents[i]!.t - allEvents[i - 1]!.t;
    const minGap = allEvents[i]!.source === "contact" && allEvents[i - 1]!.source === "contact" ? CONTACT_MIN_SPACING_SEC : 0.25;
    if (gap < minGap - EPS) {
      out.push({
        code: "RL009",
        severity: "warn",
        t: allEvents[i]!.t,
        message: `sound events ${allEvents[i - 1]!.id} and ${allEvents[i]!.id} are ${round(gap)} s apart (min ${minGap} s)`,
        fix: `move or drop ${allEvents[i]!.id}`
      });
    }
  }

  // RL013 — a declared contact (blocking shots[].contacts) with no sound event within ±60 ms of its onset.
  for (const b of doc.blocking ?? []) {
    for (const sb of b.shots) {
      for (const c of sb.contacts ?? []) {
        const onset = c.window[0];
        if (allEvents.some((e) => Math.abs(e.t - onset) <= CONTACT_SOUND_TOLERANCE_SEC + EPS)) continue;
        out.push({
          code: "RL013",
          severity: "info",
          t: onset,
          shotId: sb.shotId,
          message: `contact ${c.id} (${b.characterId} ${c.effector}) at ${round(onset)} s has no sound event within ±${CONTACT_SOUND_TOLERANCE_SEC * 1000} ms`,
          fix: "run `animation-scene foley contact --replace` after a render, or add a footstep/grip sound at the contact onset"
        });
      }
    }
  }

  // RL010 — payoff: end card or CTA in the last 15 %.
  const tailStart = doc.duration * 0.85;
  const hasPayoff = overlays.some((o) => o.endSec > tailStart + EPS && (o.kind === "end-card" || CTA_RE.test(`${o.headline} ${o.subtext ?? ""}`)));
  if (!hasPayoff) {
    out.push({
      code: "RL010",
      severity: "warn",
      t: round(tailStart),
      message: `no end-card or call-to-action overlay in the last 15 % (after ${round(tailStart)} s)`,
      fix: "add an end-card overlay covering the final shot"
    });
  }

  // RL011 — caption line length per aspect (wrapped into ≤ 2 rows).
  for (const aspect of aspects) {
    const limit = aspect === "9:16" ? CAPTION_CHARS_9X16 : CAPTION_CHARS_16X9;
    for (const line of lines) {
      const rows = wrapCaption(line.text, limit);
      const tooLong = rows.find((r) => r.length > limit);
      if (rows.length > CAPTION_MAX_ROWS || tooLong) {
        out.push({
          code: "RL011",
          severity: "warn",
          t: line.startTime,
          message: tooLong
            ? `caption ${line.lineId} has a ${tooLong.length}-char row (${aspect} limit ${limit})`
            : `caption ${line.lineId} needs ${rows.length} rows at ${limit} chars (${aspect}); max ${CAPTION_MAX_ROWS}`,
          fix: `split the line so each caption fits ${CAPTION_MAX_ROWS} × ${limit} chars`
        });
      }
    }
  }

  // RL012 — portrait reframe while a 3D beat is active.
  if (aspects.includes("9:16")) {
    for (const shot of shots) {
      if (shot.cameraPortrait) continue;
      const active = beats.find((b) => overlapsWindow(b.startSec, b.endSec, shot.startTime, shot.endTime));
      if (active) {
        out.push({
          code: "RL012",
          severity: "warn",
          t: shot.startTime,
          shotId: shot.shotId,
          message: `9:16 shot ${shot.shotId} has no cameraPortrait while explainer3d ${active.id} is active`,
          fix: "add an independent cameraPortrait framing (never center-crop)"
        });
      }
    }
  }

  return out.sort((a, b) => (a.t ?? -1) - (b.t ?? -1) || a.code.localeCompare(b.code));
}

function resolvePack(doc: EpisodeDocument): StylePack | undefined {
  if (!doc.stylePackId) return undefined;
  try {
    return loadStylePacks().find((p) => p.id === doc.stylePackId);
  } catch {
    return undefined;
  }
}

/** Entry point for `animation-scene lint [--strict] [--json]`. */
export async function runPacingLintVerb(argv: readonly string[]): Promise<number> {
  const json = argFlag(argv, "json");
  const strict = argFlag(argv, "strict");
  let doc: EpisodeDocument;
  try {
    doc = loadWorkingDoc();
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (json) console.log(JSON.stringify({ ok: false, error: message }, null, 2));
    else console.error(`lint: ${message}`);
    return 2;
  }
  const pack = resolvePack(doc);
  const advisories = runPacingLint(doc, pack);
  const warns = advisories.filter((a) => a.severity === "warn").length;
  const failed = strict && warns > 0;
  if (json) {
    console.log(JSON.stringify({ ok: !failed, strict, stylePackId: pack?.id ?? null, warnCount: warns, advisories }, null, 2));
  } else {
    if (advisories.length === 0) console.log("lint: no pacing advisories");
    for (const a of advisories) {
      const at = a.t !== undefined ? `${a.t.toFixed(2).padStart(7)} s` : "        -";
      console.log(`${a.code} ${a.severity.padEnd(4)} ${at}  ${a.message}${a.fix ? `\n${" ".repeat(24)}fix: ${a.fix}` : ""}`);
    }
    console.log(`${advisories.length} advisory(ies), ${warns} warn${pack ? ` · pack ${pack.id}` : ""}${strict ? " · strict" : ""}`);
  }
  return failed ? 1 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  runPacingLintVerb(process.argv.slice(2)).then((code) => process.exit(code));
}
