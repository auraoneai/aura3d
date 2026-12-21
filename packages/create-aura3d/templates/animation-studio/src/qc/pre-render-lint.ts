/**
 * pre-render-lint.ts — ExplainerMotion Part III P3-WP-6: `scene lint --pre-render`.
 *
 * Checks that would otherwise only surface minutes into a GPU render. Pure: file existence is
 * injected (`ctx.fileExists`) so tests need no filesystem.
 *
 *  PR001 error  missing asset file (cast/prop GLB, hero asset, cutaway image)
 *  PR002 error  unresolved TimeRef (unknown/ambiguous id, cycle, missing duration)
 *  PR003 error  duplicate id across cue types (shots, dialogue lines, overlays, cutaways, sound
 *               events, explainer3d beats, labels)
 *  PR004 error  overlay or cutaway with endSec ≤ startSec
 *  PR005 error  typography token with no system font stack (unknown token or a stack without a
 *               generic CSS family; webfonts are never downloaded at render time)
 *  PR006 error  sound event outside [0, duration]
 *  PR007        explainer3d beat incompatible with the set: needs the createAuraApp host (error when
 *               the set pins `renderHost: "low-level"`), drops cast characters (warn) and should be a
 *               kind the applied style pack lists (warn)
 */
import { isAbsolute, join } from "node:path";
import type { EpisodeDocument, FontToken, StyleTypography } from "../episode-document.js";
import type { StylePack } from "../style-pack.js";
import { resolveTimeline } from "../timing.js";

export interface PreRenderFinding {
  readonly code: `PR${string}`;
  readonly severity: "error" | "warn";
  readonly message: string;
  readonly id?: string;
  readonly fix?: string;
}

export interface PreRenderLintContext {
  /** Project root (asset urls starting with "/" resolve under `<root>/public` or `<root>`). */
  readonly root: string;
  readonly fileExists: (absPath: string) => boolean;
  /** The applied style pack (for its typography and explainer3d kinds), when known. */
  readonly pack?: StylePack;
}

/**
 * Font token → the generic CSS family its system stack ends in. Mirrors `FONT_TOKENS` in
 * `editorial/src/design-tokens.ts` (tests/pre-render-lint.test.ts keeps the two in step).
 */
export const SYSTEM_FONT_STACK_GENERIC: Readonly<Record<FontToken, string>> = {
  "display-grotesk": "sans-serif",
  "editorial-serif": "serif",
  "serif-italic": "serif",
  mono: "monospace",
  rounded: "sans-serif",
  "condensed-impact": "sans-serif",
  handwritten: "cursive"
};

/** Candidate absolute paths for an asset url; empty for remote/data urls (not checked). */
export function assetPathCandidates(url: string, root: string): string[] {
  const u = url.split(/[?#]/)[0]!.trim();
  if (!u || /^(https?:|data:|blob:)/i.test(u)) return [];
  if (u.startsWith("/")) return [join(root, "public", u), join(root, u), ...(isAbsolute(u) ? [u] : [])];
  return [join(root, u), join(root, "public", u)];
}

export function runPreRenderLint(doc: EpisodeDocument, ctx: PreRenderLintContext): PreRenderFinding[] {
  const out: PreRenderFinding[] = [];
  const { doc: resolved, errors: timeErrors } = resolveTimeline(doc);

  // PR001 — asset files.
  const assets: { id: string; url: string; what: string }[] = [
    ...doc.assets.characters.map((c) => ({ id: c.id, url: c.url, what: "character" })),
    ...doc.assets.props.flatMap((p) => (p.url ? [{ id: p.id, url: p.url, what: "prop" }] : [])),
    ...(doc.set.enhancement641?.dynamicInputs?.heroAssets ?? []).map((h) => ({ id: h.id, url: h.url, what: "hero asset" })),
    ...(doc.editorial?.cutaways ?? []).map((c) => ({ id: c.id, url: c.imagePath, what: "cutaway image" }))
  ];
  for (const a of assets) {
    const candidates = assetPathCandidates(a.url, ctx.root);
    if (candidates.length === 0) continue;
    if (!candidates.some((p) => ctx.fileExists(p))) {
      out.push({ code: "PR001", severity: "error", id: a.id, message: `${a.what} ${a.id}: file not found for "${a.url}"`, fix: "fix the path or re-admit it (aura3d assets resolve / assets add)" });
    }
  }

  // PR002 — TimeRefs.
  for (const e of timeErrors) out.push({ code: "PR002", severity: "error", message: `unresolved time reference: ${e}` });

  // PR003 — duplicate ids across cue types.
  const owners = new Map<string, string[]>();
  const own = (id: string | undefined, kind: string): void => {
    if (!id) return;
    const list = owners.get(id) ?? [];
    list.push(kind);
    owners.set(id, list);
  };
  for (const s of doc.shots) own(s.shotId, "shot");
  for (const l of doc.dialogue?.lines ?? []) own(l.lineId, "dialogue line");
  for (const o of doc.editorial?.overlays ?? []) own(o.id, "overlay");
  for (const c of doc.editorial?.cutaways ?? []) own(c.id, "cutaway");
  for (const e of doc.soundEvents ?? []) own(e.id, "sound event");
  for (const b of doc.explainer3d ?? []) own(b.id, "explainer3d beat");
  for (const name of Object.keys(doc.labels ?? {})) own(name, "label");
  for (const [id, kinds] of owners) {
    if (kinds.length > 1) out.push({ code: "PR003", severity: "error", id, message: `id "${id}" is used ${kinds.length}× (${kinds.join(", ")}); ids must be unique across cue types`, fix: "rename one of them" });
  }

  // PR004 — empty or inverted overlay windows (after TimeRef resolution).
  for (const o of resolved.editorial?.overlays ?? []) {
    if (!(o.endSec > o.startSec)) out.push({ code: "PR004", severity: "error", id: o.id, message: `overlay ${o.id}: endSec ${o.endSec} ≤ startSec ${o.startSec}` });
  }
  for (const c of resolved.editorial?.cutaways ?? []) {
    if (!(c.endSec > c.startSec)) out.push({ code: "PR004", severity: "error", id: c.id, message: `cutaway ${c.id}: endSec ${c.endSec} ≤ startSec ${c.startSec}` });
  }

  // PR005 — typography tokens must map to a system font stack.
  const typographies: { where: string; typo: StyleTypography }[] = [];
  if (doc.editorial?.typography) typographies.push({ where: "editorial.typography", typo: doc.editorial.typography });
  if (ctx.pack?.typography) typographies.push({ where: `style pack ${ctx.pack.id} typography`, typo: ctx.pack.typography });
  for (const { where, typo } of typographies) {
    for (const slot of ["display", "body", "label"] as const) {
      const token = typo[slot];
      if (token === undefined) continue;
      if (!(token in SYSTEM_FONT_STACK_GENERIC)) {
        out.push({ code: "PR005", severity: "error", message: `${where}.${slot}: font token "${String(token)}" has no system font stack`, fix: `use one of ${Object.keys(SYSTEM_FONT_STACK_GENERIC).join(", ")}` });
      }
    }
  }

  // PR006 — sound events on the episode clock.
  for (const e of resolved.soundEvents ?? []) {
    if (!(Number.isFinite(e.t) && e.t >= 0 && e.t <= doc.duration)) {
      out.push({ code: "PR006", severity: "error", id: e.id, message: `sound event ${e.id} at ${e.t}s is outside the episode [0, ${doc.duration}]s` });
    }
  }

  // PR007 — explainer3d beats vs the set.
  const beats = doc.explainer3d ?? [];
  if (beats.length > 0) {
    const enh = doc.set.enhancement641;
    if (enh?.renderHost === "low-level") {
      out.push({ code: "PR007", severity: "error", message: `set pins renderHost "low-level" but ${beats.length} explainer3d beat(s) need the createAuraApp broadcast stage host`, fix: 'set renderHost "auto" or "aura-app", or remove the beats' });
    }
    if (doc.assets.characters.length > 0) {
      out.push({ code: "PR007", severity: "warn", message: `explainer3d beats mount the broadcast stage host, which renders no cast characters (${doc.assets.characters.map((c) => c.id).join(", ")} will not appear)`, fix: "split character shots and explainer beats into separate episodes, or drop the cast" });
    }
    const allowed = ctx.pack?.explainer3d;
    if (allowed && allowed.length > 0) {
      for (const b of beats) {
        if (!allowed.includes(b.kind)) out.push({ code: "PR007", severity: "warn", id: b.id, message: `explainer3d ${b.id}: kind ${b.kind} is not one of style pack ${ctx.pack!.id}'s beats (${allowed.join(", ")})` });
      }
    }
  }

  return out;
}
