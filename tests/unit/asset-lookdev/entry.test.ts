import { existsSync, readFileSync } from "node:fs";
import { afterEach, expect, it, vi } from "vitest";
import { referenceEntry, selectEntry } from "../../../apps/asset-lookdev/reference-entry";
import { runLookdev } from "../../../apps/asset-lookdev/src/run-lookdev";
import { LOOKDEV_STAGE_URL, loadLookdevStage } from "../../../apps/asset-lookdev/src/stage";

const html = readFileSync("apps/asset-lookdev/index.html", "utf8");
const truck = "/aura-assets/aoBoxTruckU.7e2f6fb9.glb";
const stage = readFileSync("apps/asset-lookdev/lookdev.stage.json", "utf8");

afterEach(() => vi.unstubAllGlobals());

it("selects a separate reference graph only for look-dev capture requests", () => {
  expect(referenceEntry.apply).toBe("serve");
  expect(selectEntry(html, "/apps/asset-lookdev/index.html?engine=aura")).toEqual(html);
  const reference = selectEntry(html, "/apps/asset-lookdev/index.html?engine=three");
  // invariant: only the capture entry may load the reference renderer, and loading both would draw on the same canvas.
  expect(reference).toContain("/apps/asset-lookdev/src/reference.ts");
  expect(reference).not.toContain("/apps/asset-lookdev/src/main.ts");
});

it("keeps the F8 model and every registered HDR on disk for staging", async () => {
  expect(existsSync("public" + truck)).toBe(true);
  expect(readFileSync(new URL(LOOKDEV_STAGE_URL), "utf8")).toBe(stage);
  vi.stubGlobal("fetch", async () => new Response(stage));
  for (const hdri of (await loadLookdevStage()).hdris) {
    expect(existsSync(new URL(hdri.path))).toBe(true);
  }
});

it("rejects an unavailable comparator before fetching assets or calling the wrong renderer", async () => {
  class Host {}
  vi.stubGlobal("HTMLElement", Host);
  vi.stubGlobal("document", { getElementById: () => new Host() });
  vi.stubGlobal("window", { location: { search: "?glb=" + truck + "&engine=three" } });
  const fetchStage = vi.fn(async () => new Response(stage));
  vi.stubGlobal("fetch", fetchStage);
  const render = vi.fn(async () => ({
    engine: "three" as const, glb: truck, drawCalls: 2, triangles: 1, errors: [], warnings: [], debugApplied: null
  }));
  await runLookdev("aura", render);
  expect(window.__a3dLookDev?.status).toBe("error");
  expect(fetchStage).not.toHaveBeenCalled();
  expect(render).not.toHaveBeenCalled();
  await runLookdev("three", render);
  expect(window.__a3dLookDev?.result?.engine).toBe("three");
  expect(render).toHaveBeenCalledOnce();
});

it("mounts the public viewer without resolving the tool-only renderer", async () => {
  class Host {}
  vi.stubGlobal("HTMLElement", Host);
  vi.stubGlobal("document", { getElementById: () => new Host() });
  vi.stubGlobal("window", { location: { search: "?glb=" + truck } });
  vi.stubGlobal("fetch", async () => new Response(stage));
  vi.doMock("../../../apps/asset-lookdev/src/three-adapter", () => {
    throw new Error("unexpected reference dependency");
  });
  vi.doMock("../../../apps/asset-lookdev/src/aura-adapter", () => ({
    runAuraAdapter: async () => ({ engine: "aura", glb: truck, drawCalls: 3 })
  }));
  try {
    await import("../../../apps/asset-lookdev/src/main");
    await vi.waitFor(() => expect(window.__a3dLookDev?.status).toBe("ready"));
    expect(window.__a3dLookDev?.result).toMatchObject({ engine: "aura", glb: truck });
  } finally {
    vi.doUnmock("../../../apps/asset-lookdev/src/three-adapter");
    vi.doUnmock("../../../apps/asset-lookdev/src/aura-adapter");
  }
});
