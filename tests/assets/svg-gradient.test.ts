import { describe, expect, it } from "vitest";
import { GLTFLoader } from "../../packages/assets/src/GLTFLoader";
import { createSVGFillGeometry, createSVGGLTFAsset, createSVGStrokeGeometry, parseSVG, type SVGMesh } from "../../packages/assets/src/loaders/VectorFormatLoaders";

function covers(mesh: SVGMesh, x: number, y: number): boolean {
  for (let i = 0; i < mesh.indices.length; i += 3) {
    const edges = [0, 1, 2].map(k => {
      const a = mesh.indices[i + k]! * 3, b = mesh.indices[i + (k + 1) % 3]! * 3;
      const p = mesh.positions;
      return (p[b]! - p[a]!) * (y - p[a + 1]!) - (p[b + 1]! - p[a + 1]!) * (x - p[a]!);
    });
    if (edges.every(n => n >= -1e-6) || edges.every(n => n <= 1e-6)) return true;
  }
  return false;
}

describe("SVG local references and paints", () => {
  it("preserves a transformed symbol's hole, stroke joins and projected gradient colors", async () => {
    const asset = parseSVG(`<svg>
      <use href="#ring" x="3" y="4" width="20" height="20" transform="translate(30,5) rotate(90)" fill="url(#ramp)" stroke="url(#base)" filter="url(#blur)"/>
      <defs>
        <symbol id="ring" viewBox="0 0 10 10">
          <path fill-rule="evenodd" d="M0 0H10V10H0Z M3 3H7V7H3Z"/>
        </symbol>
        <linearGradient id="ramp" xlink:href="#base" gradientTransform="translate(1 0) scale(-1 1)"/>
        <linearGradient id="base">
          <stop offset="0%" stop-color="red"/>
          <stop offset="50%" style="stop-color:#0f0;stop-opacity:50%"/>
          <stop offset="1" stop-color="blue"/>
        </linearGradient>
      </defs>
    </svg>`);
    expect(asset.shapes).toHaveLength(1);
    expect(asset.diagnostics.map(d => d.code)).toEqual(["SVG_EFFECT_UNSUPPORTED"]);
    const shape = asset.shapes[0]!;
    expect(shape.fillPaint?.stops[1]).toEqual({ offset: 0.5, color: [0, 1, 0, 0.5] });
    expect(shape.strokePaint?.id).toBe("base");
    const fill = createSVGFillGeometry(shape), stroke = createSVGStrokeGeometry(shape);
    expect(covers(fill, 16, 18)).toBe(false);
    expect(covers(fill, 9, 18)).toBe(true);
    for (let i = 0; i <= 80; i++) {
      for (const offset of [-0.75, 0.75]) {
        expect(covers(stroke, 6 + i / 4, 8 + offset)).toBe(true);
        expect(covers(stroke, 26 + offset, 8 + i / 4)).toBe(true);
      }
    }
    expect(covers(stroke, 26.2, 7.8)).toBe(true);
    const gltf = await createSVGGLTFAsset(asset);
    try {
      const mesh = gltf.meshes[0]!;
      expect(gltf.meshes).toHaveLength(2);
      for (const [y, expected] of [[-8, [0, 0, 1, 1]], [-18, [0, 1, 0, 0.5]], [-28, [1, 0, 0, 1]]] as const) {
        const index = mesh.positions.findIndex(p => Math.abs(p[1] - y) < 1e-6);
        expect(index).toBeGreaterThanOrEqual(0);
        expected.forEach((value, channel) => expect(Math.abs(mesh.colors[index]![channel]! - value)).toBeLessThanOrEqual(2 / 255));
      }
    } finally { new GLTFLoader().dispose(gltf); }
  });

  it("samples a radial gradient inside a reused rectangle in user coordinates", async () => {
    const asset = parseSVG(`<svg width="10" height="10">
      <defs><rect id="box" width="10" height="10"/>
      <radialGradient id="g" gradientUnits="userSpaceOnUse"><stop stop-color="white"/><stop offset="1" stop-color="black"/></radialGradient></defs>
      <use href="#box" fill="url(#g)"/><use href="#box" x="15" fill="red"/></svg>`);
    expect(asset.shapes.map(s => s.style.fill)).toEqual(["url(#g)", "red"]);
    const gltf = await createSVGGLTFAsset(asset);
    try {
      const mesh = gltf.meshes[0]!;
      const center = mesh.positions.findIndex(([x, y]) => x === 5 && y === -5);
      expect(mesh.colors[center]).toEqual([1, 1, 1, 1]);
    } finally { new GLTFLoader().dispose(gltf); }
  });

  it("rejects external, cyclic and over-budget reference expansion", () => {
    expect(() => parseSVG('<svg><use href="remote.svg#x"/></svg>')).toThrow(/INVALID_REFERENCE/);
    expect(() => parseSVG('<svg><use href="#x" id="x"/></svg>')).toThrow(/CYCLIC_REFERENCE/);
    expect(() => parseSVG('<svg><linearGradient id="x" href="#x"/><circle r="1" fill="url(#x)"/></svg>')).toThrow(/CYCLIC_REFERENCE/);
    expect(() => parseSVG('<svg><g id="x"><circle r="1"/></g><use href="#x"/></svg>', { maxElements: 4 })).toThrow(/ELEMENT_LIMIT/);
  });
});

describe("SVG nested viewports", () => {
  it("projects percentage offsets in parent user space and keeps sibling transforms independent", () => {
    const asset = parseSVG(`<svg width="200" height="100" viewBox="0 0 100 50">
      <svg x="10%" y="20%" width="50%" height="50%" viewBox="1 2 10 5" overflow="visible">
        <rect x="1" y="2" width="10" height="5"/>
      </svg>
      <rect width="2" height="2"/>
    </svg>`);
    expect(asset.diagnostics).toEqual([]);
    expect(asset.shapes.map(shape => shape.transform)).toEqual([[10,0,0,10,10,0], [2,0,0,2,0,0]]);
    const mesh = createSVGFillGeometry(asset.shapes[0]!);
    expect(covers(mesh, 21, 21)).toBe(true);
    expect(covers(mesh, 19, 19)).toBe(false);
  });

  it("defaults nested size to parent, reports clipping limits and validates degenerate viewports", () => {
    const asset = parseSVG(`<svg width="40" height="20">
      <svg viewBox="0 0 10 10"><circle r="1"/></svg>
      <svg width="0%"><circle r="2"/></svg>
    </svg>`);
    expect(asset.shapes.map(shape => shape.transform)).toEqual([[2,0,0,2,10,0]]);
    expect(asset.diagnostics.map(d => d.code)).toEqual(["SVG_VIEWPORT_CLIP_UNSUPPORTED"]);
    expect(() => parseSVG('<svg><svg height="-2%"/></svg>')).toThrow(/negative viewport/);
    expect(() => parseSVG('<svg><svg x="1e999%"/></svg>')).toThrow(/finite/);
  });
});
