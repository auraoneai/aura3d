/**
 * style-deal.ts — `animation-scene style deal [--count 3] [--avoid 5] [--seed n] [--aspect 16:9|9:16] [--json]`
 * (Part III, P3-WP-7).
 *
 * Deals style packs that avoid the packs and caption presets of the last N logged episodes and
 * pass the mirror test (similarity ≤ 0.7 to each of the last 5). The same seed and log always
 * deal the same packs. Exit codes: 0 ok, 1 nothing dealable, 2 usage.
 */
import { realpathSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { dealStylePacks, episodeLogPath, readEpisodeLog, type DealResult } from "../src/anti-repeat.js";
import { loadStylePacks, type StylePack } from "../src/style-pack.js";
import { argFlag, argOpt } from "./lib/doc-store.js";

const USAGE = "style deal [--count 3] [--avoid 5] [--seed n] [--aspect 16:9|9:16] [--json]";

function intOpt(argv: readonly string[], name: string): number | undefined | null {
  const raw = argOpt(argv, name);
  if (raw === undefined) return undefined;
  const n = Number(raw);
  return Number.isInteger(n) && n >= 0 ? n : null;
}

export interface StyleDealOptions {
  readonly count?: number;
  readonly avoid?: number;
  readonly seed?: number;
  readonly aspect?: "16:9" | "9:16";
  readonly projectDir?: string;
  readonly packs?: readonly StylePack[];
}

export function runStyleDeal(opts: StyleDealOptions = {}): DealResult & { readonly logPath: string; readonly logEntries: number } {
  const entries = readEpisodeLog(opts.projectDir).entries;
  const result = dealStylePacks(opts.packs ?? loadStylePacks(), entries, {
    ...(opts.count !== undefined ? { count: opts.count } : {}),
    ...(opts.avoid !== undefined ? { avoid: opts.avoid } : {}),
    ...(opts.seed !== undefined ? { seed: opts.seed } : {}),
    ...(opts.aspect ? { aspect: opts.aspect } : {})
  });
  return { ...result, logPath: episodeLogPath(opts.projectDir), logEntries: entries.length };
}

/** Entry point (argv may start with `deal`, which is ignored). */
export async function runStyleDealVerb(argv: readonly string[]): Promise<number> {
  const args = argv[0] === "deal" ? argv.slice(1) : argv;
  const json = argFlag(args, "json");
  const count = intOpt(args, "count");
  const avoid = intOpt(args, "avoid");
  const seed = intOpt(args, "seed");
  const aspect = argOpt(args, "aspect");
  if (count === null || avoid === null || seed === null || count === 0 || (aspect && aspect !== "16:9" && aspect !== "9:16")) {
    if (json) console.log(JSON.stringify({ ok: false, error: `usage: ${USAGE}` }, null, 2));
    else console.error(`usage: ${USAGE}`);
    return 2;
  }
  try {
    const r = runStyleDeal({
      ...(count !== undefined ? { count } : {}),
      ...(avoid !== undefined ? { avoid } : {}),
      ...(seed !== undefined ? { seed } : {}),
      ...(aspect ? { aspect: aspect as "16:9" | "9:16" } : {})
    });
    if (json) {
      console.log(JSON.stringify({ ok: r.dealt.length > 0, ...r }, null, 2));
    } else {
      console.log(`dealt ${r.dealt.length} pack(s) · seed ${r.seed} · avoiding last ${r.avoid} of ${r.logEntries} logged episode(s)`);
      for (const p of r.dealt) {
        console.log(`  ${p.id.padEnd(24)} ${p.category.padEnd(12)} caption ${p.captionPreset.padEnd(16)} mirror ${p.mirrorScore.toFixed(2)}  ${p.title}`);
      }
      if (r.excluded.recentPacks.length > 0) console.log(`skipped recent packs: ${r.excluded.recentPacks.join(", ")}`);
      if (r.rejectedAsMirror.length > 0) console.log(`rejected as mirrors (> 0.7): ${r.rejectedAsMirror.map((x) => `${x.id} ${x.score.toFixed(2)}`).join(", ")}`);
      if (r.captionRuleRelaxed) console.log("note: not enough packs with an unused caption preset; filled with the least similar packs");
      if (r.dealt.length > 0) console.log(`next: pnpm scene style apply ${r.dealt[0]!.id}   (replay this deal with --seed ${r.seed})`);
    }
    return r.dealt.length > 0 ? 0 : 1;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (json) console.log(JSON.stringify({ ok: false, error: message }, null, 2));
    else console.error(`style deal: ${message}`);
    return 1;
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
  runStyleDealVerb(process.argv.slice(2)).then((code) => process.exit(code));
}
