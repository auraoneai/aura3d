import { ShaderGraphError } from "@aura3d/rendering/shader-graph";
import { canonicalGraphData, shaderGraphMaterial, type ShaderGraphMaterialOptions } from "./shaderGraph.js";

/** A family owns its payload schema. Live uniforms are supplied by the registered constructor. */
export type GraphData = null | boolean | number | string | readonly GraphData[] | { readonly [key: string]: GraphData };
export interface GraphMaterialRecord {
  readonly version: 1;
  readonly id: string;
  readonly family: string;
  readonly revision: number;
  readonly payload: GraphData;
}
export interface GraphMaterialFamily {
  readonly revision: number;
  readonly create: (payload: GraphData, id: string) => ShaderGraphMaterialOptions;
  /** Each step migrates from its key to the next integer revision. */
  readonly migrations?: Readonly<Record<number, (payload: GraphData) => GraphData>>;
}

function fail(code: string, message: string): never {
  throw new ShaderGraphError([{ code, message }]);
}

function validRevision(value: number): boolean {
  return Number.isSafeInteger(value) && value > 0;
}

/** Create an isolated allowlist. No constructor names are resolved from global scope. */
export function graphRegistry() {
  const families = new Map<string, GraphMaterialFamily>();
  function register(name: string, family: GraphMaterialFamily): void {
    if (typeof name !== "string" || !name.trim() || !validRevision(family.revision) || typeof family.create !== "function") {
      fail("invalid-family", "expected a family name, positive revision and constructor");
    }
    if (families.has(name)) fail("duplicate-family", name);
    families.set(name, { ...family, create: family.create, revision: family.revision, migrations: { ...family.migrations } });
  }

  function normalize(input: GraphMaterialRecord): GraphMaterialRecord {
    if (!input || input.version !== 1) fail("unsupported-version", "expected graph registry version 1");
    if (typeof input.id !== "string" || !input.id.trim() || typeof input.family !== "string" ||
        !Object.hasOwn(input, "payload")) fail("invalid-record", "expected an id, family and payload");
    const family = families.get(input.family);
    if (!family) fail("unknown-family", input.family);
    if (!validRevision(input.revision) || input.revision > family.revision) {
      fail("unsupported-revision", input.family + " expects revision " + family.revision);
    }
    let payload = input.payload;
    for (let revision = input.revision; revision < family.revision; revision++) {
      const step = family.migrations?.[revision];
      const label = input.family + " revision " + revision + " to " + (revision + 1);
      if (typeof step !== "function") fail("missing-migration", label);
      try {
        payload = JSON.parse(canonicalGraphData(step(payload)));
      } catch {
        fail("migration-failed", label);
      }
    }
    return { version: 1, id: input.id, family: input.family, revision: family.revision, payload };
  }

  function serialize(input: GraphMaterialRecord): string {
    return canonicalGraphData(normalize(JSON.parse(canonicalGraphData(input))));
  }

  function load(text: string) {
    let input: GraphMaterialRecord;
    try { input = JSON.parse(text); }
    catch { return fail("invalid-serialization", "invalid graph registry JSON"); }
    const record = normalize(input);
    const options = families.get(record.family)!.create(JSON.parse(canonicalGraphData(record.payload)), record.id);
    return { record, graph: options.graph, material: shaderGraphMaterial(options) };
  }

  return { register, serialize, load };
}
