import { afterEach, describe, expect, it, vi } from "vitest";
import { publishQaHostStopped } from "../../../apps/showcase-port-shared/qa-host";
import { enrollRouteState, markRouteReady, releaseRouteState } from "../../../packages/engine/src/agent-api/app/routeState";

vi.mock("../../../packages/engine/src/agent-api/diagnostics", () => ({ snapshotDiagnostics: (d: unknown) => d }));

afterEach(() => { vi.unstubAllGlobals(); });

function mount() {
  const owner = { drawCalls: 3, renderer: { runtime: { backend: "webgpu" }, rendererMode: "forward" } } as never;
  enrollRouteState(owner);
  markRouteReady({ nodes: [] } as never, owner);
  return owner;
}

describe("showcase host shutdown", () => {
  it.each([
    ["?backend=webgpu", {}],
    ["?backend=webgl2&autoplay=1", {}],
    ["?qa=0&diag=1", {}],
    ["?qa=1&backend=webgpu", { aura3dReady: "false" }]
  ] as const)("releases the route for %s", (query, expected) => {
    const dataset = {};
    vi.stubGlobal("document", { body: { dataset } });
    vi.stubGlobal("window", {});
    const game = mount();
    expect(dataset).toMatchObject({ aura3dReady: "true" });
    publishQaHostStopped(new URLSearchParams(query));
    releaseRouteState(game);
    expect(dataset).toEqual(expected);
    expect(window).not.toHaveProperty("__AURA3D_ROUTE_READY__");
    const next = mount();
    expect(dataset).toMatchObject({ aura3dReady: "true" });
    releaseRouteState(next);
    expect(dataset).toEqual({});
  });
});
