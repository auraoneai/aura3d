/**
 * `look judge --compare <compare.json>`: judge a look take against its matched control take.
 *
 * Builds one labelled contact sheet (look left, control right, one row per shot) from the pairs in
 * `compare.json`, written by `look control` or `scene render --control`. With `--judge prism` it
 * also asks a vision model what the look adds and whether to keep it. Without it, only the sheet
 * is written. A comparison whose takes do not match is refused, because it would prove nothing.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";

export const LOOK_COMPARE_JUDGEMENT_SCHEMA = "aura3d.look-compare-judgement/1" as const;
export const LOOK_COMPARE_MODEL = "claude-opus-5.5";
/** Rows on the sheet; more pairs are sampled evenly, always keeping the first and last. */
export const LOOK_COMPARE_MAX_ROWS = 6;
const CELL_WIDTH = 720;
const LABEL_HEIGHT = 36;
const GAP = 8;

interface ComparePair {
  readonly look: string;
  readonly control: string;
  readonly shot?: string;
  readonly aspect?: string;
  readonly still?: string;
}
interface CompareInput {
  readonly recipeId: string;
  readonly matched: boolean;
  readonly mismatches: readonly string[];
  readonly judgePrompt: string;
  readonly pairs: readonly ComparePair[];
}
export interface LookCompareVerdict {
  readonly verdict: "keep" | "revise" | "drop";
  readonly adds: string;
  readonly costs: string;
  readonly change: string;
}
type Io = { readonly cwd: string; stdout(s: string): void; stderr(s: string): void };

export function samplePairs<T>(pairs: readonly T[], max: number = LOOK_COMPARE_MAX_ROWS): T[] {
  if (pairs.length <= max) return [...pairs];
  return Array.from({ length: max }, (_, i) => pairs[Math.round((i * (pairs.length - 1)) / (max - 1))]!);
}

const xml = (s: string): string => s.replace(/[<>&"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** Labelled look | control sheet as JPEG. */
export async function buildCompareSheet(pairs: readonly ComparePair[]): Promise<Buffer> {
  const { default: sharp } = await import("sharp");
  const width = CELL_WIDTH * 2 + GAP;
  const layers: { input: Buffer; left: number; top: number }[] = [];
  let top = 0;
  for (const pair of pairs) {
    const cells = await Promise.all([pair.look, pair.control].map((file) => sharp(file).resize({ width: CELL_WIDTH }).png().toBuffer({ resolveWithObject: true })));
    const name = pair.shot ?? [pair.aspect, pair.still].filter(Boolean).join(" ");
    const label = (text: string, x: number): string => `<text x="${x}" y="25" font-family="sans-serif" font-size="20" fill="#fff">${xml(text)}</text>`;
    layers.push({
      input: Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${LABEL_HEIGHT}">${label(`LOOK  ${name}`, 8)}${label(`CONTROL  ${name}`, CELL_WIDTH + GAP + 8)}</svg>`),
      left: 0,
      top
    });
    top += LABEL_HEIGHT;
    cells.forEach((cell, i) => layers.push({ input: cell.data, left: i * (CELL_WIDTH + GAP), top }));
    top += Math.max(...cells.map((c) => c.info.height)) + GAP;
  }
  return sharp({ create: { width, height: top, channels: 3, background: "#141414" } }).composite(layers).jpeg({ quality: 88 }).toBuffer();
}

export function parseCompareVerdict(text: string): LookCompareVerdict {
  const raw = JSON.parse(text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1)) as Record<string, unknown>;
  if (raw.verdict !== "keep" && raw.verdict !== "revise" && raw.verdict !== "drop") throw new Error("verdict must be keep, revise or drop");
  const field = (key: "adds" | "costs" | "change"): string => {
    const value = raw[key];
    if (typeof value !== "string" || !value.trim()) throw new Error(`${key} must be a non-empty string`);
    return value.trim();
  };
  return { verdict: raw.verdict, adds: field("adds"), costs: field("costs"), change: field("change") };
}

async function askPrism(sheet: Buffer, input: CompareInput, rows: number, key: string, fetchImpl: typeof fetch): Promise<LookCompareVerdict> {
  const base = (process.env.PRISM_BASE_URL ?? "https://prism.auraone.ai").replace(/\/$/, "");
  const prompt = [
    input.judgePrompt,
    `The sheet has ${rows} row(s). Left is the LOOK take (recipe "${input.recipeId}"), right is the CONTROL take: same shot, camera, lights and seed with the look removed.`,
    "Judge only what is visible. If a row shows no visible difference, say so.",
    'Reply with one JSON object only: {"verdict":"keep|revise|drop","adds":"what the look adds","costs":"what it hides or harms","change":"the single most useful next change, or \\"none\\""}'
  ].join("\n");
  const res = await fetchImpl(`${base}/v1/messages`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-api-key": key, "anthropic-version": "2023-06-01" },
    body: JSON.stringify({
      model: LOOK_COMPARE_MODEL,
      max_tokens: 4096,
      messages: [{ role: "user", content: [{ type: "image", source: { type: "base64", media_type: "image/jpeg", data: sheet.toString("base64") } }, { type: "text", text: prompt }] }]
    })
  });
  if (!res.ok) throw new Error(`Prism /v1/messages -> HTTP ${res.status}`);
  const body = (await res.json()) as { content?: { type: string; text?: string }[] };
  return parseCompareVerdict((body.content ?? []).map((b) => (b.type === "text" ? b.text ?? "" : "")).join("\n"));
}

export async function runLookJudgeCompare(
  opts: { readonly compare: string; readonly prism: boolean; readonly json: boolean; readonly out?: string },
  io: Io,
  fetchImpl: typeof fetch = fetch
): Promise<number> {
  const file = resolve(io.cwd, opts.compare);
  if (!existsSync(file)) {
    io.stderr(`compare file not found: ${file}`);
    return 2;
  }
  let input: CompareInput;
  try {
    input = JSON.parse(readFileSync(file, "utf8")) as CompareInput;
  } catch {
    io.stderr(`compare file is not valid JSON: ${file}`);
    return 2;
  }
  if (!Array.isArray(input.pairs) || input.pairs.length === 0 || input.matched !== true) {
    io.stderr(`takes do not match, so the comparison proves nothing: ${(input.mismatches ?? []).join("; ") || "no look/control pairs"}`);
    return 1;
  }
  const at = (p: string): string => (isAbsolute(p) ? p : existsSync(resolve(io.cwd, p)) ? resolve(io.cwd, p) : resolve(dirname(file), p));
  const pairs = samplePairs(input.pairs).map((p) => ({ ...p, look: at(p.look), control: at(p.control) }));
  const missing = pairs.flatMap((p) => [p.look, p.control]).filter((p) => !existsSync(p));
  if (missing.length > 0) {
    io.stderr(`missing still(s): ${missing.join(", ")}`);
    return 1;
  }
  const keyFile = process.env.PRISM_KEY_FILE;
  const key = process.env.PRISM_API_KEY?.trim() || (keyFile ? readFileSync(keyFile, "utf8").trim() : "");
  if (opts.prism && !key) {
    io.stderr("judge-unavailable: set PRISM_API_KEY or PRISM_KEY_FILE");
    return 2;
  }
  const sheet = await buildCompareSheet(pairs);
  const sheetPath = join(dirname(file), "compare-sheet.jpg");
  writeFileSync(sheetPath, sheet);
  let judgement: LookCompareVerdict | undefined;
  if (opts.prism) {
    try {
      judgement = await askPrism(sheet, input, pairs.length, key, fetchImpl);
    } catch (e) {
      io.stderr(`prism judge failed: ${String(e instanceof Error ? e.message : e).split(key).join("[redacted]").slice(0, 300)}`);
      return 1;
    }
  }
  const report = { schema: LOOK_COMPARE_JUDGEMENT_SCHEMA, recipeId: input.recipeId, sheet: sheetPath, rows: pairs.length, pairs: input.pairs.length, ...(judgement ? { judge: "prism", model: LOOK_COMPARE_MODEL, ...judgement } : {}) };
  const out = resolve(io.cwd, opts.out ?? join(dirname(file), "compare-judgement.json"));
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, `${JSON.stringify(report, null, 2)}\n`);
  if (opts.json) io.stdout(JSON.stringify(report, null, 2));
  else {
    io.stdout(`contact sheet: ${relative(io.cwd, sheetPath) || sheetPath} (${pairs.length} of ${input.pairs.length} pair(s), look left, control right)`);
    if (judgement) io.stdout([`verdict: ${judgement.verdict}`, `adds: ${judgement.adds}`, `costs: ${judgement.costs}`, `next change: ${judgement.change}`].join("\n"));
    else io.stdout("add --judge prism for a verdict");
  }
  return 0;
}
