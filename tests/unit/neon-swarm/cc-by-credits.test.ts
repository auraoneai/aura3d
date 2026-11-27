// Every CC-BY asset the Neon Swarm route references from src/ has a player-visible credit entry (src/credits.ts)
// that matches its aura.assets.json provenance: title, author, licence with link, and source URL.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import manifest from "../../../apps/showcase-neon-swarm/aura.assets.json";
import { ASSET_CREDITS, creditsHtml } from "../../../apps/showcase-neon-swarm/src/credits";

interface ManifestAsset {
  readonly id: string;
  readonly provenance?: { readonly license?: string; readonly licenseUrl?: string; readonly author?: string; readonly sourcePage?: string };
}

const SRC = resolve(__dirname, "../../../apps/showcase-neon-swarm/src");
/** Generated catalogues list every admitted asset; they are not usage. */
const GENERATED = new Set(["aura-assets.ts", "aura-assets.route.ts", "credits.ts"]);

function sourceText(dir: string): string {
  let out = "";
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) out += sourceText(path);
    else if (name.endsWith(".ts") && !GENERATED.has(name)) out += readFileSync(path, "utf8");
  }
  return out;
}

const assetsList = (manifest as { assets: ManifestAsset[] }).assets;
const ccBy = assetsList.filter((a) => /^CC-BY(?!-?0)/i.test(a.provenance?.license ?? "") && !/^CC0/i.test(a.provenance?.license ?? ""));
const src = sourceText(SRC);
const referenced = ccBy.filter((a) => new RegExp(`assets\\.${a.id}\\b|["']${a.id}["']`).test(src));

describe("neon-swarm CC-BY credits", () => {
  it("finds the CC-BY assets the route mounts (the scan is live)", () => {
    expect(ccBy.map((a) => a.id)).toContain("neonBarricadeProp");
    expect(referenced.map((a) => a.id)).toContain("neonBarricadeProp");
  });

  it("every CC-BY asset referenced by src has a credit entry matching its manifest provenance", () => {
    for (const asset of referenced) {
      const entry = ASSET_CREDITS.find((c) => c.assetId === asset.id);
      expect(entry, `${asset.id} has no entry in src/credits.ts`).toBeDefined();
      expect(entry!.author).toBe(asset.provenance!.author);
      expect(entry!.license).toBe(asset.provenance!.license);
      expect(entry!.licenseUrl).toBe(asset.provenance!.licenseUrl);
      expect(entry!.sourceUrl).toBe(asset.provenance!.sourcePage);
      expect(entry!.title.length).toBeGreaterThan(0);
    }
  });

  it("the card renders each credit with the title, author, licence link and source link", () => {
    const html = creditsHtml();
    for (const entry of ASSET_CREDITS) {
      expect(html).toContain(`data-asset="${entry.assetId}"`);
      expect(html).toContain(entry.author);
      expect(html).toContain(`href="${entry.licenseUrl}"`);
      expect(html).toContain(`href="${entry.sourceUrl}"`);
      expect(html).toContain(entry.title);
    }
  });

  it("the pause card is mounted by the route entry", () => {
    expect(readFileSync(join(SRC, "main.ts"), "utf8")).toMatch(/installPauseCard\(swarmGame\.session\)/);
  });
});
