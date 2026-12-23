/**
 * Physics of a worker app. The solver stays on the page, next to the game code that reads and drives it: a headless core app
 * holds the scene's bodies and `app.physics`, steps once per host frame, and the nodes its bodies moved are written to the
 * worker app's nodes, which sends them like any other change.
 */
import type { AuraApp, AuraCreateAppOptions, AuraRuntimeNodeRegistry, AuraSceneNode, AuraSceneSnapshot } from "../nodes/types.js";

export type HeadlessAppFactory = (options: AuraCreateAppOptions) => AuraApp;

/** Node calls that also move a body on a page app. */
const BODY_WRITES = new Set(["setPosition", "setRotation", "setTransform", "translate", "setScale", "position", "rotation", "scale"]);

export function declaresScenePhysics(scene: AuraSceneSnapshot): boolean {
  const some = (nodes: readonly AuraSceneNode[]): boolean => nodes.some((node) => node.kind === "group" ? some(node.children) : Boolean((node as { readonly physics?: unknown }).physics));
  return scene.physics !== undefined || some(scene.nodes);
}

/** The node without the bodies it or its children declare; the same object when there are none. */
export function withoutNodePhysics(node: AuraSceneNode): AuraSceneNode {
  if (node.kind === "group") {
    const children = node.children.map(withoutNodePhysics);
    return children.some((child, index) => child !== node.children[index]) ? { ...node, children } : node;
  }
  if (!(node as { readonly physics?: unknown }).physics) return node;
  const { physics: _physics, ...rest } = node as AuraSceneNode & { readonly physics?: unknown };
  return rest as AuraSceneNode;
}

/** The scene as the render worker gets it: bodies are the page's business. */
export function withoutScenePhysics(scene: AuraSceneSnapshot): AuraSceneSnapshot {
  if (!declaresScenePhysics(scene)) return scene;
  const { physics: _world, ...rest } = scene;
  return { ...rest, nodes: scene.nodes.map(withoutNodePhysics) } as AuraSceneSnapshot;
}

export interface WorkerPhysicsHost {
  readonly physics: AuraApp["physics"];
  setScene(scene: AuraSceneSnapshot): void;
  /** A node added at run time: its body, or a group a later body may be parented to. */
  add(node: AuraSceneNode, options?: { readonly parent?: string }): void;
  remove(id: string): void;
  clear(): void;
  /** Step the solver and copy what it moved. */
  step(dt: number, nodes: AuraRuntimeNodeRegistry): void;
  /** A page write to a node; bodies follow it as on a page app. */
  write(id: string, member: string, args: readonly unknown[]): void;
  ready(): Promise<void>;
  dispose(): void;
}

export function createWorkerPhysicsHost(create: HeadlessAppFactory, scene: AuraSceneSnapshot, options: AuraCreateAppOptions): WorkerPhysicsHost {
  const headless = create({
    scene, autoStart: false, routeState: false, diagnostics: false,
    ...(options.physics ? { physics: options.physics } : {}),
    ...(options.qualityRebuild ? { qualityRebuild: options.qualityRebuild } : {})
  });
  type Pose = { readonly position: readonly number[]; readonly rotation: readonly number[] };
  let bodies = new Map<string, Pose | undefined>();
  const visit = (nodes: readonly AuraSceneNode[]): void => {
    for (const node of nodes) {
      if (node.kind === "group") { visit(node.children); continue; }
      const id = (node as { readonly runtime?: { readonly id?: string } }).runtime?.id;
      if (id && (node as { readonly physics?: unknown }).physics) bodies.set(id, undefined);
    }
  };
  const collect = (value: AuraSceneSnapshot): void => { bodies = new Map(); visit(value.nodes); };
  collect(scene);
  let copying = false;
  const same = (a: readonly number[], b: readonly number[]): boolean => a[0] === b[0] && a[1] === b[1] && a[2] === b[2];
  return {
    get physics() { return headless.physics; },
    setScene(next) { headless.setScene(next); collect(next); },
    add(node, addOptions) {
      if (node.kind !== "group" && !(node as { readonly physics?: unknown }).physics) return;
      headless.nodes.add!(node, addOptions);
      visit([node]);
    },
    remove(id) {
      bodies.delete(id);
      if (headless.nodes.has(id)) headless.nodes.remove!(id);
    },
    clear() {
      bodies.clear();
      for (const id of [...headless.nodes.ids()]) headless.nodes.remove!(id);
    },
    step(dt, nodes) {
      headless.advance(dt);
      copying = true;
      try {
        for (const [id, last] of bodies) {
          const source = headless.nodes.get(id);
          if (!source) continue;
          const position = [...source.position];
          const rotation = [...source.rotation];
          if (last && same(last.position, position) && same(last.rotation, rotation)) continue;
          bodies.set(id, { position, rotation });
          const target = nodes.get(id);
          target?.setPosition(position[0]!, position[1]!, position[2]!);
          target?.setRotation(rotation[0]!, rotation[1]!, rotation[2]!);
        }
      } finally { copying = false; }
    },
    write(id, member, args) {
      if (copying || !bodies.has(id) || !BODY_WRITES.has(member)) return;
      const handle = headless.nodes.get(id) as unknown as Record<string, unknown> | undefined;
      if (!handle) return;
      if (typeof handle[member] === "function") (handle[member] as (...values: unknown[]) => unknown)(...args);
      else handle[member] = args[0];
    },
    ready: () => headless.ready(),
    dispose: () => headless.dispose()
  };
}
