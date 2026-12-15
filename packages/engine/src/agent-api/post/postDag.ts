import type { AuraTextureRef } from "../nodes/types.js";
import type { RenderTarget } from "@aura3d/rendering";
import type { AuraCustomPostPass } from "../../contracts/post.js";
import { createPostChain, type AuraPostChain, type AuraPostChainHandle, type AuraPostChainOptions, type AuraPostChainPosition } from "./postChain.js";

/** Resource keys let a worker resolve its own device-bound objects from a cloneable graph. */
export interface PostGraphResources {
  readonly passes: Readonly<Record<string, AuraCustomPostPass>>;
  readonly textures?: Readonly<Record<string, AuraTextureRef>>;
  readonly history?: Readonly<Record<string, RenderTarget | (() => RenderTarget)>>;
}

export interface PostDagNode {
  readonly id: string;
  readonly pass: string;
  readonly source?: string;
  readonly reads?: Readonly<Record<string, string>>;
  /** Sampler to node ID. Previous-frame reads never introduce a same-frame edge. */
  readonly previous?: Readonly<Record<string, string>>;
}

export interface PostDag extends Omit<AuraPostChainOptions, "passes"> {
  readonly nodes: readonly PostDagNode[];
  readonly output: string;
}

/** Lower a DAG into the existing per-device saved-buffer and scratch-lease paths. */
export function compilePostDag(graph: PostDag, resources: PostGraphResources): AuraPostChain {
  const pending = new Map<string, PostDagNode>();
  for (const node of graph.nodes) {
    if (!/^[A-Za-z_][\w.-]*$/.test(node.id) || pending.has(node.id)) throw new Error(`POST_GRAPH_ID:${node.id}`);
    if (!Object.hasOwn(resources.passes, node.pass)) throw new Error(`POST_GRAPH_PASS:${node.pass}`);
    pending.set(node.id, node);
  }
  if (!pending.has(graph.output)) throw new Error(`POST_GRAPH_OUTPUT:${graph.output}`);
  const history = new Map<string, NonNullable<PostGraphResources["history"]>[string]>();
  for (const node of graph.nodes) {
    for (const input of [node.source, ...Object.values(node.reads ?? {})]) {
      if (input !== undefined && !pending.has(input)) throw new Error(`POST_GRAPH_INPUT:${input}`);
    }
    for (const [sampler, input] of Object.entries(node.previous ?? {})) {
      const target = resources.history?.[input];
      if (!target || !pending.has(input) || Object.hasOwn(node.reads ?? {}, sampler)) throw new Error(`POST_GRAPH_HISTORY:${input}`);
      if (!history.has(input) && [...history.values()].includes(target)) throw new Error(`POST_GRAPH_HISTORY_ALIAS:${input}`);
      history.set(input, target);
    }
  }
  const passes: AuraCustomPostPass[] = [];
  while (pending.size) {
    const node = [...pending.values()].find(n => (!n.source || !pending.has(n.source)) &&
      Object.values(n.reads ?? {}).every(input => !pending.has(input)));
    if (!node) throw new Error(`POST_GRAPH_CYCLE:${[...pending.keys()].join(",")}`);
    pending.delete(node.id);
    const pass = resources.passes[node.pass]!;
    if (pass.destination || pass.source || pass.reads || pass.saveAs || pass.outputs) throw new Error(`POST_GRAPH_CONFLICT:${node.id}`);
    const previous = Object.fromEntries(Object.entries(node.previous ?? {}).map(([key, id]) => [key, history.get(id)!]));
    passes.push({ ...pass, name: node.id, saveAs: node.id, swap: false,
      ...(node.source ? { source: node.source } : {}), ...(node.reads ? { reads: node.reads } : {}),
      ...(node.previous ? { previous } : {}) });
  }
  // Write history only after all previous-frame samples. Never alias a scratch lease across frames.
  const copy = { glsl: "void main() { outColor = texture(u_color, v_uv); }" };
  const anchor = createPostChain({ ...graph, passes }).insertAt;
  for (const [source, destination] of history) passes.push({
    name: `history-${source}`, insertAt: anchor, source, destination, swap: false, fragment: copy
  });
  passes.push({ name: "graph-output", insertAt: anchor, source: graph.output, fragment: copy });
  return createPostChain({ ...graph, passes });
}

export type PostChainEdit =
  | { readonly op: "insert"; readonly pass: string; readonly position?: AuraPostChainPosition }
  | { readonly op: "move"; readonly name: string; readonly position: AuraPostChainPosition }
  | { readonly op: "remove"; readonly name: string }
  | { readonly op: "enable"; readonly name: string; readonly enabled: boolean }
  | { readonly op: "chain"; readonly enabled: boolean }
  | { readonly op: "uniform"; readonly name: string; readonly key: string; readonly value: number | readonly number[] }
  | { readonly op: "texture"; readonly name: string; readonly key: string; readonly texture: string | null }
  | { readonly op: "dispose" };

export function replayPostChainEdit(chain: AuraPostChainHandle, edit: PostChainEdit, resources?: PostGraphResources): void {
  switch (edit.op) {
    case "insert": {
      const pass = resources?.passes[edit.pass];
      if (!pass) throw new Error(`POST_GRAPH_PASS:${edit.pass}`);
      return chain.insert(pass, edit.position);
    }
    case "move": return chain.move(edit.name, edit.position);
    case "remove": return chain.remove(edit.name);
    case "enable": return chain.setEnabled(edit.name, edit.enabled);
    case "chain": return chain.setChainEnabled(edit.enabled);
    case "uniform": return chain.setUniform(edit.name, edit.key, edit.value);
    case "texture": {
      if (edit.texture === null) return chain.setTexture(edit.name, edit.key, null);
      const texture = resources?.textures?.[edit.texture];
      if (!texture) throw new Error(`POST_GRAPH_TEXTURE:${edit.texture}`);
      return chain.setTexture(edit.name, edit.key, texture);
    }
    case "dispose": return chain.dispose();
    default: throw new Error("POST_GRAPH_EDIT_INVALID");
  }
}
