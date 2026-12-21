/**
 * runbook-cli.ts — `animation-scene status [--json]` (Part III, P3-WP-11).
 *
 * Prints the production runbook stage the project is in, the artifacts that stage still needs,
 * the slideshow-risk summary, and the next command. Read-only. Exit code 0 (status is
 * informational), 2 on usage errors.
 */
import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { EpisodeDocument } from "../src/episode-document.js";
import { computeRunbookStatus, formatRunbookStatus, type RunbookStatus } from "../src/runbook.js";
import { argFlag, argOpt, TEMPLATE_DIR, workingDocPath } from "./lib/doc-store.js";

/** Project-relative file list under `dist/` (bounded depth; the runbook only looks there). */
export function listProjectArtifacts(projectDir: string, maxDepth = 4): string[] {
  const out: string[] = [];
  const walk = (dir: string, depth: number): void => {
    if (depth > maxDepth || !existsSync(dir)) return;
    for (const name of readdirSync(dir)) {
      if (name === "node_modules" || name.startsWith(".")) continue;
      const full = join(dir, name);
      let st;
      try {
        st = statSync(full);
      } catch {
        continue;
      }
      if (st.isDirectory()) walk(full, depth + 1);
      else if (name.endsWith(".json")) out.push(relative(projectDir, full).split("\\").join("/"));
    }
  };
  walk(join(projectDir, "dist"), 1);
  return out.sort();
}

export function runStatus(opts: { readonly projectDir?: string; readonly documentPath?: string } = {}): RunbookStatus & { readonly projectDir: string } {
  const projectDir = resolve(opts.projectDir ?? TEMPLATE_DIR);
  const files = listProjectArtifacts(projectDir);
  const docPath = resolve(opts.documentPath ?? workingDocPath());
  let doc: EpisodeDocument | null = null;
  if (existsSync(docPath)) {
    try {
      doc = JSON.parse(readFileSync(docPath, "utf8")) as EpisodeDocument;
    } catch {
      doc = null;
    }
    const rel = relative(projectDir, docPath).split("\\").join("/");
    if (!rel.startsWith("..") && !files.includes(rel)) files.push(rel);
    if (rel !== "dist/scene/working.document.json" && !files.includes("dist/scene/working.document.json")) files.push("dist/scene/working.document.json");
  }
  const status = computeRunbookStatus({
    files,
    doc,
    readJson: (p) => {
      try {
        return JSON.parse(readFileSync(resolve(projectDir, p), "utf8")) as unknown;
      } catch {
        return null;
      }
    }
  });
  return { ...status, projectDir };
}

/** Entry point for `animation-scene status …`. */
export async function runStatusVerb(argv: readonly string[]): Promise<number> {
  const json = argFlag(argv, "json");
  if (argFlag(argv, "help")) {
    console.log("usage: status [--project <dir>] [--document <json>] [--json]");
    return 0;
  }
  try {
    const project = argOpt(argv, "project");
    const document = argOpt(argv, "document");
    const status = runStatus({
      ...(project ? { projectDir: resolve(process.cwd(), project) } : {}),
      ...(document ? { documentPath: resolve(process.cwd(), document) } : {})
    });
    if (json) console.log(JSON.stringify(status, null, 2));
    else console.log(formatRunbookStatus(status));
    return 0;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (json) console.log(JSON.stringify({ ok: false, error: message }, null, 2));
    else console.error(`status: ${message}`);
    return 2;
  }
}

function isDirectMain(metaUrl: string): boolean {
  if (!process.argv[1]) return false;
  try {
    return pathToFileURL(realpathSync(fileURLToPath(metaUrl))).href === pathToFileURL(realpathSync(process.argv[1])).href;
  } catch {
    return metaUrl === pathToFileURL(resolve(process.argv[1])).href;
  }
}

if (isDirectMain(import.meta.url)) {
  runStatusVerb(process.argv.slice(2)).then((code) => process.exit(code));
}
