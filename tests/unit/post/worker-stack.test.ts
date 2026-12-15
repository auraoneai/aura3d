import { describe, expect, it, vi } from "vitest";
import type { AuraCustomPostPass, AuraPostSurface } from "../../../packages/engine/src/contracts/post";
import { applyWorkerNodePatch } from "../../../packages/engine/src/agent-api/app/workerPatch";
import { createWorkerChainReceiver, createWorkerHostChains } from "../../../packages/engine/src/agent-api/app/workerPostChains";
import { createPostStack } from "../../../packages/engine/src/agent-api/post/postStack";
import { createPostChain, createPostChainHandle, withDefaultPostPassAnchor } from "../../../packages/engine/src/agent-api/post/postChain";
import { compilePostDag, type PostGraphResources } from "../../../packages/engine/src/agent-api/post/postDag";

const pass = (name: string, value = 1): AuraCustomPostPass => withDefaultPostPassAnchor({
  name, insertAt: "after-tonemap", fragment: { glsl: "uniform float k; void main(){outColor=texture(u_color,v_uv)*k;}" }, uniforms: { k: value }
});
const chain = (...passes: AuraCustomPostPass[]) => createPostChain({ name: "stack", passes });

function setup(resources?: PostGraphResources) {
  const live = new Map<string, AuraCustomPostPass>();
  let allocations = 0, releases = 0;
  const register = (p: AuraCustomPostPass) => {
    if (live.has(p.name) || p.name.endsWith(".broken") && p.uniforms?.k === 0) throw new Error("registration failed");
    live.set(p.name, p);
    allocations++;
    return () => { if (live.delete(p.name)) releases++; };
  };
  const setChain = createPostStack(register);
  const surface: AuraPostSurface = { setChain, addChain: c => createPostChainHandle(c, register), addPostPass: register,
    setEffect() {}, setEffectEnabled() {}, setQualityTier() {} };
  const receiver = createWorkerChainReceiver(() => resources ?? { passes: {} });
  const worker = createWorkerHostChains((app, args) => {
    applyWorkerNodePatch(undefined, undefined, structuredClone([{ app, args }]), undefined, (call, values) => {
      if (call === "post.setChain" || call === "post.addChain" || call === "post.editChain") receiver.apply(surface, call, values);
    });
  });
  const ordered = () => [...live.values()].filter(p => p.enabled !== false).sort((a, b) => Number(a.order) - Number(b.order));
  return { setChain, worker, receiver, live, ordered, balance: () => allocations - releases, allocations: () => allocations };
}

describe("app post stack", () => {
  it.each(["main", "worker"])("edits one stack across 100 frames and releases all registrations in %s", mode => {
    const test = setup();
    const setChain = mode === "worker" ? test.worker.setChain : test.setChain;
    for (let frame = 0; frame < 100; frame++) {
      const names = [["a", "b"], ["b", "a"], ["b"], []][frame % 4]!;
      setChain(chain(...names.map(n => pass(n))));
      const count = test.allocations();
      setChain(chain(...names.map(n => pass(n))));
      expect(test.allocations()).toBe(count);
      expect(test.ordered().map(p => p.name)).toEqual(names.map(n => "stack." + n));
      expect(test.balance()).toBe(names.length);
    }
    setChain(null);
    expect(test.balance()).toBe(0);
  });

  it("rolls back a same-name registration failure and rejects an invalid candidate before replacement", () => {
    const test = setup();
    test.setChain(chain(pass("a"), pass("broken")));
    const kept = test.live.get("stack.a");
    expect(() => test.setChain(chain(pass("a"), pass("broken", 0), pass("new")))).toThrow(/registration/);
    expect(test.live.get("stack.a")).toBe(kept);
    expect(test.live.get("stack.broken")?.uniforms?.k).toBe(1);
    expect(() => test.setChain({ ...chain(), passes: [pass("dup"), pass("dup")] })).toThrow(/two passes/);
    expect(test.balance()).toBe(2);
    test.setChain(null);
    expect(test.balance()).toBe(0);
  });

  it("preserves the portable anchor and mirrors live edits without erasing independent handles", () => {
    const test = setup();
    const handle = test.worker.addChain(createPostChain({ name: "fx", insertAt: "before-tonemap", passes: [pass("x")] }));
    test.worker.setChain(chain(pass("a")));
    handle.insert([pass("y"), pass("z")]);
    handle.move("y", { before: "x" });
    handle.setUniform("x", "k", 7);
    handle.setEnabled("z", false);
    expect(handle.passes()).toEqual(["y", "x", "z"]);
    expect(test.live.get("fx.x")).toMatchObject({ uniforms: { k: 7 }, insertAt: "before-tonemap" });
    expect(test.ordered().map(p => p.name)).toEqual(["fx.y", "fx.x", "stack.a"]);
    handle.remove("z");
    handle.setChainEnabled(false);
    expect(test.ordered().map(p => p.name)).toEqual(["stack.a"]);
    test.worker.setChain(null);
    handle.dispose();
    handle.dispose();
    expect(test.balance()).toBe(0);
  });

  it("recompiles a worker graph against local targets and invalidates changed history branches only", () => {
    const local = { colorTexture: {}, dispose() {} } as never;
    const resetHistory = vi.fn();
    const test = setup({ passes: {}, history: { left: local, right: {} as never }, targets: { display: {} as never }, resetHistory });
    const build = (gain: number) => compilePostDag({ name: "dag", output: "mix", nodes: [
      { id: "mix", pass: "combine", source: "left", reads: { other: "right" }, previous: { a: "left", b: "right" } },
      { id: "left", pass: "gain", source: "input" }, { id: "right", pass: "copy" }, { id: "input", pass: "copy" },
      { kind: "target", id: "result", source: "mix", target: "display" }
    ] }, { passes: { copy: pass("copy"), gain: pass("gain", gain), combine: pass("combine") },
      history: { left: () => local, right: () => local }, targets: { display: () => local } });
    test.worker.setChain(build(1));
    expect(test.live.get("dag.mix")?.previous?.a).toBe(local);
    expect(test.live.get("dag.history-left")?.destination).toBe(local);
    test.worker.setChain(build(2));
    expect(resetHistory.mock.calls).toEqual([["left"]]);
    test.worker.setChain(null);
    expect(test.balance()).toBe(0);
  });
});
