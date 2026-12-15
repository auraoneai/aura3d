import type { AuraCustomPostPass } from "../../contracts/post.js";
import { allocatePostChainOrder, createPostChain, createPostChainHandle, type AuraPostChain } from "./postChain.js";
import { postGraphRecipes } from "./postDag.js";

type Register = (pass: AuraCustomPostPass) => () => void;
type Entry = { pass: AuraCustomPostPass; release: () => void };

// Compare plain descriptor data only. Render objects, resolvers and texture handles retain identity.
function sameData(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (!a || !b || typeof a !== "object" || typeof b !== "object") return false;
  if (Array.isArray(a)) return Array.isArray(b) && a.length === b.length && a.every((v, i) => sameData(v, b[i]));
  if (Object.getPrototypeOf(a) !== Object.prototype || Object.getPrototypeOf(b) !== Object.prototype ||
      "colorTexture" in a || "kind" in a && a.kind === "aura-texture-ref") return false;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every(k => Object.hasOwn(b, k) &&
    sameData((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

function equivalent(a: AuraCustomPostPass, b: AuraCustomPostPass, ignoreOrder = false): boolean {
  if (a.sceneDraw !== b.sceneDraw || a.sceneTransition !== b.sceneTransition) return false;
  return ignoreOrder ? sameData({ ...a, order: 0 }, { ...b, order: 0 }) : sameData(a, b);
}

/** Validate and lower the complete candidate before mutating the pass registry. */
export function createPostStack(register: Register) {
  let order: number | undefined;
  let active = new Map<string, Entry>();
  return (chain: AuraPostChain | null): void => {
    const next = new Map<string, AuraCustomPostPass>();
    if (chain !== null) {
      if (chain.kind !== "aura-post-chain") throw new Error("POST_CHAIN_INVALID");
      order ??= allocatePostChainOrder();
      const validated = createPostChain({ ...chain, order: chain.order ?? order });
      createPostChainHandle(validated, pass => {
        next.set(pass.name, pass);
        return () => { next.delete(pass.name); };
      });
    }
    const retained = new Map<string, Entry>();
    const retire: Entry[] = [];
    for (const [name, entry] of active) {
      const replacement = next.get(name);
      if (replacement && equivalent(entry.pass, replacement)) retained.set(name, entry);
      else retire.push(entry);
    }
    const created: Entry[] = [];
    const released: Entry[] = [];
    try {
      // Install new names before freeing existing registrations. Only name collisions need a swap.
      const install = (pass: AuraCustomPostPass) => {
        const entry = { pass, release: register(pass) };
        created.push(entry);
        retained.set(pass.name, entry);
      };
      for (const [name, pass] of next) if (!active.has(name)) install(pass);
      for (const entry of retire) {
        released.push(entry);
        entry.release();
      }
      for (const [name, pass] of next) if (!retained.has(name)) install(pass);
      const resources = chain && postGraphRecipes.get(chain)?.resources;
      if (chain && resources?.resetHistory && active.size) {
        // DAG passes are topologically sorted. Propagate invalidation only along their named edges.
        const changed = new Set<string>();
        for (const pass of next.values()) {
          const old = active.get(pass.name)?.pass;
          if (!old || !equivalent(old, pass, true) ||
              [pass.source, ...Object.values(pass.reads ?? {})].some(input => input && changed.has(input))) {
            const names = typeof pass.saveAs === "string" ? [pass.saveAs] : pass.saveAs ?? [];
            for (const name of names) changed.add(name);
            for (const output of pass.outputs ?? []) changed.add(typeof output === "string" ? output : output.name);
          }
        }
        for (const key of Object.keys(resources.history ?? {})) {
          if (changed.has(`${chain.name}:${key}`) && next.has(`${chain.name}.history-${key}`)) resources.resetHistory(key);
        }
      }
      active = retained;
    } catch (error) {
      for (const entry of created.reverse()) entry.release();
      for (const entry of released) entry.release = register(entry.pass);
      throw error;
    }
  };
}
