/**
 * style-pack-cli.ts — `animation-scene style <list|show|apply|validate>` (ExplainerMotion WP-1).
 *
 *   tsx scripts/style-pack-cli.ts list [--category <c>] [--json]
 *   tsx scripts/style-pack-cli.ts show <id> [--json]
 *   tsx scripts/style-pack-cli.ts apply <id> [--keep-set] [--keep-editorial] [--keep-audio] [--json]
 *   tsx scripts/style-pack-cli.ts validate [<id> | --all] [--json]
 *
 * Exit codes: 0 ok, 1 validation/edit failure, 2 usage error or unknown pack id.
 */
import { pathToFileURL } from "node:url";
import {
  applyStylePack,
  diffStylePackApply,
  loadStylePacks,
  readStylePackFiles,
  STYLE_PACK_CATEGORIES,
  STYLE_PACKS_DIR,
  stylePackCompatibilityWarnings,
  suggestStylePackId,
  type StylePack
} from "../src/style-pack.js";
import type { StylePackCategory } from "../src/episode-document.js";
import { argFlag, argOpt, argPositionals, loadWorkingDoc, saveWorkingDoc } from "./lib/doc-store.js";
import { validateEpisodeDocumentShape } from "../src/episode-document.js";

const USAGE = [
  "style list [--category <c>] [--json]",
  "style show <id> [--json]",
  "style apply <id> [--keep-set] [--keep-editorial] [--keep-audio] [--json]",
  "style validate [<id> | --all] [--json]"
].join("\n  ");

function pad(s: string, n: number): string {
  return s.length >= n ? `${s.slice(0, n - 1)}…` : s.padEnd(n);
}

function printJson(value: unknown): void {
  console.log(JSON.stringify(value, null, 2));
}

function unknownPack(id: string, packs: readonly StylePack[], json: boolean): number {
  const hint = suggestStylePackId(id, packs.map((p) => p.id));
  const message = `unknown style pack "${id}"${hint ? ` (did you mean "${hint}"?)` : ""}`;
  if (json) printJson({ ok: false, error: message, suggestion: hint ?? null });
  else console.error(`${message}\n  fix: pnpm scene style list`);
  return 2;
}

function listVerb(argv: readonly string[], json: boolean): number {
  const category = argOpt(argv, "category");
  if (category && !(STYLE_PACK_CATEGORIES as readonly string[]).includes(category)) {
    console.error(`unknown category "${category}"\n  fix: use one of ${STYLE_PACK_CATEGORIES.join(", ")}`);
    return 2;
  }
  const packs = loadStylePacks().filter((p) => !category || p.category === (category as StylePackCategory));
  if (json) {
    printJson({ packs: packs.map((p) => ({ id: p.id, title: p.title, tagline: p.tagline, category: p.category, supports: p.supports })) });
    return 0;
  }
  console.log(`${pad("ID", 24)} ${pad("CATEGORY", 13)} ${pad("SUPPORTS", 12)} TITLE`);
  for (const p of packs) console.log(`${pad(p.id, 24)} ${pad(p.category, 13)} ${pad(p.supports.join(","), 12)} ${p.title}`);
  console.log(`${packs.length} pack(s)`);
  return 0;
}

function showVerb(argv: readonly string[], json: boolean): number {
  const id = argPositionals(argv)[1];
  if (!id) {
    console.error(`usage: ${USAGE}`);
    return 2;
  }
  const packs = loadStylePacks();
  const pack = packs.find((p) => p.id === id);
  if (!pack) return unknownPack(id, packs, json);
  if (json) {
    printJson(pack);
    return 0;
  }
  console.log(`${pack.title} (${pack.id}) — ${pack.category}, ${pack.supports.join(" / ")}`);
  console.log(pack.tagline);
  console.log(`set:        ${pack.set.templateId} · post ${pack.set.lookPostPass}${pack.set.cosmicPreset ? ` · ${pack.set.cosmicPreset}` : ""}${pack.set.dioramaArchetype ? ` · ${pack.set.dioramaArchetype}` : ""}`);
  console.log(`palette:    ink ${pack.palette.ink} · paper ${pack.palette.paper} · accent ${pack.palette.accent}`);
  console.log(`type:       display ${pack.typography.display} · body ${pack.typography.body} · budget ${pack.typography.typeBudgetPerBeat}/beat`);
  console.log(`camera:     ${pack.camera.grammar} · short ${pack.camera.shotLengthSec.short.join("–")} s · long-form ${pack.camera.shotLengthSec.longForm.join("–")} s`);
  console.log(`editorial:  ${pack.editorial.composition16x9} / ${pack.editorial.composition9x16} · captions ${pack.editorial.captionPreset} · transition ${pack.editorial.transition} · punch ${pack.editorial.beatPunch ? "on" : "off"}`);
  console.log(`overlays:   ${pack.editorial.preferredOverlays.join(", ")}`);
  console.log(`3D:         ${(pack.explainer3d ?? []).join(", ") || "(none)"}`);
  console.log(`audio:      bed ${pack.audio.proceduralBed} · foley ${Object.entries(pack.audio.foleyMap).map(([k, v]) => `${k}→${v!.sfx}`).join(", ")}`);
  console.log(`rules:      dark UI ${pack.rules.darkUiAllowed ? "allowed" : "avoid"} · hold after punch ${pack.rules.holdAfterPunchSec} s · max text ${pack.rules.maxOnscreenTextItems}`);
  console.log("");
  console.log(`${pad("BEAT", 8)} ${pad("CAMERA", 48)} GRAPHIC`);
  for (const row of pack.shotGrammar) console.log(`${pad(row.beat, 8)} ${pad(row.camera, 48)} ${row.graphic}`);
  return 0;
}

function applyVerb(argv: readonly string[], json: boolean): number {
  const id = argPositionals(argv)[1];
  if (!id) {
    console.error(`usage: ${USAGE}`);
    return 2;
  }
  const packs = loadStylePacks();
  const pack = packs.find((p) => p.id === id);
  if (!pack) return unknownPack(id, packs, json);
  const before = loadWorkingDoc();
  const after = applyStylePack(before, pack, {
    keepSet: argFlag(argv, "keep-set"),
    keepEditorial: argFlag(argv, "keep-editorial"),
    keepAudio: argFlag(argv, "keep-audio")
  });
  const warnings = stylePackCompatibilityWarnings(before, pack);
  const diff = diffStylePackApply(before, after);
  const v = validateEpisodeDocumentShape(after);
  if (!v.ok) {
    if (json) printJson({ ok: false, errors: v.errors });
    else console.error(`REJECTED — applying ${pack.id} would break the scene:\n - ${v.errors.join("\n - ")}`);
    return 1;
  }
  if (diff.length > 0) saveWorkingDoc(after, before);
  if (json) {
    printJson({ ok: true, pack: pack.id, changed: diff.length > 0, diff, warnings });
    return 0;
  }
  for (const w of warnings) console.warn(`warn: ${w}`);
  if (diff.length === 0) {
    console.log(`style ${pack.id} already applied — no changes`);
    return 0;
  }
  console.log(`applied style ${pack.id} (${diff.length} change(s); undo with: pnpm scene undo)`);
  for (const line of diff) console.log(`  ${line}`);
  return 0;
}

function validateVerb(argv: readonly string[], json: boolean): number {
  const files = readStylePackFiles();
  const id = argPositionals(argv)[1];
  const all = argFlag(argv, "all") || !id;
  const selected = all ? files : files.filter((f) => f.fileId === id);
  if (!all && selected.length === 0) {
    const hint = suggestStylePackId(id!, files.map((f) => f.fileId));
    const message = `unknown style pack "${id}"${hint ? ` (did you mean "${hint}"?)` : ""}`;
    if (json) printJson({ ok: false, error: message, suggestion: hint ?? null });
    else console.error(`${message}\n  fix: pnpm scene style list`);
    return 2;
  }
  if (selected.length === 0) {
    const message = `no style packs found in ${STYLE_PACKS_DIR}`;
    if (json) printJson({ ok: false, error: message });
    else console.error(message);
    return 1;
  }
  const failed = selected.filter((f) => f.errors.length > 0);
  if (json) {
    printJson({ ok: failed.length === 0, checked: selected.length, results: selected.map((f) => ({ id: f.fileId, ok: f.errors.length === 0, errors: f.errors })) });
    return failed.length === 0 ? 0 : 1;
  }
  for (const f of selected) {
    console.log(`${f.errors.length === 0 ? "PASS" : "FAIL"} ${f.fileId}`);
    for (const e of f.errors) console.log(`  - ${e}`);
  }
  console.log(`${selected.length - failed.length}/${selected.length} pack(s) valid`);
  return failed.length === 0 ? 0 : 1;
}

/** Entry point for `animation-scene style …` (argv excludes the `style` verb itself). */
export async function runStyleVerb(argv: readonly string[]): Promise<number> {
  const json = argFlag(argv, "json");
  const sub = argPositionals(argv)[0];
  try {
    switch (sub) {
      case "list":
        return listVerb(argv, json);
      case "show":
        return showVerb(argv, json);
      case "apply":
        return applyVerb(argv, json);
      case "validate":
        return validateVerb(argv, json);
      default:
        console.error(`usage:\n  ${USAGE}`);
        return 2;
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (json) printJson({ ok: false, error: message });
    else console.error(`style ${sub}: ${message}`);
    return 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  runStyleVerb(process.argv.slice(2)).then((code) => process.exit(code));
}
