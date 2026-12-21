import { describe, expect, it } from "vitest";

// Importing the engine barrel runs the lane index, which is what applies the
// lane's Phase-0 registrations.
import "@aura3d/engine/lanes";
import { appExtensionsAll, DIAGNOSTIC_ONLY_FIELDS, diagnosticsSectionsAll, optionCoverageRows, resolveQrFlags } from "@aura3d/engine-runtime/contracts";
import { OPTION_COVERAGE_ROWS } from "../../../../packages/engine/src/agent-api/compiler/optionCoverage";
import { PRD01_SCENE_SPECS } from "../../../../benchmarks/quality-rebuild/scenes/prd01/index";

describe("prd01 lane registrations (Phase 0)", () => {
  it("registers the four C-31 diagnostics sections", () => {
    const keys = diagnosticsSectionsAll().map((section) => section.key);
    expect(keys).toEqual(expect.arrayContaining(["output", "resolution", "programs", "frameAllocations"]));
    const owners = diagnosticsSectionsAll()
      .filter((section) => ["output", "resolution", "programs", "frameAllocations"].includes(section.key))
      .map((section) => section.owner);
    expect(owners).toEqual(["prd01", "prd01", "prd01", "prd01"]);
  });

  it("registers the C-38 output extension as the flag-gated prd01 factory", () => {
    const ext = appExtensionsAll().find((entry) => entry.id === "prd01.output");
    expect(ext).toBeDefined();
    expect(ext!.member).toBe("output");
    expect(ext!.flag).toBe("A3D_QR_CORE");
  });

  it("leaves no prd01 field diagnostic-only: renderer.*, material.ior and the phantom primitive.tessellation are gone", () => {
    for (const key of [
      "renderer.output",
      "renderer.resolution",
      "renderer.msaa",
      "renderer.compile",
      "renderer.strictMount",
      "renderer.debug",
      "primitive.tessellation",
      "material.ior"
    ]) {
      expect(DIAGNOSTIC_ONLY_FIELDS[key], key).toBeUndefined();
    }
    expect(Object.values(DIAGNOSTIC_ONLY_FIELDS).filter((entry) => entry.ownerPrd === 1)).toEqual([]);
    // material.ior is proven by a runtime A/B probe on the lowered PBR uniform (optionProbes.test.ts runs it).
    for (const builder of ["material.pbr", "material.metal"]) {
      const row = OPTION_COVERAGE_ROWS.find((candidate) => candidate.builder === builder && candidate.field === "ior");
      expect(row?.disposition, builder).toBe("runtime");
      expect(row?.observation).toBe("renderItem.material.u_ior");
    }
  });

  it("5.0: material blend/depthWrite are wired into the primitive render state, not diagnostic-only", () => {
    expect(DIAGNOSTIC_ONLY_FIELDS["material.blend"]).toBeUndefined();
    expect(DIAGNOSTIC_ONLY_FIELDS["material.depthWrite"]).toBeUndefined();
  });

  it("5.0 (S5-WP19-04): model lod/collider, instances.model wind and material unlit are wired, not diagnostic-only", () => {
    for (const key of ["model.lod", "model.collider", "instances.model.wind", "material.unlit"]) {
      expect(DIAGNOSTIC_ONLY_FIELDS[key], key).toBeUndefined();
    }
    // Each now has an A/B option-probe row instead (the typed probe table, S5-WP19-04).
    const rows = OPTION_COVERAGE_ROWS;
    for (const [builder, field] of [["model", "lod"], ["model", "collider"], ["instances.model", "wind"], ["material.pbr", "unlit"]] as const) {
      expect(rows.some((row) => row.builder === builder && row.field === field), `${builder}.${field}`).toBe(true);
    }
  });

  it("01-T1.5: rotationOrder/quaternion are wired, not diagnostic-only", () => {
    expect(DIAGNOSTIC_ONLY_FIELDS["transform.rotationOrder"]).toBeUndefined();
    expect(DIAGNOSTIC_ONLY_FIELDS["transform.quaternion"]).toBeUndefined();
    const rows = optionCoverageRows().filter((row) => row.builder === "transform");
    expect(rows.map((row) => row.field).sort()).toEqual(["quaternion", "rotationOrder"]);
    expect(rows.every((row) => row.ownerPrd === 1)).toBe(true);
  });

  it("ships six lane scene specs, one per PRD-01 §17.3 scene", () => {
    expect(Object.keys(PRD01_SCENE_SPECS).sort()).toEqual([
      "prd01-blend-modes",
      "prd01-draw-throughput",
      "prd01-primitive-catalog",
      "prd01-scene-graph-hierarchy",
      "prd01-specular-aa",
      "prd01-tonemap-exposure-ramp"
    ]);
    for (const spec of Object.values(PRD01_SCENE_SPECS)) {
      expect(spec.owner).toBe("prd01");
      expect(spec.referenceProfile).toBe("contract");
      expect(spec.qrFlags).toEqual(["core"]);
      expect(spec.masks.length).toBeGreaterThan(0);
      expect(spec.primaryCriterion.length).toBeGreaterThan(0);
    }
  });

  it("resolves ?a3d-qr=core to the multi-value flag", () => {
    const flags = resolveQrFlags({ url: "http://localhost/?a3d-qr=core" });
    expect(flags.on("A3D_QR_CORE")).toBe(true);
    expect(flags.on("A3D_QR_CORE_OUTPUT")).toBe(false);
    const all = resolveQrFlags({ url: "http://localhost/?a3d-qr=all" });
    expect(all.on("A3D_QR_CORE")).toBe(true);
    const none = resolveQrFlags({ url: "http://localhost/?a3d-qr=none" });
    expect(none.on("A3D_QR_CORE")).toBe(false);
  });
});
