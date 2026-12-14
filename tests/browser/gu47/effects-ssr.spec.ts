import { expect, test } from "@playwright/test";
import { HARNESS_SCENE, REGIONS, openPostReceipts, type PostReceiptSession } from "./post-receipts-lib";

/**
 * GU47 E-C receipt effects-ssr (PRD WP-3 item 6): with an authored
 * screenSpaceReflections node the S3 trace runs and the glossy floor under the
 * crate picks up a reflection; with automatic and authored reflections disabled S3 never runs (software WebGL2,
 * remote runner only).
 */
const CAPABILITY = "effects-ssr";
const FLOOR_DELTA_AT_LEAST = 1;

test.describe(`${CAPABILITY} receipt`, () => {
  test.setTimeout(240_000);
  let session: PostReceiptSession;
  test.beforeAll(async ({ browser }) => { session = await openPostReceipts(browser); });
  test.afterAll(async () => { await session?.close(); });

  test("S3 reflects the crate into the glossy floor and respects the explicit opt-out", async () => {
    const off = await session.render("ssr-off");
    const on = await session.render("ssr-on");
    const automatic = await session.render("ssr-default");
    const delta = await session.compare("ssr-off", "ssr-on", REGIONS.floorUnderCrate);
    // Logged before the checks so a failing run still says what it measured (GU47 phase 2).
    console.log(`[effects-ssr] measured ${JSON.stringify({ delta, stagesRan: on.stagesRan, skipped: on.skipped, errors: on.errors })}`);
    expect(off.stagesRan.some((stage) => stage.startsWith("S3"))).toBe(false);
    expect(on.stagesRan.some((stage) => stage.startsWith("S3:ssr-"))).toBe(true);
    expect(automatic.stagesRan.some(stage => stage.startsWith("S3:ssr-"))).toBe(true);
    expect(automatic.errors).toEqual([]);
    expect(off.errors).toEqual([]);
    expect(on.errors).toEqual([]);
    expect(delta.region!.meanAbsDeltaRgb).toBeGreaterThanOrEqual(FLOOR_DELTA_AT_LEAST);
    session.write(CAPABILITY, `${HARNESS_SCENE}; glossy floor, automatic reflections disabled, no node vs intensity 1`, [session.save(CAPABILITY, off), session.save(CAPABILITY, on)],
      ["tests/unit/gu47/ec/ssr.test.ts"], { floorMeanAbsDeltaRgb: delta.region!.meanAbsDeltaRgb, floorDeltaAtLeast: FLOOR_DELTA_AT_LEAST, changedFraction: delta.changedFraction });
  });
});
