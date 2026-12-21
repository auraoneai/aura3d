/**
 * doc-store.ts — shared working-document persistence for ExplainerMotion sub-CLIs.
 *
 * Mirrors `animation-scene.ts` loadDoc/loadHistory/persist exactly (same paths, same
 * 50-step undo history, same `AURA_DOCUMENT` override) so `style`, `storyboard`, `foley`,
 * `explain3d`, … edits are undoable through `animation-scene undo`.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { validateEpisodeDocumentShape, type EpisodeDocument } from "../../src/episode-document.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
export const TEMPLATE_DIR = resolve(__dirname, "..", "..");
export const STATE_DIR = resolve(TEMPLATE_DIR, "dist", "scene");

export function workingDocPath(): string {
  return process.env.AURA_DOCUMENT ? resolve(process.env.AURA_DOCUMENT) : resolve(STATE_DIR, "working.document.json");
}

export function workingHistoryPath(): string {
  return process.env.AURA_DOCUMENT ? `${workingDocPath()}.history.json` : resolve(STATE_DIR, "working.history.json");
}

export function hasWorkingDoc(): boolean {
  return existsSync(workingDocPath());
}

export function loadWorkingDoc(): EpisodeDocument {
  const p = workingDocPath();
  if (!existsSync(p)) throw new Error("no working scene. Run: animation-scene new");
  return JSON.parse(readFileSync(p, "utf8")) as EpisodeDocument;
}

export function loadWorkingHistory(): EpisodeDocument[] {
  const p = workingHistoryPath();
  return existsSync(p) ? (JSON.parse(readFileSync(p, "utf8")) as EpisodeDocument[]) : [];
}

/** Persist `next`, pushing `previous` onto the 50-step undo history. */
export function saveWorkingDoc(next: EpisodeDocument, previous: EpisodeDocument | null): void {
  const docPath = workingDocPath();
  mkdirSync(dirname(docPath), { recursive: true });
  writeFileSync(docPath, `${JSON.stringify(next, null, 2)}\n`);
  if (previous) {
    const history = [...loadWorkingHistory(), previous].slice(-50);
    writeFileSync(workingHistoryPath(), `${JSON.stringify(history, null, 2)}\n`);
  }
}

/**
 * Load → transform → shape-validate → persist with history. Throws with all errors joined
 * when the edit would break the document (callers print + exit non-zero).
 */
export function editWorkingDoc(transform: (doc: EpisodeDocument) => EpisodeDocument): EpisodeDocument {
  const current = loadWorkingDoc();
  const next = transform(current);
  const v = validateEpisodeDocumentShape(next);
  if (!v.ok) throw new Error(`REJECTED — edit would break the scene:\n - ${v.errors.join("\n - ")}`);
  saveWorkingDoc(next, current);
  return next;
}

/** Minimal `--name value` / `--flag` argv helpers shared by sub-CLIs. */
export function argOpt(argv: readonly string[], name: string): string | undefined {
  const i = argv.indexOf(`--${name}`);
  if (i < 0) return undefined;
  const v = argv[i + 1];
  return v === undefined || v.startsWith("--") ? undefined : v;
}

export function argFlag(argv: readonly string[], name: string): boolean {
  return argv.includes(`--${name}`);
}

/** Positional args (not flags, not flag values). */
export function argPositionals(argv: readonly string[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i]!;
    if (a.startsWith("--")) {
      const next = argv[i + 1];
      if (next !== undefined && !next.startsWith("--")) i += 1;
      continue;
    }
    out.push(a);
  }
  return out;
}

/** Parse inline JSON or `@path/to/file.json`. */
export function readJsonArg<T>(raw: string): T {
  const text = raw.startsWith("@") ? readFileSync(resolve(raw.slice(1)), "utf8") : raw;
  return JSON.parse(text) as T;
}
