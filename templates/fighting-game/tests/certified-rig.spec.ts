import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";

test.setTimeout(240_000);

/**
 * Both fighters are the humanoid rigs the template ships, each resting in one of its model's own clips. Swapping a
 * model, or falling back to a primitive, fails here; update FIGHTERS together with `src/game/fighters.ts`.
 *
 * The urls and clip lists are read from the generated typed assets, so no raw model url is repeated in this file.
 */
const FIGHTERS = {
  player: { assetId: "auraclashPlayerRig", certifiedClip: "Idle_Loop" },
  rival: { assetId: "auraclashRivalRig", certifiedClip: "Zombie_Walk_Fwd_Loop" }
} as const;
function typedAsset(assetId: string): { url: string; block: string } {
  const source = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "src", "aura-assets.ts"), "utf8");
  const block = new RegExp(`\\n  ${assetId}:([\\s\\S]*?)\\n  \\},?\\n`).exec(source)?.[1] ?? "";
  const url = /url:\s*"([^"]+)"/.exec(block)?.[1];
  if (!url) throw new Error(`${assetId} is missing from the template typed assets`);
  return { url, block };
}

test("fighting-game fighters mount the shipped humanoid rigs", async ({ page }) => {
  await page.goto("/");
  await page.waitForFunction(() => Boolean((window as any).__AURA3D_GAME_SOURCE__?.readiness), undefined, {
    polling: 100,
    timeout: 60_000
  });
  const source = await page.evaluate(() => (window as any).__AURA3D_GAME_SOURCE__);
  for (const side of ["player", "rival"] as const) {
    const asset = typedAsset(FIGHTERS[side].assetId);
    expect(source?.heroAssets?.[side], side).toMatchObject({ ...FIGHTERS[side], url: asset.url });
    expect(asset.block, `the ${side} clip is one of the model's own`).toContain(`"${FIGHTERS[side].certifiedClip}"`);
  }
  expect(source?.missingAssets ?? []).toEqual([]);
  expect(source?.readiness?.proofMode).toBe("typed-assets");
});
