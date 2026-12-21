import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { EpisodeDocument } from "../src/episode-document";
import { moonGardenDocument } from "../src/examples/moon-garden.example";
import { assetPathCandidates, runPreRenderLint, SYSTEM_FONT_STACK_GENERIC } from "../src/qc/pre-render-lint";
import { FONT_TOKENS, type StylePack } from "../src/style-pack";

const ROOT = "/proj";
const allExist = { root: ROOT, fileExists: () => true };
const codes = (doc: EpisodeDocument, ctx = allExist) => runPreRenderLint(doc, ctx).map((f) => `${f.code}:${f.severity}`);

describe("scene lint --pre-render (P3-WP-6)", () => {
  it("a clean document has no findings", () => {
    expect(runPreRenderLint(moonGardenDocument, allExist)).toEqual([]);
  });

  it("PR001 missing asset files (public/ and project-relative urls; remote urls skipped)", () => {
    expect(assetPathCandidates("/assets/a.glb", ROOT)).toEqual(["/proj/public/assets/a.glb", "/proj/assets/a.glb", "/assets/a.glb"]);
    expect(assetPathCandidates("https://x/a.glb", ROOT)).toEqual([]);
    const findings = runPreRenderLint(moonGardenDocument, { root: ROOT, fileExists: () => false });
    const chars = moonGardenDocument.assets.characters.length;
    expect(findings.filter((f) => f.code === "PR001").length).toBeGreaterThanOrEqual(chars);
    expect(chars).toBeGreaterThan(0);
  });

  it("PR002 unresolved TimeRefs", () => {
    const doc: EpisodeDocument = { ...moonGardenDocument, soundEvents: [{ id: "s1", t: 1, at: { after: "nope" }, sfx: "whoosh" as never, source: "manual" }] };
    expect(codes(doc)).toContain("PR002:error");
  });

  it("PR003 duplicate ids across cue types", () => {
    const shotId = moonGardenDocument.shots[0]!.shotId;
    const doc: EpisodeDocument = { ...moonGardenDocument, soundEvents: [{ id: shotId, t: 1, sfx: "whoosh" as never, source: "manual" }] };
    const f = runPreRenderLint(doc, allExist).find((x) => x.code === "PR003");
    expect(f?.message).toMatch(/shot, sound event/);
  });

  it("PR004 overlays with endSec ≤ startSec", () => {
    const doc: EpisodeDocument = {
      ...moonGardenDocument,
      editorial: { ...(moonGardenDocument.editorial ?? {}), overlays: [{ id: "o1", kind: "title", headline: "Hi", startSec: 3, endSec: 3 }] } as EpisodeDocument["editorial"]
    };
    expect(codes(doc)).toContain("PR004:error");
  });

  it("PR005 fonts: every token maps to a system stack mirrored in editorial design tokens", () => {
    expect(Object.keys(SYSTEM_FONT_STACK_GENERIC).sort()).toEqual([...FONT_TOKENS].sort());
    const tokens = readFileSync(join(__dirname, "..", "editorial", "src", "design-tokens.ts"), "utf8");
    const block = tokens.slice(tokens.indexOf("export const FONT_TOKENS"));
    for (const [token, generic] of Object.entries(SYSTEM_FONT_STACK_GENERIC)) {
      expect(block, token).toMatch(new RegExp(`["']?${token}["']?:`));
      expect(generic).toMatch(/^(sans-serif|serif|monospace|cursive)$/);
    }
    const pack = { id: "p", typography: { display: "comic-papyrus", body: "mono", typeBudgetPerBeat: 2 } } as unknown as StylePack;
    expect(runPreRenderLint(moonGardenDocument, { ...allExist, pack }).map((f) => f.code)).toEqual(["PR005"]);
  });

  it("PR006 sound events outside the duration", () => {
    const doc: EpisodeDocument = { ...moonGardenDocument, soundEvents: [{ id: "late", t: moonGardenDocument.duration + 1, sfx: "whoosh" as never, source: "manual" }] };
    expect(codes(doc)).toEqual(["PR006:error"]);
  });

  it("PR007 explainer3d beats need the aura-app host, drop the cast, and should match the pack", () => {
    const beat = { id: "b1", kind: "globe-arcs", startSec: 1, endSec: 3, params: { kind: "globe-arcs" } } as unknown as NonNullable<EpisodeDocument["explainer3d"]>[number];
    const doc: EpisodeDocument = {
      ...moonGardenDocument,
      set: { ...moonGardenDocument.set, enhancement641: { templateId: "studio", renderHost: "low-level" } },
      explainer3d: [beat]
    };
    const pack = { id: "p", typography: { display: "mono", body: "mono", typeBudgetPerBeat: 1 }, explainer3d: ["data-columns"] } as unknown as StylePack;
    const found = runPreRenderLint(doc, { ...allExist, pack }).filter((f) => f.code === "PR007").map((f) => f.severity);
    expect(found).toEqual(["error", "warn", "warn"]);
  });
});
