import { Geometry, IndexBuffer, VertexBuffer } from "@aura3d/rendering";

/** Four identical centers per point. Vertex ID selects the corner in clip space.
 * Preserve the source layout, including normalized byte colors on streams. */
export function pointQuads(source: Geometry, count: number, previous?: Geometry): Geometry {
  const input = source.vertexBuffer;
  const vertices = previous?.vertexBuffer ?? new VertexBuffer(input.format, input.vertexCount * 4);
  for (let i = 0; i < count; i++) {
    const position = input.getAttribute(i, "position");
    const color = input.format.hasAttribute("color") ? input.getAttribute(i, "color") : undefined;
    for (let corner = 0; corner < 4; corner++) {
      vertices.setAttribute(i * 4 + corner, "position", position);
      if (color) vertices.setAttribute(i * 4 + corner, "color", color);
    }
  }
  if (previous) return previous;
  const indices = new Uint32Array(input.vertexCount * 6);
  for (let i = 0; i < input.vertexCount; i++) {
    const j = i * 4;
    indices.set([j,j+1,j+2,j,j+2,j+3], i * 6);
  }
  return new Geometry(vertices, new IndexBuffer(indices, vertices.vertexCount));
}
