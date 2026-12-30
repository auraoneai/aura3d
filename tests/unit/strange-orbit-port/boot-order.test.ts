import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AuraRuntimeNodeHandle, AuraSceneNode } from "@aura3d/engine";
import { collectRuntimeNodeHandles } from "../../../packages/engine/src/agent-api/app/runtimeNodes";
import { mountOrbitalV64Layer } from "../../../apps/showcase-strange-orbit-port/src/v640-orbital";

/**
 * On a real iPhone the loading screen stopped with PRD07_ATMOSPHERE_SNAPSHOT_STALE. The boot draws async warm-up frames
 * (`warmRace`), and the engine drops such a frame when nodes are added while it is being drawn. The orbital props were added from
 * the second animation frame after the mount, which could fall into one of them.
 */
describe("Craterline GP boot order", () => {
  afterEach(() => { vi.unstubAllGlobals(); });

  it("adds every orbital prop before the mount returns, and nothing from a later animation frame", () => {
    const later: (() => void)[] = [], handles = new Map<string, AuraRuntimeNodeHandle>();
    vi.stubGlobal("requestAnimationFrame", (run: () => void) => later.push(run));
    vi.stubGlobal("cancelAnimationFrame", () => undefined);
    let added = 0;
    const layer = mountOrbitalV64Layer({ nodes: {
      get: (id: string) => handles.get(id),
      add: (node: { toJSON?(): AuraSceneNode } & AuraSceneNode) => {
        added++;
        const raw = typeof node.toJSON === "function" ? node.toJSON() : node;
        for (const [id, handle] of collectRuntimeNodeHandles({ nodes: [raw] } as never)) handles.set(id, handle);
        return handles.get((raw as { runtime?: { id: string } }).runtime?.id ?? "");
      }
    } } as never);
    const atMount = added;
    for (let frame = 0; frame < 5; frame++) for (const run of later.splice(0)) run();
    expect(atMount).toBeGreaterThan(10);
    expect(added - atMount, "props added after the mount returned").toBe(0);
    layer.dispose();
  });

  it("mounts them after the first drawn frame and before the async warm-up, and streams the other props only after it", () => {
    const source = readFileSync("apps/showcase-strange-orbit-port/src/boot.ts", "utf8"), boot = source.slice(source.indexOf("async function boot()"));
    const order = ["await app.ready()", "render(0);", "mountOrbitalV64Layer(app)", "await runtime.warmRace(", "await warmPrograms(", "streamDeferredProps"].map((step) => boot.indexOf(step));
    expect(order.every((at) => at > 0)).toBe(true);
    expect(order).toEqual([...order].sort((a, b) => a - b));
  });
});
