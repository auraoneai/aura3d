import { expect, it } from "vitest";
import * as root from "../../../packages/engine/src/public/index";
import * as bindings from "../../../packages/engine/src/agent-api/coreExports";
import * as original from "../../../packages/engine/src/agent-api/index";

// 6.4.1 (743dd86361) re-exports these root namespaces as tree-shakeable ESM module namespaces
// (`export * as camera from "./shims/cameraPublic.js"`) so a minimal cube bundle keeps 0 B of the
// full camera/lights/material/looks surfaces. The root binding is therefore a distinct module
// object, but it must expose exactly the same members as the compatibility barrel's namespace.
const TREE_SHAKEABLE_ROOT_NAMESPACES = new Set(["camera", "environments", "geometry", "lights", "looks", "material"]);

it("keeps the root value bindings identical to the compatibility barrel", () => {
  const names = Object.keys(bindings) as (keyof typeof bindings)[];
  expect(names).toHaveLength(271);
  for (const name of names) {
    expect(Object.hasOwn(original, name), name).toBe(true);
    expect(Object.hasOwn(root, name), name).toBe(true);
    expect(bindings[name], name).toBe(original[name]);
    if (TREE_SHAKEABLE_ROOT_NAMESPACES.has(name)) {
      const rootNamespace = root[name] as unknown as Record<PropertyKey, unknown>;
      expect(rootNamespace[Symbol.toStringTag], name).toBe("Module");
      expect(Object.keys(rootNamespace).sort(), name).toEqual(Object.keys(original[name] as object).sort());
      continue;
    }
    expect(root[name], name).toBe(original[name]);
  }
});
