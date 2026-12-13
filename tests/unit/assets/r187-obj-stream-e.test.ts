import { describe, expect, it, vi } from "vitest";
import { LoadContext } from "../../../packages/assets/src/LoadContext";
import { OBJLoader } from "../../../packages/assets/src/OBJLoader";
import { exportOBJ } from "../../../packages/assets/src/exporters/OBJExporter";

describe("R187-501 OBJ instances", () => {
  it("reopens rotated copies with distinct tinted MTL entries and a shared image sidecar", async () => {
    const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aF1sAAAAASUVORK5CYII=", "base64");
    const result = exportOBJ({
      roots: [0],
      nodes: [{ name: "flag", mesh: 0, translation: [1, 2, 0], instances: {
        transforms: [
          0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1, 0, 5, 0, 0, 1,
          0, -1, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0, 0, 7, 0, 1
        ],
        colors: [1, 0, 0, 1, 0, 1, 0, 0.5]
      } }],
      meshes: [{ primitives: [{ material: 0, attributes: {
        POSITION: { itemSize: 3, values: [0, 0, 0, 3, 0, 0, 0, 6, 0] },
        TEXCOORD_0: { itemSize: 2, values: [0, 0, 1, 0, 0, 1] }
      } }] }],
      materials: [{ name: "paint", baseColor: [0.5, 0.75, 1, 1], baseColorTexture: "flag.png" }],
      dependencies: [{ name: "flag.png", data: Uint8Array.from(png) }]
    });
    if (!(result.data instanceof Uint8Array)) throw new Error("expected OBJ bytes");
    const obj = new TextDecoder().decode(result.data);
    expect(obj.match(/^o .+$/gm)).toEqual(["o flag_0", "o flag_1"]);
    expect(result.dependencies.map(d => d.name)).toEqual(["materials.mtl", "flag.png"]);
    expect(result.warnings.some(w => w.path === "nodes[0].instances")).toBe(false);
    const files = new Map<string, Blob | Uint8Array>([["flag.obj", result.data], ...result.dependencies.map(d => [d.name, d.data] as const)]);
    const nativeFetch = globalThis.fetch;
    const fetchFixture = vi.fn((url: string | URL | Request, init?: RequestInit) => {
      const href = url instanceof Request ? url.url : String(url);
      if (href.startsWith("data:")) return nativeFetch(url, init);
      const data = files.get(new URL(href).pathname.slice(1));
      return Promise.resolve(data ? new Response(data instanceof Uint8Array ? Uint8Array.from(data) : data) : new Response(null, { status: 404 }));
    });
    vi.stubGlobal("fetch", fetchFixture);
    const loader = new OBJLoader();
    try {
      const asset = await loader.load({ url: "https://fixture.invalid/flag.obj", type: "obj" }, new LoadContext());
      try {
        expect(asset.meshes).toHaveLength(2);
        for (const [index, mesh] of asset.meshes.entries()) {
          const positions = mesh.indices?.map(vertex => mesh.positions[vertex]!) ?? mesh.positions;
          expect(positions).toHaveLength(3);
          const centroid = [0, 1, 2].map(axis => positions.reduce((sum, p) => sum + p[axis]!, 0) / positions.length);
          expect(centroid).toEqual(index === 0 ? [4, 3, 0] : [3, 8, 0]);
          const material = asset.materials.find(value => value.name === mesh.material)!;
          expect(material.sourceName ?? material.name).toBe(`paint_tint_${index + 1}`);
          expect(material.baseColorFactor).toEqual(index === 0 ? [0.5, 0, 0, 1] : [0, 0.75, 0, 0.5]);
          expect(material.baseColorTexture).toBeDefined();
        }
        expect(fetchFixture.mock.calls.filter(([url]) => String(url).endsWith("/flag.png"))).toHaveLength(1);
      } finally { loader.dispose(asset); }
    } finally { vi.unstubAllGlobals(); }
  });
});
