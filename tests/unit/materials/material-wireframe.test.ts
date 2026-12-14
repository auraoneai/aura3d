// three.js r187 parity (s04b): `Material.wireframe`.
//
//   1. The edge list: every triangle edge once.
//   2. The edge-line geometry shares the vertex streams of its source, is cached, rebuilt when the source changes
//      and released with it.
//   3. The draw: a material with the flag is drawn with the edge-line geometry, without culling or polygon offset.
//   4. The spec flag reaches the material every builder creates, and imported-model overrides carry it.
// Rendered pixels on both back ends are in tests/browser/parity-material-render-state*.spec.ts.
import { describe, expect, it } from "vitest";
import { Geometry } from "../../../packages/rendering/src/Geometry";
import { IndexBuffer } from "../../../packages/rendering/src/IndexBuffer";
import { VertexBuffer } from "../../../packages/rendering/src/VertexBuffer";
import { VertexFormat } from "../../../packages/rendering/src/VertexFormat";
import { Material, DEFAULT_RENDER_STATE } from "../../../packages/rendering/src/Material";
import { MaterialInstance } from "../../../packages/rendering/src/MaterialInstance";
import { wireframeGeometryBuildCount, wireframeGeometryFor, wireframeLineIndices } from "../../../packages/rendering/src/geometry/WireframeGeometry";
import { MATERIAL_WIREFRAME_PARAM, materialDrawsWireframe, setMaterialWireframe, wireframeLineState, wireframeRenderItem } from "../../../packages/rendering/src/forward/WireframeDraw";
import type { RenderItem } from "../../../packages/rendering/src/ForwardPass";
import { material } from "../../../packages/engine/src/agent-api/nodes/material";
import { primitives } from "../../../packages/engine/src/agent-api/nodes/primitives";
import { texture } from "../../../packages/engine/src/agent-api/nodes/texture";
import { tsl } from "../../../packages/engine/src/agent-api/nodes/tsl/index";
import { createProductionPrimitiveMaterial, productionPrimitiveMaterialPoolKey } from "../../../packages/engine/src/agent-api/compiler/primitives";
import { applyMaterialShadingFlags } from "../../../packages/engine/src/agent-api/compiler/materialShadingFlags";
import { applyMaterialOverrides, lowerModelMaterialOverrides, snapshotMaterials } from "../../../packages/engine/src/production-runtime/ModelMaterialOverrides";
import type { AuraMaterialSpec, AuraPrimitiveNode } from "../../../packages/engine/src/agent-api/nodes/types";

/** A unit quad of two triangles sharing the diagonal 0-2. */
function quad(indexed = true): Geometry {
  const corners = [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0]] as const;
  const order = indexed ? [0, 1, 2, 3] : [0, 1, 2, 0, 2, 3];
  const vertices = new VertexBuffer(VertexFormat.P3, order.length);
  order.forEach((corner, index) => vertices.setAttribute(index, "position", [...corners[corner]!]));
  return new Geometry(vertices, indexed ? new IndexBuffer([0, 1, 2, 0, 2, 3], 4) : null, "triangles");
}
const pairs = (lines: ArrayLike<number>): string[] => {
  const out: string[] = [];
  for (let index = 0; index < lines.length; index += 2) out.push([lines[index]!, lines[index + 1]!].sort((a, b) => a - b).join("-"));
  return out.sort();
};

describe("wireframe: the edge list", () => {
  it("lists every triangle edge once, the shared diagonal included", () => {
    expect(pairs(wireframeLineIndices([0, 1, 2, 0, 2, 3], 4))).toEqual(["0-1", "0-2", "0-3", "1-2", "2-3"]);
  });

  it("handles a non-indexed triangle list, a trailing partial triangle and a degenerate edge", () => {
    expect(pairs(wireframeLineIndices(undefined, 6))).toEqual(["0-1", "0-2", "1-2", "3-4", "3-5", "4-5"]);
    expect(pairs(wireframeLineIndices([0, 1, 2, 3, 4], 5))).toEqual(["0-1", "0-2", "1-2"]);
    expect(pairs(wireframeLineIndices([0, 0, 1], 2))).toEqual(["0-1"]);
    expect(wireframeLineIndices([], 0).length).toBe(0);
  });
});

describe("wireframe: the edge-line geometry", () => {
  it("shares the vertex streams of its source and draws lines", () => {
    const source = quad();
    const lines = wireframeGeometryFor(source)!;
    expect(lines.topology).toBe("lines");
    expect(lines.vertexBuffer).toBe(source.vertexBuffer);
    expect(pairs(lines.indexBuffer!.data)).toEqual(["0-1", "0-2", "0-3", "1-2", "2-3"]);
    expect(lines.bounds).toEqual(source.bounds);
    source.dispose();
  });

  it("is built once per source, so a steady frame builds nothing", () => {
    const source = quad();
    const before = wireframeGeometryBuildCount();
    const first = wireframeGeometryFor(source);
    for (let frame = 0; frame < 5; frame += 1) expect(wireframeGeometryFor(source)).toBe(first);
    expect(wireframeGeometryBuildCount() - before).toBe(1);
    source.dispose();
  });

  it("is rebuilt when the source gets a new index buffer, and released with the source", () => {
    const source = quad();
    const first = wireframeGeometryFor(source)!;
    source.indexBuffer = new IndexBuffer([0, 1, 2], 4);
    const second = wireframeGeometryFor(source)!;
    expect(second).not.toBe(first);
    expect(first.disposed).toBe(true);
    expect(pairs(second.indexBuffer!.data)).toEqual(["0-1", "0-2", "1-2"]);
    const vertices = source.vertexBuffer;
    source.dispose();
    expect(second.disposed).toBe(true);
    // The shared vertex stream went with the source, once.
    expect(vertices.disposed).toBe(true);
  });

  it("releasing the lines first leaves the source usable", () => {
    const source = quad(false);
    const lines = wireframeGeometryFor(source)!;
    lines.dispose();
    expect(source.disposed).toBe(false);
    expect(source.vertexBuffer.disposed).toBe(false);
    expect(wireframeGeometryFor(source)).not.toBe(lines);
    source.dispose();
  });

  it("has nothing to outline for lines, points or a disposed geometry", () => {
    const vertices = new VertexBuffer(VertexFormat.P3, 2);
    vertices.setAttribute(0, "position", [0, 0, 0]);
    vertices.setAttribute(1, "position", [1, 0, 0]);
    const segment = new Geometry(vertices, null, "lines");
    expect(wireframeGeometryFor(segment)).toBeUndefined();
    segment.dispose();
    const gone = quad();
    gone.dispose();
    expect(wireframeGeometryFor(gone)).toBeUndefined();
  });
});

describe("wireframe: the draw", () => {
  const plain = () => new Material({ name: "probe", shaderKey: "probe/wire", parameters: { u_baseColor: [1, 0, 0, 1] } });

  it("a material without the flag draws its own item", () => {
    const source = quad();
    const surface = plain();
    expect(materialDrawsWireframe(surface)).toBe(false);
    expect(wireframeRenderItem({ geometry: source, material: surface })).toBeUndefined();
    expect(surface.getParameter(MATERIAL_WIREFRAME_PARAM)).toBeUndefined();
    surface.dispose(); source.dispose();
  });

  it("a material with the flag draws the edge lines with the same material, and switches back", () => {
    const source = quad();
    const surface = plain();
    const item: RenderItem = { geometry: source, material: surface, label: "probe", drawRange: { start: 0, count: 3 }, shadowGeometry: source };
    expect(setMaterialWireframe(surface, true)).toBe(true);
    expect(setMaterialWireframe(surface, true)).toBe(false);
    const drawn = wireframeRenderItem(item)!;
    expect(drawn.geometry).toBe(wireframeGeometryFor(source));
    expect(drawn.geometry.topology).toBe("lines");
    expect(drawn.material).toBe(surface);
    expect(drawn.label).toBe("probe");
    // The triangle draw range and the shadow stand-in do not apply to the line list.
    expect(drawn.drawRange).toBeUndefined();
    expect(drawn.shadowGeometry).toBeUndefined();
    // The same item object is returned while nothing changed.
    expect(wireframeRenderItem(item)).toBe(drawn);
    setMaterialWireframe(surface, false);
    expect(wireframeRenderItem(item)).toBeUndefined();
    surface.dispose(); source.dispose();
  });

  it("a material instance follows its base material", () => {
    const source = quad();
    const surface = plain();
    const instance = new MaterialInstance(surface);
    setMaterialWireframe(surface, true);
    expect(materialDrawsWireframe(instance)).toBe(true);
    expect(wireframeRenderItem({ geometry: source, material: instance })?.geometry.topology).toBe("lines");
    surface.dispose(); source.dispose();
  });

  it("draws the lines without culling and without polygon offset, and keeps the rest of the state", () => {
    const state = { ...DEFAULT_RENDER_STATE, cullMode: "back" as const, depthCompareV2: "always" as const, polygonOffset: { factor: -1, units: -2 }, colorWrite: [true, false, true, true] as const };
    const lines = wireframeLineState(state);
    expect(lines.cullMode).toBe("none");
    expect(lines.polygonOffset).toBeUndefined();
    expect(lines).toMatchObject({ depthCompareV2: "always", colorWrite: [true, false, true, true], depthTest: true, depthWrite: true });
    expect(wireframeLineState(state)).toBe(lines);
  });
});

describe("wireframe: the spec flag", () => {
  const boxNode = (spec: AuraMaterialSpec): AuraPrimitiveNode => primitives.box({ name: "probe", material: spec }).toJSON() as AuraPrimitiveNode;
  const drawsWireframe = (spec: AuraMaterialSpec): boolean => {
    const built = createProductionPrimitiveMaterial(boxNode(spec));
    try { applyMaterialShadingFlags(built, spec); return materialDrawsWireframe(built); } finally { built.dispose(); }
  };
  const shader = { glsl: { fragment: "out vec4 outColor; void main() { outColor = vec4(1.0); }" } };
  const pixel = () => texture.data({ width: 1, height: 1, data: new Uint8Array([255, 255, 255, 255]) });
  const builders: Readonly<Record<string, (extra: Record<string, unknown>) => AuraMaterialSpec>> = {
    pbr: (extra) => material.pbr({ color: "#ff0000", ...extra }),
    "pbr (unlit)": (extra) => material.pbr({ color: "#ff0000", unlit: true, ...extra }),
    metal: (extra) => material.metal(extra),
    physical: (extra) => material.physical({ clearcoat: 1, ...extra }),
    custom: (extra) => material.custom({ ...shader, ...extra }),
    toon: (extra) => material.toon({ color: "#ffb347", ...extra }),
    matcap: (extra) => material.matcap({ map: pixel(), ...extra }),
    normal: (extra) => material.normal(extra),
    depth: (extra) => material.depth({ near: 0.1, far: 10, ...extra }),
    distance: (extra) => material.distance({ near: 0, far: 4, ...extra }),
    shadow: (extra) => material.shadow({ opacity: 0.5, ...extra }),
    strata: (extra) => material.strata({ bands: 4, ...extra }),
    caustics: (extra) => material.caustics({ strength: 1, ...extra }),
    lightBeam: (extra) => material.lightBeam({ intensity: 1, ...extra }),
    node: (extra) => material.node({ colorNode: tsl.vec3(1, 0, 0), ...extra }),
    basic: (extra) => material.basic({ color: "#ffffff", ...extra }),
    lambert: (extra) => material.lambert({ color: "#ffffff", ...extra }),
    phong: (extra) => material.phong({ color: "#ffffff", ...extra })
  };

  it.each(Object.keys(builders))("material.%s({ wireframe: true }) builds a material that is drawn as wireframe", (name) => {
    expect(drawsWireframe(builders[name]!({ wireframe: true })), `${name} with the flag`).toBe(true);
    expect(drawsWireframe(builders[name]!({})), `${name} without the flag`).toBe(false);
    expect(drawsWireframe(builders[name]!({ wireframe: false })), `${name} with the flag off`).toBe(false);
  });

  it("can be switched on a live material and off again", () => {
    const on = material.pbr({ color: "#ff0000", wireframe: true });
    const off = material.pbr({ color: "#ff0000" });
    const built = createProductionPrimitiveMaterial(boxNode(off));
    applyMaterialShadingFlags(built, off);
    expect(materialDrawsWireframe(built)).toBe(false);
    expect(applyMaterialShadingFlags(built, on)).toBe(true);
    expect(materialDrawsWireframe(built)).toBe(true);
    expect(applyMaterialShadingFlags(built, on)).toBe(false);
    applyMaterialShadingFlags(built, off);
    expect(materialDrawsWireframe(built)).toBe(false);
    built.dispose();
  });

  it("keeps a wireframe material apart from the solid one in the shared material pool", () => {
    expect(productionPrimitiveMaterialPoolKey(boxNode(material.pbr({ color: "#ff0000", wireframe: true }))))
      .not.toBe(productionPrimitiveMaterialPoolKey(boxNode(material.pbr({ color: "#ff0000" }))));
    expect(productionPrimitiveMaterialPoolKey(boxNode(material.pbr({ color: "#ff0000", unlit: true, wireframe: true }))))
      .not.toBe(productionPrimitiveMaterialPoolKey(boxNode(material.pbr({ color: "#ff0000", unlit: true }))));
  });

  it("is validated at the builder", () => {
    expect(() => material.custom({ ...shader, wireframe: "yes" as never })).toThrow(/wireframe must be a boolean/);
    expect(() => material.toon({ wireframe: 1 as never })).toThrow(/material\.toon.*wireframe must be a boolean/);
    expect(() => material.depth({ wireframe: "yes" as never })).toThrow(/material\.depth.*wireframe must be a boolean/);
  });

  it("imported models: an override turns it on for the materials it names, and off again", () => {
    const materials = [new Material({ name: "Shell", shaderKey: "probe/shell", parameters: { u_baseColorFactor: [1, 1, 1, 1] } }), new Material({ name: "Core", shaderKey: "probe/core", parameters: { u_baseColorFactor: [1, 1, 1, 1] } })];
    const snapshot = snapshotMaterials(materials);
    applyMaterialOverrides(snapshot, materials, lowerModelMaterialOverrides(undefined, [{ target: "Shell", wireframe: true }]));
    expect(materials.map((entry) => materialDrawsWireframe(entry))).toEqual([true, false]);
    applyMaterialOverrides(snapshot, materials, lowerModelMaterialOverrides(material.pbr({ wireframe: true }), [{ target: "Core", wireframe: false }]));
    expect(materials.map((entry) => materialDrawsWireframe(entry))).toEqual([true, false]);
    applyMaterialOverrides(snapshot, materials, []);
    expect(materials.map((entry) => materialDrawsWireframe(entry))).toEqual([false, false]);
    for (const entry of materials) entry.dispose();
  });
});
