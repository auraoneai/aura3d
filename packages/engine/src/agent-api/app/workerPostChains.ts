import type { AuraCustomPostPass, AuraPostSurface } from "../../contracts/post.js";
import { createPostChain, createPostChainHandle, type AuraPostChain, type AuraPostChainHandle,
  type AuraPostChainPosition } from "../post/postChain.js";
import { compilePostDag, postGraphRecipes, replayPostChainEdit, type PostChainEdit,
  type PostDag, type PostGraphResources } from "../post/postDag.js";
import type { AuraWorkerAppCall } from "./workerPatch.js";

type WireChain = AuraPostChain | { kind: "post-graph"; graph: PostDag; passes: Record<string, AuraCustomPostPass> };
type WireEdit = PostChainEdit | { op: "insertPasses"; passes: readonly AuraCustomPostPass[]; position?: AuraPostChainPosition };
type Send = (call: AuraWorkerAppCall, args: readonly unknown[]) => void;

function portable(pass: AuraCustomPostPass): boolean {
  return !pass.sceneDraw && !pass.sceneTransition && !pass.destination && !pass.previous &&
    !pass.mask?.texture && !Object.keys(pass.textures ?? {}).length;
}

function wirePass(pass: AuraCustomPostPass): AuraCustomPostPass {
  if (!portable(pass)) throw new Error(`POST_WORKER_LOCAL_RESOURCE:${pass.name}:use a named graph resource`);
  return structuredClone(pass);
}

function encode(chain: AuraPostChain): WireChain {
  const recipe = postGraphRecipes.get(chain);
  if (recipe) {
    const passes: Record<string, AuraCustomPostPass> = Object.create(null);
    for (const node of recipe.graph.nodes) {
      if (!("pass" in node)) continue;
      const pass = recipe.resources.passes[node.pass]!;
      if (portable(pass)) passes[node.pass] = wirePass({ ...pass, insertAt: chain.insertAt });
    }
    return { kind: "post-graph", graph: structuredClone(recipe.graph), passes };
  }
  // Symbols recording default anchors do not survive structured cloning.
  return { ...chain, passes: chain.passes.map(pass => wirePass({ ...pass, insertAt: chain.insertAt })) };
}

function decode(wire: WireChain, resources: PostGraphResources): AuraPostChain {
  if (wire.kind === "post-graph") return compilePostDag(wire.graph, { ...resources, passes: { ...resources.passes, ...wire.passes } });
  if (wire.kind !== "aura-post-chain") throw new Error("POST_WORKER_CHAIN_INVALID");
  return createPostChain(wire);
}

const noopRegister = () => () => {};

/** The host mirrors edits for synchronous reads. The worker alone owns registered passes and targets. */
export function createWorkerHostChains(send: Send) {
  let sequence = 0;
  const mirrors = new Set<AuraPostChainHandle>();
  return {
    setChain(chain: AuraPostChain | null) {
      if (chain !== null) createPostChainHandle(createPostChain(chain), noopRegister).dispose();
      send("post.setChain", [chain === null ? null : encode(chain)]);
    },
    addChain(chain: AuraPostChain): AuraPostChainHandle {
      const mirror = createPostChainHandle(createPostChain(chain), noopRegister);
      const token = ++sequence;
      send("post.addChain", [token, encode(chain)]);
      mirrors.add(mirror);
      const edit = (operation: WireEdit) => send("post.editChain", [token, operation]);
      return {
        name: mirror.name, passes: mirror.passes, isEnabled: mirror.isEnabled,
        setEnabled(name, enabled) { mirror.setEnabled(name, enabled); edit({ op: "enable", name, enabled }); },
        setChainEnabled(enabled) { mirror.setChainEnabled(enabled); edit({ op: "chain", enabled }); },
        setUniform(name, key, value) { mirror.setUniform(name, key, value); edit({ op: "uniform", name, key, value }); },
        setTexture(name, key, texture) {
          mirror.setTexture(name, key, texture);
          edit({ op: "texture", name, key, texture: texture?.id ?? null });
        },
        insert(entry, position) {
          const passes = (Array.isArray(entry) ? entry : [entry]).map(pass => wirePass({ ...pass, insertAt: chain.insertAt }));
          mirror.insert(entry, position);
          edit({ op: "insertPasses", passes, ...(position ? { position } : {}) });
        },
        remove(name) { mirror.remove(name); edit({ op: "remove", name }); },
        move(name, position) { mirror.move(name, position); edit({ op: "move", name, position }); },
        dispose() {
          if (!mirrors.delete(mirror)) return;
          mirror.dispose();
          edit({ op: "dispose" });
        }
      };
    },
    dispose() {
      for (const handle of mirrors) handle.dispose();
      mirrors.clear();
    }
  };
}

export function createWorkerChainReceiver(resolve?: () => PostGraphResources) {
  const live = new Map<number, AuraPostChainHandle>();
  return {
    apply(surface: AuraPostSurface, call: "post.setChain" | "post.addChain" | "post.editChain", args: readonly unknown[]) {
      const resources = resolve?.() ?? { passes: {} };
      if (call === "post.setChain") {
        if (!surface.setChain) throw new Error("POST_WORKER_STACK_UNAVAILABLE");
        surface.setChain(args[0] === null ? null : decode(args[0] as WireChain, resources));
        return;
      }
      const token = args[0] as number;
      if (!Number.isSafeInteger(token) || token <= 0) throw new Error("POST_WORKER_CHAIN_TOKEN");
      if (call === "post.addChain") {
        if (!surface.addChain || live.has(token)) throw new Error("POST_WORKER_CHAIN_CONFLICT");
        live.set(token, surface.addChain(decode(args[1] as WireChain, resources)));
        return;
      }
      const handle = live.get(token);
      if (!handle) throw new Error("POST_WORKER_CHAIN_MISSING");
      const edit = args[1] as WireEdit;
      if (edit.op === "insertPasses") handle.insert(edit.passes, edit.position);
      else replayPostChainEdit(handle, edit, resources);
      if (edit.op === "dispose") live.delete(token);
    },
    dispose() {
      for (const handle of live.values()) handle.dispose();
      live.clear();
    }
  };
}

/**
 * Worker side: the post calls that still have an effect, so a renderer mounted later (device recovery) starts from the
 * same post state. Repeated writes of one value keep the last; passes and chains keep their order.
 */
export function createWorkerPostState() {
  type Recorded = readonly [AuraWorkerAppCall, readonly unknown[]];
  const values = new Map<string, Recorded>();
  let ordered: Recorded[] = [];
  return {
    get recorded(): boolean { return values.size > 0 || ordered.length > 0; },
    record(call: AuraWorkerAppCall, args: readonly unknown[]): void {
      if (call === "post.setEffect") {
        const key = `${call}\u0000${String(args[0])}`;
        const previous = values.get(key)?.[1][1];
        values.set(key, [call, [args[0], { ...(previous as object | undefined), ...(args[1] as object | undefined) }]]);
      } else if (call === "post.setEffectEnabled") values.set(`${call}\u0000${String(args[0])}`, [call, args]);
      else if (call === "post.setQualityTier") values.set(call, [call, args]);
      else if (call === "post.setPassUniform") values.set(`${call}\u0000${String(args[0])}\u0000${String(args[1])}`, [call, args]);
      else if (call === "post.removePostPass") ordered = ordered.filter(([name, [token]]) => name !== "post.addPostPass" || token !== args[0]);
      else if (call === "post.setChain") ordered = [...ordered.filter(([name]) => name !== call), [call, args]];
      else if (call === "post.editChain" && (args[1] as { readonly op?: string } | undefined)?.op === "dispose") {
        ordered = ordered.filter(([name, [token]]) => (name !== "post.addChain" && name !== "post.editChain") || token !== args[0]);
        for (const key of [...values.keys()]) if (key.startsWith(`${call}\u0000${String(args[0])}\u0000`)) values.delete(key);
      } else if (call === "post.editChain" && (args[1] as { readonly op?: string } | undefined)?.op === "uniform") {
        const edit = args[1] as { readonly name: string; readonly key: string };
        values.set(`${call}\u0000${String(args[0])}\u0000${edit.name}\u0000${edit.key}`, [call, args]);
      } else ordered.push([call, args]);
    },
    /** Passes and chains first: uniforms and overrides may name them. */
    calls: (): readonly Recorded[] => [...ordered, ...values.values()]
  };
}
