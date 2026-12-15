import { scenePass, type ScenePassOptions } from "./scenePass.js";
import type { AuraTextureRef } from "../nodes/types.js";
import type { RenderTarget } from "@aura3d/rendering";
import type { AuraCustomPostPass } from "../../contracts/post.js";
import { createPostChain, type AuraPostChain, type AuraPostChainHandle, type AuraPostChainOptions, type AuraPostChainPosition } from "./postChain.js";

/** Resource keys let a worker resolve its own device-bound objects from a cloneable graph. */
export interface PostGraphResources {
  readonly passes: Readonly<Record<string, AuraCustomPostPass>>;
  readonly scenes?: Readonly<Record<string, ScenePassOptions>>;
  readonly targets?: Readonly<Record<string, RenderTarget | (() => RenderTarget)>>;
  readonly textures?: Readonly<Record<string, AuraTextureRef>>;
  readonly history?: Readonly<Record<string, RenderTarget | (() => RenderTarget)>>;
  /** Invalidate caller-owned previous frames whose producer or dependencies changed on setChain. */
  readonly resetHistory?: (output: string) => void;
}

interface PostDagInputs {
  readonly id: string;
  readonly source?: string;
  readonly reads?: Readonly<Record<string, string>>;
  /** Sampler to node ID. Previous-frame reads never introduce a same-frame edge. */
  readonly previous?: Readonly<Record<string, string>>;
}

/** Extra attachments are addressed as nodeId.outputName. Target nodes are sinks. */
export type PostDagNode =
  | (PostDagInputs & { readonly kind?: "pass" | "builtin"; readonly pass: string })
  | { readonly id: string; readonly kind: "scene"; readonly scene: string }
  | { readonly id: string; readonly kind: "target"; readonly target: string; readonly source: string };

export interface PostDag extends Omit<AuraPostChainOptions, "passes"> {
  readonly nodes: readonly PostDagNode[];
  readonly output: string;
}

/** Retain the cloneable recipe separately from worker-local render resources. */
export const postGraphRecipes = new WeakMap<AuraPostChain, { graph: PostDag; resources: PostGraphResources }>();

/** Lower a DAG into the existing per-device saved-buffer and scratch-lease paths. */
export function compilePostDag(graph: PostDag, resources: PostGraphResources): AuraPostChain {
  const pending = new Map<string, { node: PostDagInputs; pass: AuraCustomPostPass; dependencies: string[] }>();
  const producers = new Map<string, string>();
  const writes = new Set<NonNullable<AuraCustomPostPass["destination"]>>();
  const sinks: { name: string; source: string; destination: NonNullable<AuraCustomPostPass["destination"]> }[] = [];
  const ids = new Set<string>();
  const declare = (key: string, producer: string) => {
    if (producers.has(key)) throw new Error(`POST_GRAPH_ALIAS:${key}`);
    producers.set(key, producer);
  };
  const reserve = (target: NonNullable<AuraCustomPostPass["destination"]>, id: string) => {
    if (writes.has(target)) throw new Error(`POST_GRAPH_HISTORY_ALIAS:${id}`);
    writes.add(target);
  };
  for (const node of graph.nodes) {
    if (!/^[A-Za-z_][\w.-]*$/.test(node.id) || ids.has(node.id)) throw new Error(`POST_GRAPH_ID:${node.id}`);
    ids.add(node.id);
    if (node.kind === "target") {
      const destination = resources.targets && Object.hasOwn(resources.targets, node.target) && resources.targets[node.target];
      if (!destination) throw new Error(`POST_GRAPH_TARGET:${node.target}`);
      reserve(destination, node.id);
      sinks.push({ name: node.id, source: node.source, destination });
      continue;
    }
    let pass: AuraCustomPostPass;
    if (node.kind === "scene") {
      const scene = resources.scenes && Object.hasOwn(resources.scenes, node.scene) && resources.scenes[node.scene];
      if (!scene) throw new Error(`POST_GRAPH_SCENE:${node.scene}`);
      pass = scenePass(scene);
    } else {
      if (!Object.hasOwn(resources.passes, node.pass)) throw new Error(`POST_GRAPH_PASS:${node.pass}`);
      pass = resources.passes[node.pass]!;
    }
    if (pass.sceneDraw) reserve(pass.sceneDraw.destination, node.id);
    if (pass.destination || pass.source || pass.reads || pass.saveAs || pass.previous) throw new Error(`POST_GRAPH_CONFLICT:${node.id}`);
    declare(node.id, node.id);
    const outputs = pass.outputs?.map(output => {
      const name = node.id + "." + (typeof output === "string" ? output : output.name);
      declare(name, node.id);
      return typeof output === "string" ? name : { ...output, name };
    });
    pending.set(node.id, { node, pass: outputs ? { ...pass, outputs } : pass, dependencies: [] });
  }
  if (!producers.has(graph.output)) throw new Error(`POST_GRAPH_OUTPUT:${graph.output}`);
  for (const sink of sinks) if (!producers.has(sink.source)) throw new Error(`POST_GRAPH_INPUT:${sink.source}`);
  const history = new Map<string, NonNullable<PostGraphResources["history"]>[string]>();
  for (const { node, pass, dependencies } of pending.values()) {
    for (const input of [node.source, pass.mask?.buffer, ...Object.values(node.reads ?? {})]) {
      if (input === undefined) continue;
      const producer = producers.get(input);
      if (!producer) throw new Error(`POST_GRAPH_INPUT:${input}`);
      dependencies.push(producer);
    }
    for (const [sampler, input] of Object.entries(node.previous ?? {})) {
      const target = resources.history && Object.hasOwn(resources.history, input) && resources.history[input];
      if (!target || !producers.has(input) || Object.hasOwn(node.reads ?? {}, sampler) ||
          Object.hasOwn(pass.textures ?? {}, sampler)) throw new Error(`POST_GRAPH_HISTORY:${input}`);
      if (!history.has(input)) reserve(target, input);
      history.set(input, target);
    }
  }
  const passes: AuraCustomPostPass[] = [];
  while (pending.size) {
    const next = [...pending.values()].find(entry => entry.dependencies.every(input => !pending.has(input)));
    if (!next) throw new Error(`POST_GRAPH_CYCLE:${[...pending.keys()].join(",")}`);
    const { node, pass } = next;
    pending.delete(node.id);
    const previous = Object.fromEntries(Object.entries(node.previous ?? {}).map(([key, id]) => [key, history.get(id)!]));
    passes.push({ ...pass, name: node.id, saveAs: node.id, swap: false,
      ...(node.source ? { source: node.source } : {}), ...(node.reads ? { reads: node.reads } : {}),
      ...(node.previous ? { previous } : {}) });
  }
  // Write history only after all previous-frame samples. Never alias a scratch lease across frames.
  const copy = { glsl: "void main() { outColor = texture(u_color, v_uv); }" };
  const anchor = createPostChain({ ...graph, passes }).insertAt;
  for (const sink of sinks) passes.push({ ...sink, insertAt: anchor, swap: false, fragment: copy });
  for (const [source, destination] of history) passes.push({
    name: `history-${source}`, insertAt: anchor, source, destination, swap: false, fragment: copy
  });
  passes.push({ name: "graph-output", insertAt: anchor, source: graph.output, fragment: copy });
  const chain = createPostChain({ ...graph, passes });
  postGraphRecipes.set(chain, { graph: { ...graph, name: chain.name }, resources });
  return chain;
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
      const pass = resources && Object.hasOwn(resources.passes, edit.pass) && resources.passes[edit.pass];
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
      const texture = resources?.textures && Object.hasOwn(resources.textures, edit.texture) && resources.textures[edit.texture];
      if (!texture) throw new Error(`POST_GRAPH_TEXTURE:${edit.texture}`);
      return chain.setTexture(edit.name, edit.key, texture);
    }
    case "dispose": return chain.dispose();
    default: throw new Error("POST_GRAPH_EDIT_INVALID");
  }
}
