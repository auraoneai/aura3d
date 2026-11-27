// Retired-17 routes: every shared-pack SFX a route requests must exist.
// sfxUrl() accepts any string (the pack id type is widened with `| string`), so a
// mistyped id compiles and only fails at runtime as a 404. Courier-rush shipped one
// ("impact.rubber-ball.light"; the pack holds .00/.01/.02 variants), and the final
// real-GPU capture failed on it.
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { SFX_IDS } from "../../../packages/game/src/sfx.js";

const ROUTES = [
  "apps/showcase-turbo-drift-circuit", "apps/aura-clash-showcase", "examples/neon-corridor-strike",
  "apps/showcase-blockfall-reactor", "apps/showcase-skyline-runner", "apps/showcase-neon-swarm",
  "apps/showcase-aurora-lander", "apps/showcase-gravity-post", "apps/showcase-courier-rush",
  "apps/showcase-pulse-tunnel", "apps/showcase-mech-hangar", "apps/showcase-vault-breakers",
  "apps/showcase-bank-shot", "apps/showcase-patrol-wing", "apps/showcase-gallery-shift",
  "apps/showcase-deep-recovery", "apps/showcase-rooftop-buckets"
];
const PACK_DIR = "public/packs/game-sfx-core";

function sourceFiles(dir: string, out: string[] = []): string[] {
  if (!existsSync(dir)) return out;
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) sourceFiles(path, out);
    else if (/\.(ts|tsx|mts)$/.test(name)) out.push(path);
  }
  return out;
}

describe("retired-17 shared SFX pack ids", () => {
  const known = new Set<string>(SFX_IDS);
  const shipped = new Set(readdirSync(PACK_DIR));
  for (const route of ROUTES) {
    it(`${route} only requests SFX ids the pack ships`, () => {
      const missing: string[] = [];
      for (const file of sourceFiles(join(route, "src"))) {
        for (const match of readFileSync(file, "utf8").matchAll(/sfx(?:Url|Asset)\(\s*["']([^"']+)["']/g)) {
          const id = match[1]!;
          if (!known.has(id) || !shipped.has(`${id}.opus.webm`) || !shipped.has(`${id}.m4a`)) missing.push(`${file}: ${id}`);
        }
      }
      expect(missing).toEqual([]);
    });
  }
});
