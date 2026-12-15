import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../../../packages/engine/src/agent-api/diagnostics", () => ({ snapshotDiagnostics: (d: unknown) => d }));

import { enrollRouteState, markRouteReady, markRouteError, resetRouteState, releaseRouteState, updateRouteDiagnostics } from "../../../packages/engine/src/agent-api/app/routeState";
import { registerAuraApp, unregisterAuraApp } from "../../../packages/engine/src/agent-api/app/liveApps";

type Page = { document?: unknown; window?: unknown };
const page = globalThis as unknown as Page & Record<string, unknown>;

function fakePage() {
  const dataset: Record<string, string> = {};
  page.document = { body: { dataset } };
  page.window = page;
  return dataset;
}

const diagnostics = (drawCalls = 3) => ({ drawCalls, renderer: { runtime: { backend: "webgl2" }, rendererMode: "forward" } }) as never;
const snapshot = { nodes: [] } as never;

afterEach(() => {
  delete page.document;
  delete page.window;
  delete page.__AURA3D_ROUTE_READY__;
  delete page.__AURA3D_LIVE_APPS__;
  delete page.__A3D_SHADOW_TAP_TIER__;
});

describe("page-global route state (R-02)", () => {
  it("an app that never enrolled leaves body.dataset and window untouched", () => {
    const dataset = fakePage();
    const d = diagnostics();
    markRouteReady(snapshot, d);
    updateRouteDiagnostics(d);
    expect(dataset).toEqual({});
    expect("__AURA3D_ROUTE_READY__" in page).toBe(false);
  });

  it("an enrolled app publishes, and the last release clears every key", () => {
    const dataset = fakePage();
    const a = diagnostics();
    const b = diagnostics(5);
    enrollRouteState(a);
    enrollRouteState(b);
    markRouteReady(snapshot, a);
    expect(dataset.aura3dReady).toBe("true");
    expect(page.__AURA3D_ROUTE_READY__).toBeDefined();
    releaseRouteState(a);
    expect(dataset.aura3dReady).toBeUndefined();
    releaseRouteState(b);
    expect(Object.keys(dataset).filter((key) => key.startsWith("aura3d"))).toEqual([]);
    expect("__AURA3D_ROUTE_READY__" in page).toBe(false);
  });

  it("keeps a shell's explicit stopped marker until a new publisher mounts", () => {
    const dataset = fakePage();
    const a = diagnostics();
    const b = diagnostics();
    enrollRouteState(a);
    markRouteReady(snapshot, a);
    dataset.aura3dReady = "false"; // the host disposal listener runs before route release
    releaseRouteState(a);
    releaseRouteState(a);
    expect(dataset).toEqual({ aura3dReady: "false" });
    expect("__AURA3D_ROUTE_READY__" in page).toBe(false);
    enrollRouteState(b);
    expect(dataset).toEqual({});
    markRouteReady(snapshot, b);
    expect(dataset.aura3dReady).toBe("true");
    releaseRouteState(b);
    expect(dataset).toEqual({});
  });

  it.each([
    [true, "ready"], [true, "error"], [false, "ready"], [false, "error"]
  ] as const)("restores the remaining publisher (closing active=%s, peer=%s)", (closingActive, status) => {
    const dataset = fakePage();
    const closing = diagnostics(4);
    const peer = diagnostics(8);
    enrollRouteState(closing);
    enrollRouteState(peer);
    if (!closingActive) markRouteReady(snapshot, closing);
    if (status === "ready") markRouteReady(snapshot, peer);
    else markRouteError(snapshot, peer);
    if (closingActive) markRouteReady(snapshot, closing);
    dataset.aura3dReady = "false";
    releaseRouteState(closing);
    expect(dataset).toMatchObject({ aura3dReady: status === "ready" ? "true" : "error", aura3dDrawCalls: "8" });
    expect(page.__AURA3D_ROUTE_READY__).toMatchObject({ status });
    releaseRouteState(peer);
    expect(dataset).toEqual({});
  });

  it("clears a closing shell's marker while another publisher is still mounting", () => {
    const dataset = fakePage();
    const a = diagnostics();
    const pending = diagnostics();
    enrollRouteState(a);
    markRouteReady(snapshot, a);
    enrollRouteState(pending);
    dataset.aura3dReady = "false";
    releaseRouteState(a);
    expect(dataset).toEqual({});
    markRouteReady(snapshot, pending);
    expect(dataset.aura3dReady).toBe("true");
    releaseRouteState(pending);
  });

  it("keeps counters paired with their scene and restores a settled peer during remount", () => {
    const dataset = fakePage();
    const a = diagnostics(4);
    const b = diagnostics(7);
    enrollRouteState(a);
    enrollRouteState(b);
    markRouteReady(snapshot, a);
    markRouteError(snapshot, b);
    updateRouteDiagnostics(a);
    expect(dataset).toMatchObject({ aura3dReady: "error", aura3dDrawCalls: "7" });
    resetRouteState(b);
    expect(dataset).toMatchObject({ aura3dReady: "true", aura3dDrawCalls: "4" });
    markRouteReady(snapshot, b);
    releaseRouteState(b);
    expect(dataset.aura3dDrawCalls).toBe("4");
    releaseRouteState(a);
  });

  it("a disposed app cannot write again from a late mount settle", () => {
    const dataset = fakePage();
    const a = diagnostics();
    enrollRouteState(a);
    releaseRouteState(a);
    markRouteReady(snapshot, a);
    expect(dataset).toEqual({});
  });

  it("an opted-out app does not update draw calls published by a legacy app", () => {
    const dataset = fakePage();
    const legacy = diagnostics(2);
    const embedded = diagnostics(99);
    enrollRouteState(legacy);
    markRouteReady(snapshot, legacy);
    updateRouteDiagnostics(embedded);
    expect(dataset.aura3dDrawCalls).toBe("2");
    releaseRouteState(legacy);
  });
});

describe("live app registry global", () => {
  const app = (name: string) => ({ name }) as never;

  it("publish:false registers without writing globalThis", () => {
    const a = app("a");
    registerAuraApp(a, { publish: false });
    expect("__AURA3D_LIVE_APPS__" in page).toBe(false);
    unregisterAuraApp(a);
  });

  it("removes the registry and compiler evidence globals with the last publishing app", () => {
    const a = app("a");
    const b = app("b");
    registerAuraApp(a);
    registerAuraApp(b);
    page.__A3D_SHADOW_TAP_TIER__ = { tier: 8 };
    unregisterAuraApp(a);
    expect(page.__AURA3D_LIVE_APPS__).toBeDefined();
    expect(page.__A3D_SHADOW_TAP_TIER__).toBeDefined();
    unregisterAuraApp(b);
    expect("__AURA3D_LIVE_APPS__" in page).toBe(false);
    expect("__A3D_SHADOW_TAP_TIER__" in page).toBe(false);
  });
});
