import { expect, it } from "vitest";
import * as root from "../../../packages/engine/src/public/index";
import * as bindings from "../../../packages/engine/src/agent-api/coreExports";
import * as original from "../../../packages/engine/src/agent-api/index";

it("keeps the root value bindings identical to the compatibility barrel", () => {
  const names = Object.keys(bindings) as (keyof typeof bindings)[];
  expect(names).toHaveLength(261);
  for (const name of names) {
    expect(Object.hasOwn(original, name), name).toBe(true);
    expect(Object.hasOwn(root, name), name).toBe(true);
    expect(bindings[name], name).toBe(original[name]);
    expect(root[name], name).toBe(original[name]);
  }
});
