/**
 * pre-render-lint-cli.ts — `animation-scene lint --pre-render [--json]` (P3-WP-6).
 *
 * Runs `runPreRenderLint` on the working document. Exit 1 when any error finding fires (the render
 * would fail or ship broken), 0 otherwise; warnings never block.
 */
import { existsSync } from "node:fs";
import { pathToFileURL } from "node:url";
import type { EpisodeDocument } from "../src/episode-document.js";
import { runPreRenderLint } from "../src/qc/pre-render-lint.js";
import { loadStylePacks, type StylePack } from "../src/style-pack.js";
import { argFlag, loadWorkingDoc, TEMPLATE_DIR } from "./lib/doc-store.js";

function resolvePack(doc: EpisodeDocument): StylePack | undefined {
  if (!doc.stylePackId) return undefined;
  try {
    return loadStylePacks().find((p) => p.id === doc.stylePackId);
  } catch {
    return undefined;
  }
}

export async function runPreRenderLintVerb(argv: readonly string[]): Promise<number> {
  const json = argFlag(argv, "json");
  let doc: EpisodeDocument;
  try {
    doc = loadWorkingDoc();
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (json) console.log(JSON.stringify({ ok: false, error: message }, null, 2));
    else console.error(`lint --pre-render: ${message}`);
    return 2;
  }
  const pack = resolvePack(doc);
  const findings = runPreRenderLint(doc, { root: TEMPLATE_DIR, fileExists: existsSync, ...(pack ? { pack } : {}) });
  const errors = findings.filter((f) => f.severity === "error").length;
  if (json) {
    console.log(JSON.stringify({ ok: errors === 0, errorCount: errors, findings }, null, 2));
  } else {
    if (findings.length === 0) console.log("lint --pre-render: ready to render");
    for (const f of findings) console.log(`${f.code} ${f.severity.padEnd(5)} ${f.message}${f.fix ? `\n${" ".repeat(12)}fix: ${f.fix}` : ""}`);
    if (findings.length > 0) console.log(`${findings.length} finding(s), ${errors} error(s)`);
  }
  return errors > 0 ? 1 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  runPreRenderLintVerb(process.argv.slice(2)).then((code) => process.exit(code));
}
