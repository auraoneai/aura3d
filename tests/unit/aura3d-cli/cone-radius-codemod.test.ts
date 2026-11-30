/**
 * 5.8.0 `cone-radius` codemod: the unit cone is half as wide, `radius: 1` keeps the pre-5.8 width.
 */

import { describe, expect, it } from "vitest";
import { createConeRadiusCodemod } from "../../../packages/aura3d-cli/src/codemods/cone-radius";
import { codemodFor } from "../../../packages/aura3d-cli/src/contracts/commands";

const codemod = createConeRadiusCodemod();
const run = (src: string) => codemod.transform(src, "sample.ts");

describe("cone-radius codemod (5.8.0)", () => {
  it("is registered with the CLI codemod dispatcher", async () => {
    await import("../../../packages/aura3d-cli/src/commands/prd15/index");
    expect(codemodFor("cone-radius")?.name).toBe("cone-radius");
  });

  it("adds radius 1 to an existing params literal", () => {
    const { code, rows } = run('instances.cone({ name: "pines", transforms, params: { radialSegments: 7 } });');
    expect(code).toBe('instances.cone({ name: "pines", transforms, params: { radius: 1, radialSegments: 7 } });');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ mapping: "exact", line: 1, construct: "instances.cone" });
    expect(rows[0]!.note).toContain("radius 1 keeps the pre-5.8 width");
  });

  it("adds radius 1 to an empty params literal", () => {
    expect(run("primitives.cone({ size: 2, params: {} });").code).toBe("primitives.cone({ size: 2, params: { radius: 1 } });");
  });

  it("adds a params object when the options have none", () => {
    expect(run('primitives.cone({ name: "roof", size: [2, 3, 2] });').code).toBe(
      'primitives.cone({ name: "roof", size: [2, 3, 2], params: { radius: 1 } });'
    );
    expect(run("primitives.cone({});").code).toBe("primitives.cone({ params: { radius: 1 } });");
    expect(run("primitives.cone();").code).toBe("primitives.cone({ params: { radius: 1 } });");
  });

  it("keeps formatting of multi-line options and trailing commas", () => {
    const src = ['primitives.cone({', '  name: "nose",', "  castShadow: true,", "});"].join("\n");
    expect(run(src).code).toBe(['primitives.cone({', '  name: "nose",', "  castShadow: true, params: { radius: 1 },", "});"].join("\n"));
  });

  it("leaves cones that already pass radius or radiusBottom alone", () => {
    const src = [
      "primitives.cone({ params: { radius: 0.3, height: 2 } });",
      "instances.cone({ transforms, params: { radiusBottom: 1, radiusTop: 0 } });",
      "primitives.cone({ params: { radius: 1 } });"
    ].join("\n");
    const { code, rows } = run(src);
    expect(code).toBe(src);
    expect(rows).toEqual([]);
  });

  it("ignores other primitives", () => {
    const src = "primitives.cylinder({ size: 2 }); instances.box({ transforms }); const cone = 1;";
    expect(run(src)).toEqual({ code: src, rows: [] });
  });

  it("reports non-literal options and factory references instead of rewriting them", () => {
    const src = [
      "primitives.cone(options);",
      "instances.cone({ ...base, name: 'x' });",
      "primitives.cone({ params: sharedParams });",
      'const factory = kind === "cone" ? primitives.cone : primitives.cylinder;'
    ].join("\n");
    const { code, rows } = run(src);
    expect(code).toBe(src);
    expect(rows).toHaveLength(4);
    expect(rows.every((r) => r.mapping === "none")).toBe(true);
    expect(rows.map((r) => r.line)).toEqual([1, 2, 3, 4]);
    expect(rows[3]!.construct).toContain("factory reference");
    expect(rows[0]!.note).toContain("Add params: { radius: 1 } by hand");
  });

  it("rewrites the string forms of addGeometry and instances.mesh to the { primitive, params } input", () => {
    const src = [
      'const id = mesh.addGeometry("cone");',
      'const m = instances.mesh("cone", material, 40);',
      'const keep = mesh.addGeometry("sphere");'
    ].join("\n");
    const { code, rows } = run(src);
    expect(code).toBe(
      [
        'const id = mesh.addGeometry({ primitive: "cone", params: { radius: 1 } });',
        'const m = instances.mesh({ primitive: "cone", params: { radius: 1 } }, material, 40);',
        'const keep = mesh.addGeometry("sphere");'
      ].join("\n")
    );
    expect(rows.map((r) => r.mapping)).toEqual(["exact", "exact"]);
  });

  it("fixes an object-form cone geometry input without a radius and leaves one with a radius", () => {
    const { code } = run(
      'a.addGeometry({ primitive: "cone", params: { height: 2 } }); b.addGeometry({ primitive: "cone", params: { radius: 0.3 } });'
    );
    expect(code).toBe(
      'a.addGeometry({ primitive: "cone", params: { radius: 1, height: 2 } }); b.addGeometry({ primitive: "cone", params: { radius: 0.3 } });'
    );
  });

  it("is idempotent", () => {
    const first = run('primitives.cone({ size: 2 }); mesh.addGeometry("cone");').code;
    const second = run(first);
    expect(second.code).toBe(first);
    expect(second.rows).toEqual([]);
  });
});
