import { normalizeGeometryAttributes, type AuraCustomGeometrySpec } from "../RootGeometry.js";
import type { UVAtlasDestination } from "./UVAtlas.js";

/** Plot the full index stream as a standalone SVG. UVs outside the unit square are highlighted and never wrapped. */
export function debugUVLayout(input: AuraCustomGeometrySpec, channel: UVAtlasDestination = "uvs"): string {
  if (input.topology && input.topology !== "triangles") throw new Error("UV layout requires triangles.");
  if (channel !== "uvs" && channel !== "uv1s") throw new Error("Unknown UV channel.");
  const data = normalizeGeometryAttributes(input);
  const uv = data[channel];
  if (!uv) throw new Error(`Missing UV channel ${channel}.`);
  const indices = data.indices?.length ? data.indices : Array.from({ length: data.vertexCount }, (_, i) => i);
  if (indices.length % 3) throw new Error("Incomplete UV triangle.");
  const vertices = new Set<number>(indices);
  let minU = 0, minV = 0, maxU = 1, maxV = 1;
  for (const i of vertices) {
    const u = uv[i * 2]!, v = uv[i * 2 + 1]!;
    minU = Math.min(minU, u); minV = Math.min(minV, v);
    maxU = Math.max(maxU, u); maxV = Math.max(maxV, v);
  }
  const scale = 640 / Math.max(maxU - minU, maxV - minV);
  const x = (i: number) => 40 + (uv[i * 2]! - minU) * scale;
  const y = (i: number) => 40 + (maxV - uv[i * 2 + 1]!) * scale;
  const plot = [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 760 720" font-family="monospace" font-size="13"><title>${channel}</title>`,
    '<rect width="100%" height="100%" fill="#fff"/>',
    `<rect x="${40 - minU * scale}" y="${40 + (maxV - 1) * scale}" width="${scale}" height="${scale}" fill="#eff6ff" stroke="#65758b"/>`
  ];
  for (let i = 0; i < indices.length; i += 3) {
    const ids = [indices[i]!, indices[i + 1]!, indices[i + 2]!];
    const cx = ids.reduce((sum, id) => sum + x(id), 0) / 3;
    const cy = ids.reduce((sum, id) => sum + y(id), 0) / 3;
    plot.push(`<polygon data-face="${i / 3}" points="${ids.map(id => x(id) + "," + y(id)).join(" ")}" fill="none" stroke="#1761aa"/>`,
      `<text x="${cx}" y="${cy}" text-anchor="middle" fill="#15447b">f${i / 3}</text>`);
  }
  for (const i of vertices) {
    const u = uv[i * 2]!, v = uv[i * 2 + 1]!;
    const color = u < 0 || v < 0 || u > 1 || v > 1 ? "#c43200" : "#151c27";
    plot.push(`<g data-vertex="${i}" fill="${color}"><title>${u}, ${v}</title><circle cx="${x(i)}" cy="${y(i)}" r="3"/><text x="${x(i) + 4}" y="${y(i) - 5}">v${i}</text></g>`);
  }
  return plot.join("") + "</svg>";
}
