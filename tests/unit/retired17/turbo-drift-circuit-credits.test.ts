// Turbo Drift Circuit credits. The route ships no CC-BY asset any more (the
// CC-BY kart circuit was retired for third-party IP and replaced by an
// original procedural circuit), so the credits panel (src/credits.ts
// ROUTE_CREDITS, shown from the "?" help card by src/a11y-help.ts) lists
// courtesy credits for the CC0 sound cues src/main.ts plays. Each row must
// match the game-sfx-core pack manifest, every cue main.ts plays is credited,
// no CC-BY manifest entry ships, and no manifest asset carries a brand term.
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import manifest from "../../../apps/showcase-turbo-drift-circuit/aura.assets.json";
import terms from "../../../tools/game-checks/data/terms.json";
import { ROUTE_CREDITS, creditLine, isCcBy } from "../../../apps/showcase-turbo-drift-circuit/src/credits";

const ROUTE = "apps/showcase-turbo-drift-circuit";
interface Entry { id: string; provenance?: { license?: string } }
const entries = (manifest as { assets: Entry[] }).assets;
const pack = JSON.parse(readFileSync("assets/packs/game-sfx-core/manifest.json", "utf8")) as {
  entries: { id: string; license: string; author: string; sourceUrl: string }[];
};

function referencedAssetIds(): Set<string> {
  const ids = new Set<string>();
  for (const file of readdirSync(join(ROUTE, "src"))) {
    if (!file.endsWith(".ts") || file.startsWith("aura-assets")) continue;
    for (const match of readFileSync(join(ROUTE, "src", file), "utf8").matchAll(/\bassets\.([A-Za-z_$][\w$]*)/g)) ids.add(match[1]!);
  }
  return ids;
}

describe("turbo-drift-circuit credits", () => {
  it("ships no CC-BY manifest entry and no longer references the retired track", () => {
    expect(entries.filter((e) => isCcBy(e.provenance?.license)).map((e) => e.id)).toEqual([]);
    expect(entries.map((e) => e.id)).not.toContain("trackModel");
    expect(referencedAssetIds().has("trackModel")).toBe(false);
  });

  it("every sound cue src/main.ts plays has a credit row matching the CC0 pack manifest", () => {
    const main = readFileSync(join(ROUTE, "src/main.ts"), "utf8");
    const played = [...main.matchAll(/sfxUrl\("([^"]+)"\)/g)].map((m) => m[1]!);
    expect(played.length).toBeGreaterThan(0);
    const credited = new Set(ROUTE_CREDITS.flatMap((c) => c.sfxIds));
    for (const id of played) expect(credited.has(id), `${id} has no credit row`).toBe(true);
    for (const credit of ROUTE_CREDITS) {
      for (const id of credit.sfxIds) {
        const entry = pack.entries.find((e) => e.id === id);
        expect(entry, `${id} is not in the game-sfx-core pack`).toBeDefined();
        expect(played, `${id} is credited but not played`).toContain(id);
        expect(entry!.license).toBe(credit.license);
        expect(entry!.author).toBe(credit.author);
        expect(entry!.sourceUrl).toBe(credit.sourceUrl);
      }
      expect(credit.licenseUrl).toBe("https://creativecommons.org/publicdomain/zero/1.0/");
      expect(creditLine(credit)).toContain(credit.author);
    }
  });

  it("no manifest asset carries a brand term (tools/game-checks/data/terms.json brandTerms)", () => {
    // Whole-word, case-insensitive, with "-", "_" and spaces inside a term matching any of them (so
    // "Street_Fighter" and "kartmario" style keys are caught, but "in band" is not "NBA").
    const escape = (t: string) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/[-_\s]+/g, "[-_\\s]*");
    const brands = (terms as { brandTerms: string[] }).brandTerms.map((t) => ({ t, re: new RegExp(`(?<![a-z0-9])${escape(t)}`, "i") }));
    const hits = entries.flatMap((entry) => {
      const strings: string[] = [];
      JSON.stringify(entry, (_key, value) => { if (typeof value === "string") strings.push(value); return value; });
      return brands.filter((b) => strings.some((s) => b.re.test(s))).map((b) => `${entry.id}: ${b.t}`);
    });
    expect(hits).toEqual([]);
  });

  it("the credits panel shows no brand term either", () => {
    const text = JSON.stringify(ROUTE_CREDITS).toLowerCase();
    for (const term of (terms as { brandTerms: string[] }).brandTerms) expect(text, term).not.toContain(term.toLowerCase());
  });
});
