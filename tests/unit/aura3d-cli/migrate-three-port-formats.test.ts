import { afterEach, describe, expect, it, vi } from "vitest";
import { MigratedLoadingManager } from "../../../packages/assets/src/MigrationLoaders";
import { MigratedPLYLoader, MigratedSTLLoader } from "../../../packages/assets/src/MigrationMeshLoaders";
import { emitPort, supportsFormatMember } from "../../../packages/aura3d-cli/src/migrate-three/ports.formats";

afterEach(() => vi.unstubAllGlobals());

describe("migration of PLY and STL data readers", () => {
  it("rejects unverified constructor forms and custom property mapping", () => {
    expect(emitPort("PLYLoader", "state.manager")).toBe("new MigratedPLYLoader(state.manager)");
    expect(emitPort("PLYLoader", "state.manager, extra")).toBeNull();
    expect(emitPort("STLLoader.load", "")).toBeNull();
    expect(emitPort("FBXLoader", "")).toBeNull();
    expect(supportsFormatMember("PLYLoader", "setCustomPropertyNameMapping")).toBe(false);
    expect(supportsFormatMember("PLYLoader", "setPropertyNameMapping")).toBe(false);
    expect(supportsFormatMember("STLLoader", "loadAsync")).toBe(true);
    expect(supportsFormatMember("STLLoader", "parse")).toBe(true);
  });

  it("fails explicitly for face attributes requiring vertex expansion", () => {
    expect(() => new MigratedPLYLoader().parse(`ply
format ascii 1.0
element vertex 3
property float x
property float y
property float z
element face 1
property list uchar int vertex_indices
property list uchar float texcoord
end_header
0 0 0
0 1 0
1 0 0
3 0 1 2 6 0 0 0 1 1 0
`)).toThrow(/use parsePLY for face attributes/);
  });

  it("preserves the original zero normal separately from the render normal", () => {
    const mesh = new MigratedSTLLoader().parse(`solid sample
facet normal 0 0 0
outer loop
vertex 0 0 0
vertex 1 0 0
vertex 0 1 0
endloop
endfacet
endsolid sample`);
    expect(mesh.getAttribute("normal")?.getZ(0)).toBe(0);
    expect(mesh.native.normals?.[2]).toBe(1);
    expect(mesh.userData.groupNames).toEqual(["sample"]);
  });

  it("rejects parse failures and balances the manager once", async () => {
    const fetch = vi.fn(async () => new Response("broken"));
    vi.stubGlobal("fetch", fetch);
    const error = vi.fn();
    const progress = vi.fn();
    const manager = new MigratedLoadingManager(undefined, progress, error);
    const loader = new MigratedSTLLoader(manager).setPath("https://fixture.invalid/");
    await expect(loader.loadAsync("broken.stl")).rejects.toThrow(/STL/);
    expect(error).toHaveBeenCalledExactlyOnceWith("https://fixture.invalid/broken.stl");
    expect(progress).toHaveBeenCalledExactlyOnceWith("https://fixture.invalid/broken.stl", 1, 1);
  });
});
