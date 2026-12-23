/** The environment nodes `scene()` and `environments.none()` build on their own equal those of the full builders. */
import { describe, expect, it } from "vitest";
import { noEnvironment, softboxEnvironment } from "../../../packages/engine/src/agent-api/nodes/environmentFixed";
import { envSourceBuilders } from "../../../packages/engine/src/agent-api/nodes/environments";
import { toSceneNode } from "../../../packages/engine/src/agent-api/nodes/builder";
import * as publicEnvironments from "../../../packages/engine/src/public/shims/environmentsPublic";

const json = (builder: Parameters<typeof toSceneNode>[0]) => JSON.stringify(toSceneNode(builder));

describe("fixed environment nodes", () => {
  it("match the full builders, fields and order included", () => {
    expect(json(softboxEnvironment("box"))).toBe(json(envSourceBuilders.studio({ preset: "softbox", name: "box" })));
    expect(JSON.parse(json(noEnvironment()))).toMatchObject({ kind: "environment", environment: "none", name: "no environment", intensity: 0, background: false });
    expect(JSON.parse(json(noEnvironment({ name: "dark" })))).toMatchObject({ name: "dark" });
  });

  it("are one function everywhere", () => {
    expect(envSourceBuilders.none).toBe(noEnvironment);
    expect(publicEnvironments.none).toBe(noEnvironment);
  });
});
