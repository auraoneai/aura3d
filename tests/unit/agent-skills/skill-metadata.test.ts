// ExplainerMotion Part III P3-WP-12: skill frontmatter metadata (when-to-use, compatibility, related-skills),
// the check:skills rule, and `aura3d skills details|bundle`.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { COMPATIBILITY_VOCABULARY, checkSkillMetadata } from "../../../tools/agent-skills/check";
import "../../../packages/aura3d-cli/src/commands/registry";
import { cliCommandFor } from "../../../packages/aura3d-cli/src/contracts/commands";
import {
  SKILL_COMPATIBILITY,
  buildSkillsBundle,
  parseSkillFrontmatter,
  readSkillsCatalog,
  resolvePin,
  runSkillsBundleCommand,
  runSkillsDetailsCommand,
  type PluginManifest
} from "../../../packages/aura3d-cli/src/skills-bundle";

const repoRoot = resolve(fileURLToPath(new URL("../../..", import.meta.url)));
const SKILLS_DIR = join(repoRoot, "packages/aura3d-cli/skills");
const SKILL_NAMES = readdirSync(SKILLS_DIR, { withFileTypes: true }).filter((e) => e.isDirectory() && existsSync(join(SKILLS_DIR, e.name, "SKILL.md"))).map((e) => e.name).sort();

const skillText = (fm: Record<string, string>, body = "## Body\n"): string => `---\n${Object.entries(fm).map(([k, v]) => `${k}: ${v}`).join("\n")}\n---\n${body}`;
const GOOD = { name: "a", description: "Does A. Use when A.", "when-to-use": "Any A task.", compatibility: "[real-gpu, node>=22]", "related-skills": "[b]" };

function io() {
  const out: string[] = [];
  const err: string[] = [];
  return { out, err, io: { cwd: repoRoot, stdout: (s: string) => out.push(s), stderr: (s: string) => err.push(s) } };
}

describe("compatibility vocabulary", () => {
  it("is the fixed six-value set shared by check.ts and the CLI", () => {
    expect([...SKILL_COMPATIBILITY]).toEqual(["real-gpu", "remote-render", "node>=22", "prism", "network", "monorepo"]);
    expect(COMPATIBILITY_VOCABULARY).toBe(SKILL_COMPATIBILITY);
  });
});

describe("parseSkillFrontmatter", () => {
  it("reads scalar and flow-list keys and counts body lines", () => {
    const fm = parseSkillFrontmatter(skillText(GOOD, "one\ntwo\n"))!;
    expect(fm.name).toBe("a");
    expect(fm.whenToUse).toBe("Any A task.");
    expect(fm.compatibility).toEqual(["real-gpu", "node>=22"]);
    expect(fm.relatedSkills).toEqual(["b"]);
    expect(fm.bodyLines).toBe(3);
    expect(parseSkillFrontmatter("no frontmatter")).toBeNull();
  });
});

describe("checkSkillMetadata", () => {
  const known = ["a", "b"];
  it("passes valid metadata", () => {
    expect(checkSkillMetadata("a/SKILL.md", "a", skillText(GOOD), known)).toEqual([]);
  });
  it("fails missing keys", () => {
    const { "when-to-use": _w, compatibility: _c, "related-skills": _r, ...bare } = GOOD;
    const out = checkSkillMetadata("a/SKILL.md", "a", skillText(bare), known).join("\n");
    expect(out).toMatch(/when-to-use/);
    expect(out).toMatch(/needs compatibility/);
    expect(out).toMatch(/needs related-skills/);
  });
  it("fails compatibility outside the vocabulary, non-lists and duplicates", () => {
    expect(checkSkillMetadata("a/SKILL.md", "a", skillText({ ...GOOD, compatibility: "[gpu]" }), known).join()).toMatch(/unknown compatibility "gpu"/);
    expect(checkSkillMetadata("a/SKILL.md", "a", skillText({ ...GOOD, compatibility: "real-gpu" }), known).join()).toMatch(/must be a \[a, b\] list/);
    expect(checkSkillMetadata("a/SKILL.md", "a", skillText({ ...GOOD, compatibility: "[]" }), known).join()).toMatch(/at least one value/);
    expect(checkSkillMetadata("a/SKILL.md", "a", skillText({ ...GOOD, compatibility: "[prism, prism]" }), known).join()).toMatch(/duplicates/);
  });
  it("fails related skills that do not exist or point at itself", () => {
    expect(checkSkillMetadata("a/SKILL.md", "a", skillText({ ...GOOD, "related-skills": "[ghost]" }), known).join()).toMatch(/related skill "ghost" does not exist/);
    expect(checkSkillMetadata("a/SKILL.md", "a", skillText({ ...GOOD, "related-skills": "[a]" }), known).join()).toMatch(/lists the skill itself/);
  });
  it("fails an over-long or code-formatted when-to-use", () => {
    expect(checkSkillMetadata("a/SKILL.md", "a", skillText({ ...GOOD, "when-to-use": "x".repeat(301) }), known).join()).toMatch(/max 300/);
    expect(checkSkillMetadata("a/SKILL.md", "a", skillText({ ...GOOD, "when-to-use": "Run `x`." }), known).join()).toMatch(/plain text/);
  });
});

describe("the 13 shipped skills", () => {
  it("all carry valid metadata within the 150-line body budget", () => {
    expect(SKILL_NAMES).toHaveLength(13);
    for (const name of SKILL_NAMES) {
      const text = readFileSync(join(SKILLS_DIR, name, "SKILL.md"), "utf8");
      expect(checkSkillMetadata(`${name}/SKILL.md`, name, text, SKILL_NAMES), name).toEqual([]);
      expect(parseSkillFrontmatter(text)!.bodyLines, name).toBeLessThanOrEqual(150);
    }
  });
  it("aura3d-core routes to every other skill", () => {
    const core = readFileSync(join(SKILLS_DIR, "aura3d-core/SKILL.md"), "utf8");
    const routing = core.split("## Routing table")[1]!.split("## Look-dev loop")[0]!;
    for (const name of SKILL_NAMES.filter((n) => n !== "aura3d-core")) expect(routing, name).toContain(`\`${name}\``);
  });
  it("readSkillsCatalog lists them with no failures", () => {
    const catalog = readSkillsCatalog(SKILLS_DIR);
    expect(catalog.failures).toEqual([]);
    expect(catalog.skills.map((s) => s.name)).toEqual(SKILL_NAMES);
    expect(catalog.coreSet).toContain("aura3d-core");
  });
});

describe("aura3d skills bundle / details", () => {
  it("are registered CLI commands", () => {
    expect(cliCommandFor("skills bundle")?.usage).toContain("--pin");
    expect(cliCommandFor("skills details")?.usage).toContain("aura3d skills details");
  });

  it("bundle writes plugin.json with skills, hashes, MCP entry and the pinned SHA", () => {
    const out = mkdtempSync(join(tmpdir(), "aura3d-bundle-"));
    const sha = "0123456789abcdef0123456789abcdef01234567";
    const { manifestPath, manifest } = buildSkillsBundle({ outDir: out, skillsDir: SKILLS_DIR, pin: sha, cwd: repoRoot, version: "9.9.9" });
    const written = JSON.parse(readFileSync(manifestPath, "utf8")) as PluginManifest;
    expect(written).toEqual(JSON.parse(JSON.stringify(manifest)));
    expect(written).toMatchObject({ schema: "aura3d.plugin-bundle/1.0", name: "aura3d", version: "9.9.9", license: "MIT", gitSha: sha, pinned: true, repository: { commit: sha } });
    expect(written.mcpServers.aura3d).toEqual({ command: "npx", args: ["-y", "@aura3d/mcp@9.9.9"] });
    expect(written.skills.map((s) => s.name)).toEqual(SKILL_NAMES);
    const core = written.skills.find((s) => s.name === "aura3d-core")!;
    expect(core.sha256["SKILL.md"]).toMatch(/^[0-9a-f]{64}$/);
    expect(readFileSync(join(out, "skills/aura3d-core/SKILL.md"), "utf8")).toBe(readFileSync(join(SKILLS_DIR, "aura3d-core/SKILL.md"), "utf8"));
    expect(written.extras).toEqual(expect.arrayContaining(["skills/llms.txt", "skills/manifest.json"]));
    expect(existsSync(join(out, "skills/AUTHORING.md"))).toBe(false);
  });

  it("validates --pin and refuses invalid metadata", () => {
    expect(() => resolvePin("not-a-sha", repoRoot)).toThrow(/hex git SHA/);
    expect(resolvePin("ABCDEF1", repoRoot)).toEqual({ sha: "abcdef1", pinned: true });
    const broken = mkdtempSync(join(tmpdir(), "aura3d-broken-skills-"));
    mkdirSync(join(broken, "x"));
    writeFileSync(join(broken, "x/SKILL.md"), skillText({ name: "x", description: "X. Use when x.", "when-to-use": "x", compatibility: "[quantum]", "related-skills": "[y]" }));
    expect(() => buildSkillsBundle({ outDir: join(broken, "..", "out-broken"), skillsDir: broken, pin: "abcdef1" })).toThrow(/unknown compatibility "quantum"/);
  });

  it("CLI verbs: details prints metadata, bundle needs --out", async () => {
    const d = io();
    expect(await runSkillsDetailsCommand(["--skills-dir", SKILLS_DIR, "--json"], d.io)).toBe(0);
    const details = JSON.parse(d.out.join("\n")) as { ok: boolean; skills: { name: string; compatibility: string[] }[] };
    expect(details.ok).toBe(true);
    expect(details.skills.find((s) => s.name === "aura3d-animation-studio")!.compatibility).toContain("real-gpu");
    const text = io();
    expect(await runSkillsDetailsCommand(["--skills-dir", SKILLS_DIR], text.io)).toBe(0);
    expect(text.out.join("\n")).toMatch(/aura3d-core \[core, default install\]/);
    const missing = io();
    expect(await runSkillsBundleCommand([], missing.io)).toBe(2);
    expect(missing.err.join()).toMatch(/--out <dir> is required/);
    const ok = io();
    const out = mkdtempSync(join(tmpdir(), "aura3d-bundle-cli-"));
    expect(await runSkillsBundleCommand(["--out", out, "--pin", "abcdef1", "--skills-dir", SKILLS_DIR, "--json"], ok.io)).toBe(0);
    expect(JSON.parse(ok.out.join("\n"))).toMatchObject({ ok: true, gitSha: "abcdef1", pinned: true });
  });
});
