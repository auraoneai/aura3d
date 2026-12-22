// `attachRootRenderSource(canvas, source, app)` with the app `createAuraApp` returned: while the app still boots the
// source waits for the core app, and afterwards the returned handle stands for it.
import { describe, expect, it } from "vitest";
import { bindMountedAuraApp, declarePendingAppFlags } from "../../../packages/engine/src/agent-api/app/mountedApp";
import { attachRootRenderSource, getRootRenderSource, registerManagedRootApp } from "../../../packages/engine/src/agent-api/RootRuntimeSupport";

const bridge = () => ({ source: { collectRenderItems: () => [] } }) as never;
function facadeOn(canvas: HTMLCanvasElement) {
  const facade = {}, core = {}, owner = {};
  const release = declarePendingAppFlags(facade, null);
  const mount = () => { registerManagedRootApp(canvas, owner).bindApp(core); bindMountedAuraApp(facade, core); release(); };
  return { facade, owner, mount };
}

describe("attachRootRenderSource with a deferred app", () => {
  it("attaches when the app mounts, and detaches", () => {
    const canvas = {} as HTMLCanvasElement, app = facadeOn(canvas), source = bridge();
    const detach = attachRootRenderSource(canvas, source, app.facade);
    expect(() => attachRootRenderSource(canvas, bridge(), app.facade)).toThrow(/already has/);
    expect(getRootRenderSource(canvas, app.owner)).toBeUndefined();
    app.mount();
    expect(getRootRenderSource(canvas, app.owner)).toMatchObject({ source: (source as { source: object }).source });
    detach();
    expect(getRootRenderSource(canvas, app.owner)).toBeUndefined();
  });

  it("detached before the mount never attaches; after the mount the facade is accepted", () => {
    const canvas = {} as HTMLCanvasElement, app = facadeOn(canvas);
    attachRootRenderSource(canvas, bridge(), app.facade)();
    app.mount();
    expect(getRootRenderSource(canvas, app.owner)).toBeUndefined();
    const source = bridge();
    attachRootRenderSource(canvas, source, app.facade);
    expect(getRootRenderSource(canvas, app.owner)).toMatchObject({ source: (source as { source: object }).source });
    expect(() => attachRootRenderSource(canvas, bridge(), {})).toThrow("ROOT_SOURCE_APP_OWNER_MISMATCH");
  });
});
