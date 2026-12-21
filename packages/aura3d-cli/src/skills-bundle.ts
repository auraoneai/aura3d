/**
 * Aura3D agent-skill metadata and the pinned plugin bundle (ExplainerMotion Part III, P3-WP-12).
 *
 * - `parseSkillFrontmatter` / `validateSkillMetadata`: the SKILL.md frontmatter contract
 *   (`name`, `description`, `when-to-use`, `compatibility`, `related-skills`), shared by
 *   `tools/agent-skills/check.ts` (`pnpm check:skills`) and the CLI.
 * - `aura3d skills details [--skills-dir <dir>] [--json]`: prints every skill's metadata, tier and files.
 * - `aura3d skills bundle --out <dir> [--pin <sha>] [--skills-dir <dir>] [--json]`: copies the skills into
 *   `<out>/skills/` and writes `<out>/plugin.json` (name, version, license, skills list with sha256 per file,
 *   version-pinned `@aura3d/mcp` server entry, git SHA) for marketplace submission.
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { readCliVersion } from "./cli-help.js";

/** Fixed `compatibility` vocabulary (what a skill's procedure needs from the environment). */
export const SKILL_COMPATIBILITY = [
  /** Visual verdicts need a real GPU (WebGPU/WebGL2 hardware adapter, never SwiftShader). */
  "real-gpu",
  /** Heavy renders and captures run on a remote lane (`tools/remote-acr/run.sh`, cloud GPU hosts). */
  "remote-render",
  /** Node.js 22.12 or newer (the repo and CLI engines floor). */
  "node>=22",
  /** Calls Kiro Prism routes (TTS, music, LLM, image) with a Prism key. */
  "prism",
  /** Needs network access (asset search, downloads, uploads). */
  "network",
  /** Some steps only run inside the Aura3D monorepo checkout. */
  "monorepo"
] as const;
export type SkillCompatibility = (typeof SKILL_COMPATIBILITY)[number];

export const SKILL_METADATA_KEYS = ["when-to-use", "compatibility", "related-skills"] as const;
export const MAX_WHEN_TO_USE_CHARS = 300;

export interface SkillFrontmatter {
  readonly name?: string;
  readonly description?: string;
  readonly whenToUse?: string;
  readonly compatibility?: readonly string[];
  readonly relatedSkills?: readonly string[];
  /** Raw `key: value` pairs as written. */
  readonly raw: Readonly<Record<string, string>>;
  /** SKILL.md body after the closing `---`. */
  readonly body: string;
  readonly bodyLines: number;
}

function parseFlowList(value: string): string[] | undefined {
  const trimmed = value.trim();
  if (!trimmed.startsWith("[") || !trimmed.endsWith("]")) return undefined;
  const inner = trimmed.slice(1, -1).trim();
  if (!inner) return [];
  return inner.split(",").map((item) => item.trim().replace(/^["']|["']$/g, ""));
}

function unquote(value: string): string {
  const v = value.trim();
  return (v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'")) ? v.slice(1, -1) : v;
}

/** Single-line `key: value` frontmatter (the format every Aura3D SKILL.md uses); lists are YAML flow lists. */
export function parseSkillFrontmatter(text: string): SkillFrontmatter | null {
  const match = /^---\n([\s\S]*?)\n---\n/.exec(text);
  if (!match) return null;
  const raw: Record<string, string> = {};
  for (const line of match[1]!.split("\n")) {
    const kv = /^([A-Za-z][\w-]*):\s*(.*)$/.exec(line);
    if (kv) raw[kv[1]!] = kv[2]!;
  }
  const body = text.slice(match[0].length);
  const list = (key: string): readonly string[] | undefined => (key in raw ? parseFlowList(raw[key]!) ?? [] : undefined);
  return {
    ...(raw.name !== undefined ? { name: unquote(raw.name) } : {}),
    ...(raw.description !== undefined ? { description: unquote(raw.description) } : {}),
    ...(raw["when-to-use"] !== undefined ? { whenToUse: unquote(raw["when-to-use"]) } : {}),
    ...(list("compatibility") ? { compatibility: list("compatibility") } : {}),
    ...(list("related-skills") ? { relatedSkills: list("related-skills") } : {}),
    raw,
    body,
    bodyLines: body.split("\n").length
  };
}

/** Errors for the P3-WP-12 keys: present, well-formed, vocabulary-only compatibility, existing related skills. */
export function validateSkillMetadata(rel: string, skill: string, fm: SkillFrontmatter, knownSkills: readonly string[]): string[] {
  const failures: string[] = [];
  const when = fm.whenToUse?.trim() ?? "";
  if (!when) failures.push(`${rel}: frontmatter needs a non-empty when-to-use`);
  else if (when.length > MAX_WHEN_TO_USE_CHARS) failures.push(`${rel}: when-to-use is ${when.length} chars (max ${MAX_WHEN_TO_USE_CHARS})`);
  else if (/`/.test(when)) failures.push(`${rel}: when-to-use must be plain text (no backticks)`);

  if (fm.raw.compatibility === undefined) failures.push(`${rel}: frontmatter needs compatibility: [..] from ${SKILL_COMPATIBILITY.join(", ")}`);
  else if (parseFlowList(fm.raw.compatibility) === undefined) failures.push(`${rel}: compatibility must be a [a, b] list`);
  else {
    const values = fm.compatibility ?? [];
    if (values.length === 0) failures.push(`${rel}: compatibility must list at least one value`);
    for (const v of values) if (!(SKILL_COMPATIBILITY as readonly string[]).includes(v)) failures.push(`${rel}: unknown compatibility "${v}" (allowed: ${SKILL_COMPATIBILITY.join(", ")})`);
    if (new Set(values).size !== values.length) failures.push(`${rel}: compatibility has duplicates`);
  }

  if (fm.raw["related-skills"] === undefined) failures.push(`${rel}: frontmatter needs related-skills: [..]`);
  else if (parseFlowList(fm.raw["related-skills"]) === undefined) failures.push(`${rel}: related-skills must be a [a, b] list`);
  else {
    const values = fm.relatedSkills ?? [];
    if (values.length === 0) failures.push(`${rel}: related-skills must name at least one skill`);
    for (const v of values) {
      if (v === skill) failures.push(`${rel}: related-skills lists the skill itself`);
      else if (!knownSkills.includes(v)) failures.push(`${rel}: related skill "${v}" does not exist`);
    }
    if (new Set(values).size !== values.length) failures.push(`${rel}: related-skills has duplicates`);
  }
  return failures;
}

// ---------------------------------------------------------------------------
// Skill catalog
// ---------------------------------------------------------------------------

/** `<package>/skills` next to src/ or dist/ (the tree `aura3d init` also writes from). */
export function defaultSkillsDir(): string {
  return resolve(dirname(fileURLToPath(import.meta.url)), "..", "skills");
}

function listFiles(root: string): string[] {
  const out: string[] = [];
  const visit = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
      if (entry.name === ".DS_Store") continue;
      const path = join(dir, entry.name);
      if (entry.isDirectory()) visit(path);
      else out.push(relative(root, path).split(sep).join("/"));
    }
  };
  if (existsSync(root)) visit(root);
  return out;
}

export interface SkillDetails {
  readonly name: string;
  readonly tier: string;
  readonly description: string;
  readonly whenToUse: string;
  readonly compatibility: readonly string[];
  readonly relatedSkills: readonly string[];
  readonly bodyLines: number;
  readonly files: readonly string[];
}

interface SkillsManifestLike {
  readonly skills?: Readonly<Record<string, { readonly tier?: string }>>;
  readonly coreSet?: readonly string[];
}

export function readSkillsCatalog(skillsDir = defaultSkillsDir()): { readonly skills: readonly SkillDetails[]; readonly coreSet: readonly string[]; readonly failures: readonly string[] } {
  if (!existsSync(skillsDir)) throw new Error(`skills directory not found: ${skillsDir}`);
  const manifestPath = join(skillsDir, "manifest.json");
  const manifest: SkillsManifestLike = existsSync(manifestPath) ? (JSON.parse(readFileSync(manifestPath, "utf8")) as SkillsManifestLike) : {};
  const names = readdirSync(skillsDir, { withFileTypes: true })
    .filter((e) => e.isDirectory() && existsSync(join(skillsDir, e.name, "SKILL.md")))
    .map((e) => e.name)
    .sort();
  const failures: string[] = [];
  const skills = names.map((name): SkillDetails => {
    const fm = parseSkillFrontmatter(readFileSync(join(skillsDir, name, "SKILL.md"), "utf8"));
    if (!fm) {
      failures.push(`${name}/SKILL.md: missing frontmatter`);
      return { name, tier: manifest.skills?.[name]?.tier ?? "unlisted", description: "", whenToUse: "", compatibility: [], relatedSkills: [], bodyLines: 0, files: listFiles(join(skillsDir, name)) };
    }
    failures.push(...validateSkillMetadata(`${name}/SKILL.md`, name, fm, names));
    return {
      name,
      tier: manifest.skills?.[name]?.tier ?? "unlisted",
      description: fm.description ?? "",
      whenToUse: fm.whenToUse ?? "",
      compatibility: fm.compatibility ?? [],
      relatedSkills: fm.relatedSkills ?? [],
      bodyLines: fm.bodyLines,
      files: listFiles(join(skillsDir, name))
    };
  });
  return { skills, coreSet: manifest.coreSet ?? [], failures };
}

// ---------------------------------------------------------------------------
// Plugin bundle
// ---------------------------------------------------------------------------

export interface PluginManifest {
  readonly schema: "aura3d.plugin-bundle/1.0";
  readonly name: "aura3d";
  readonly displayName: string;
  readonly version: string;
  readonly description: string;
  readonly license: "MIT";
  readonly homepage: string;
  readonly repository: { readonly type: "git"; readonly url: string; readonly commit: string | null };
  readonly gitSha: string | null;
  readonly pinned: boolean;
  readonly skills: readonly (SkillDetails & { readonly path: string; readonly sha256: Readonly<Record<string, string>> })[];
  readonly coreSet: readonly string[];
  readonly mcpServers: { readonly aura3d: { readonly command: "npx"; readonly args: readonly string[] } };
  readonly extras: readonly string[];
  readonly compatibilityVocabulary: readonly string[];
}

export interface BuildSkillsBundleOptions {
  readonly outDir: string;
  readonly skillsDir?: string;
  /** Git commit to pin (7-40 hex) or "HEAD" (resolved in `cwd`). Omitted: HEAD when `cwd` is a git checkout, else unpinned. */
  readonly pin?: string;
  readonly cwd?: string;
  readonly version?: string;
}

const REPO_URL = "https://github.com/auraoneai/aura3d.git";
/** Non-skill files shipped alongside the skills (bundled docs and llms.txt); AUTHORING.md stays canonical-only. */
const BUNDLE_EXTRAS = ["llms.txt", "agent-docs"] as const;

function gitHead(cwd: string): string | null {
  try {
    const sha = execFileSync("git", ["rev-parse", "HEAD"], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
    return /^[0-9a-f]{40}$/.test(sha) ? sha : null;
  } catch {
    return null;
  }
}

export function resolvePin(pin: string | undefined, cwd: string): { readonly sha: string | null; readonly pinned: boolean } {
  if (pin === undefined) return { sha: gitHead(cwd), pinned: false };
  if (pin === "HEAD") {
    const sha = gitHead(cwd);
    if (!sha) throw new Error(`--pin HEAD: ${cwd} is not a git checkout`);
    return { sha, pinned: true };
  }
  if (!/^[0-9a-f]{7,40}$/i.test(pin)) throw new Error(`--pin must be a 7-40 character hex git SHA or HEAD (got "${pin}")`);
  return { sha: pin.toLowerCase(), pinned: true };
}

const sha256 = (path: string): string => createHash("sha256").update(readFileSync(path)).digest("hex");

export function buildSkillsBundle(options: BuildSkillsBundleOptions): { readonly outDir: string; readonly manifestPath: string; readonly manifest: PluginManifest } {
  const skillsDir = resolve(options.skillsDir ?? defaultSkillsDir());
  const outDir = resolve(options.outDir);
  if (outDir === skillsDir || outDir.startsWith(`${skillsDir}${sep}`)) throw new Error("--out must be outside the skills directory");
  const catalog = readSkillsCatalog(skillsDir);
  if (catalog.failures.length) throw new Error(`skill metadata is invalid:\n - ${catalog.failures.join("\n - ")}`);
  const { sha, pinned } = resolvePin(options.pin, options.cwd ?? process.cwd());
  const version = options.version ?? readCliVersion().version;

  rmSync(join(outDir, "skills"), { recursive: true, force: true });
  const copy = (rel: string): string => {
    const target = join(outDir, "skills", rel);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, readFileSync(join(skillsDir, rel)));
    return target;
  };
  const skills = catalog.skills.map((skill) => {
    const hashes: Record<string, string> = {};
    for (const file of skill.files) hashes[file] = sha256(copy(`${skill.name}/${file}`));
    return { ...skill, path: `skills/${skill.name}`, sha256: hashes };
  });
  const extras: string[] = [];
  for (const extra of BUNDLE_EXTRAS) {
    const path = join(skillsDir, extra);
    if (!existsSync(path)) continue;
    const files = statSync(path).isDirectory() ? listFiles(path).map((f) => `${extra}/${f}`) : [extra];
    for (const file of files) {
      copy(file);
      extras.push(`skills/${file}`);
    }
  }
  if (existsSync(join(skillsDir, "manifest.json"))) {
    copy("manifest.json");
    extras.push("skills/manifest.json");
  }

  const manifest: PluginManifest = {
    schema: "aura3d.plugin-bundle/1.0",
    name: "aura3d",
    displayName: "Aura3D",
    version,
    description: "Aura3D agent skills (scenes, games, assets, art direction, animation studio, evidence review) plus the @aura3d/mcp closed-loop server.",
    license: "MIT",
    homepage: "https://aura3d.auraone.ai/",
    repository: { type: "git", url: REPO_URL, commit: sha },
    gitSha: sha,
    pinned,
    skills,
    coreSet: catalog.coreSet,
    mcpServers: { aura3d: { command: "npx", args: ["-y", `@aura3d/mcp@${version}`] } },
    extras,
    compatibilityVocabulary: SKILL_COMPATIBILITY
  };
  mkdirSync(outDir, { recursive: true });
  const manifestPath = join(outDir, "plugin.json");
  writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
  return { outDir, manifestPath, manifest };
}

// ---------------------------------------------------------------------------
// CLI verbs
// ---------------------------------------------------------------------------

export const SKILLS_BUNDLE_USAGE = "aura3d skills bundle --out <dir> [--pin <sha|HEAD>] [--skills-dir <dir>] [--json]";
export const SKILLS_DETAILS_USAGE = "aura3d skills details [--skills-dir <dir>] [--json]";

interface CliIo { readonly cwd: string; stdout(s: string): void; stderr(s: string): void }

function option(argv: readonly string[], name: string): string | undefined {
  const i = argv.indexOf(name);
  if (i >= 0) {
    const v = argv[i + 1];
    return v === undefined || v.startsWith("--") ? undefined : v;
  }
  const inline = argv.find((a) => a.startsWith(`${name}=`));
  return inline ? inline.slice(name.length + 1) : undefined;
}

export async function runSkillsDetailsCommand(argv: readonly string[], io: CliIo): Promise<number> {
  const json = argv.includes("--json");
  const dir = option(argv, "--skills-dir");
  try {
    const catalog = readSkillsCatalog(dir ? resolve(io.cwd, dir) : defaultSkillsDir());
    if (json) {
      io.stdout(JSON.stringify({ ok: catalog.failures.length === 0, ...catalog }, null, 2));
    } else {
      for (const s of catalog.skills) {
        io.stdout(`${s.name} [${s.tier}${catalog.coreSet.includes(s.name) ? ", default install" : ""}] ${s.bodyLines} body lines, ${s.files.length} file(s)`);
        io.stdout(`  when: ${s.whenToUse}`);
        io.stdout(`  needs: ${s.compatibility.join(", ")}`);
        io.stdout(`  related: ${s.relatedSkills.join(", ")}`);
        io.stdout(`  files: ${s.files.join(", ")}`);
      }
      for (const f of catalog.failures) io.stderr(`metadata: ${f}`);
    }
    return catalog.failures.length === 0 ? 0 : 1;
  } catch (error) {
    io.stderr(`skills details: ${(error as Error).message}`);
    return 1;
  }
}

export async function runSkillsBundleCommand(argv: readonly string[], io: CliIo): Promise<number> {
  const json = argv.includes("--json");
  const out = option(argv, "--out");
  if (!out) {
    io.stderr(`skills bundle: --out <dir> is required\nusage: ${SKILLS_BUNDLE_USAGE}`);
    return 2;
  }
  if (argv.includes("--pin") && option(argv, "--pin") === undefined) {
    io.stderr(`skills bundle: --pin needs a git SHA or HEAD\nusage: ${SKILLS_BUNDLE_USAGE}`);
    return 2;
  }
  const dir = option(argv, "--skills-dir");
  try {
    const pin = option(argv, "--pin");
    const result = buildSkillsBundle({ outDir: resolve(io.cwd, out), cwd: io.cwd, ...(pin ? { pin } : {}), ...(dir ? { skillsDir: resolve(io.cwd, dir) } : {}) });
    const m = result.manifest;
    if (json) io.stdout(JSON.stringify({ ok: true, manifestPath: result.manifestPath, name: m.name, version: m.version, gitSha: m.gitSha, pinned: m.pinned, skills: m.skills.map((s) => s.name) }, null, 2));
    else {
      io.stdout(`skills bundle: ${result.manifestPath}`);
      io.stdout(`  ${m.name}@${m.version} ${m.pinned ? "pinned" : "unpinned"} ${m.gitSha ?? "(no git SHA)"}`);
      io.stdout(`  ${m.skills.length} skills, ${m.extras.length} extra file(s), MCP: npx ${m.mcpServers.aura3d.args.join(" ")}`);
    }
    return 0;
  } catch (error) {
    io.stderr(`skills bundle: ${(error as Error).message}`);
    return 1;
  }
}
