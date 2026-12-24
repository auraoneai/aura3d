import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";

test.setTimeout(240_000);

/**
 * The hero is the humanoid rig the template ships, playing one of that model's own clips. Swapping the model, or
 * falling back to a primitive, fails here; update HERO together with `src/main.ts` when you change the hero.
 *
 * The url and the clip list are read from the generated typed assets, so no raw model url is repeated in this file.
 */
const HERO = { assetId: "auraclashPlayerRig", clip: "Walk_Loop" } as const;
function typedAsset(assetId: string): { url: string; block: string } {
  const source = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "src", "aura-assets.ts"), "utf8");
  const block = new RegExp(`${assetId}:([\\s\\S]*?)\\n  \\},?\\n`).exec(source)?.[1] ?? "";
  const url = /url:\s*"([^"]+)"/.exec(block)?.[1];
  if (!url) throw new Error(`${assetId} is missing from the template typed assets`);
  return { url, block };
}

test("character-controller hero mounts the shipped humanoid rig", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));

  await page.goto("/");
  await page.waitForFunction(
    () => Boolean((window as unknown as { __AURA3D_CHARACTER_CONTROLLER_PROOF__?: unknown }).__AURA3D_CHARACTER_CONTROLLER_PROOF__),
    undefined,
    { timeout: 150_000 }
  );
  const hero = await page.evaluate(
    () =>
      (window as unknown as { __AURA3D_CHARACTER_CONTROLLER_PROOF__?: { readonly hero?: { readonly assetId?: string; readonly url?: string; readonly clip?: string } } })
        .__AURA3D_CHARACTER_CONTROLLER_PROOF__?.hero
  );
  const asset = typedAsset(HERO.assetId);
  expect(hero).toMatchObject({ ...HERO, url: asset.url });
  expect(asset.block, "the clip is one of the model's own").toContain(`"${HERO.clip}"`);
  expect(errors).toEqual([]);
});
