import { describe, expect, it } from "vitest";
import { portThreeModule } from "../../../packages/aura3d-cli/src/migrate-three/portModule.js";
import { emitPort } from "../../../packages/aura3d-cli/src/migrate-three/ports.buffer.js";
import { Geometry } from "../../../packages/rendering/src/Geometry.js";

describe("typed vertex stream and canvas migration", () => {
  it("retains source storage until the attribute is packed", () => {
    const data = new Uint8Array([0, 127, 255]);
    const source = Geometry.attribute(data, 1, true);
    expect(source.data).toBe(data);
    data[1] = 64;
    const geometry = Geometry.triangle().setAttribute("heat", source);
    try {
      data[1] = 255;
      expect(geometry.getAttribute("heat")?.getX(1)).toBeCloseTo(64 / 255);
    } finally {
      geometry.dispose();
    }
    expect(() => Geometry.attribute([], 1)).toThrow(/positive multiple/);
    expect(() => Geometry.attribute(data, 2)).toThrow(/positive multiple/);
  });

  it("preserves explicit array conversion, normalization and default canvas sampling", () => {
    expect(emitPort("Uint16BufferAttribute", "new Uint8Array([255, 1]), 2, true"))
      .toBe("Geometry.attribute(new Uint16Array(new Uint8Array([255, 1])), 2, true)");
    expect(emitPort("CanvasTexture", "panel")).toBe('texture.canvas({ canvas: panel, colorSpace: "linear", flipY: true })');
  });

  it("rewrites standalone declarations once and preserves modules with unsupported consumers", () => {
    const source = `import { Uint16BufferAttribute as Attribute, CanvasTexture } from "three";
      export const stream = new Attribute([1, 2, 3], 1);
      export const map = new CanvasTexture(canvas);`;
    const result = portThreeModule(source);
    expect(result.rewrittenConstructs).toBe(2);
    expect(result.code).toContain('import { Geometry } from "@aura3d/engine/renderer"');
    expect(result.code).toContain('import { texture } from "@aura3d/engine"');
    expect(portThreeModule(result.code).code).toBe(result.code);
    const mutable = source + "\nstream.setX(0, 9);";
    const declined = portThreeModule(mutable);
    expect(declined.code).toBe(mutable);
    expect(declined.rows.some(row => row.mapping === "approximate")).toBe(true);
  });

  it.each([
    ["BufferGeometry", ""], ["BufferAttribute", "[1,2], 2"], ["BufferAttribute", "new Float64Array([1]), 1"],
    ["Float32BufferAttribute", "positions, 3"], ["Uint32BufferAttribute", "[], 1"],
    ["Uint16BufferAttribute", "[1, 2], 3"], ["Float32BufferAttribute", "[1e100], 1"],
    ["Float32BufferAttribute", "[1], 1, normalize"], ["Uint16BufferAttribute", "[1], 1, true, 1"],
    ["Uint16BufferAttribute", "[...values], 1"], ["Uint16BufferAttribute", "[f()], 1"],
    ["CanvasTexture", "canvas, mapping"], ["CanvasTexture", "getCanvas()"], ["CanvasTexture", "undefined"]
  ])("declines unverified %s(%s)", (name, args) => {
    expect(emitPort(name, args)).toBeNull();
  });
});
