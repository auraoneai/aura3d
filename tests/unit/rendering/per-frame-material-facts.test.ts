import { describe, expect, it, vi } from "vitest";
import { lobeTexturePackPlan } from "../../../packages/rendering/src/materials/LobeTexturePack";
import { customDepthIsDefaultOpaque, customForwardDiscards } from "../../../packages/rendering/src/shadows/CustomAlphaDepth";
import { registerGlobalShaderSource, unregisterGlobalShaderSource } from "../../../packages/rendering/src/ShaderLibraryCore";
import { PBRMaterial } from "../../../packages/rendering/src/PBRMaterial";
import { Texture } from "../../../packages/rendering/src/Texture";
import { TexturedPBRMaterial } from "../../../packages/rendering/src/TexturedPBRMaterial";

/** Facts asked for every material or caster of every frame are read once, not recomputed from parameters or shader text. */
describe("per-frame material facts", () => {
  it("a material whose textures fit the unit budget is not read slot by slot for lobe packing", () => {
    const plain = new PBRMaterial({});
    const plainRead = vi.spyOn(plain, "getParameter");
    expect(lobeTexturePackPlan(plain)).toBeUndefined();
    expect(plainRead).not.toHaveBeenCalled();
    // A textured material binds a placeholder to every slot: only the enabled one's texture is read.
    const textured = new TexturedPBRMaterial({ baseColorTexture: new Texture({ width: 1, height: 1, data: new Uint8Array([255, 255, 255, 255]) }) });
    const read = vi.spyOn(textured, "getParameter");
    expect(lobeTexturePackPlan(textured)).toBeUndefined();
    const textures = read.mock.calls.map(([name]) => name).filter((name) => name.endsWith("Texture"));
    expect(textures).toContain("u_baseColorTexture");
    expect(textures).not.toContain("u_clearcoatTexture");
    plain.dispose(); textured.dispose();
  });

  it("the shader text of a custom caster is scanned once per registered pair", () => {
    let reads = 0;
    const pair = (name: string, text: string) => ({ name, marker: name, vertex: "void main() {}", get fragment() { reads += 1; return text; } });
    const opaque = "a3dDepthColor = vec4(vec3(gl_FragCoord.z), 1.0);";
    const names = ["test/facts-cutout", "test/facts-solid", "test/facts-depth", "test/facts-depth-cutout"];
    [`void main() { if (a < 0.5) discard; }`, "void main() { float discarded = 1.0; }", opaque, `if (a) discard; ${opaque}`]
      .forEach((text, i) => registerGlobalShaderSource(pair(names[i]!, text)));
    try {
      const ask = () => [customForwardDiscards(names[0]!), customForwardDiscards(names[1]!), customDepthIsDefaultOpaque(names[2]!), customDepthIsDefaultOpaque(names[3]!), customForwardDiscards("test/facts-missing")];
      expect(ask()).toEqual([true, false, true, false, false]);
      const first = reads;
      expect(ask()).toEqual([true, false, true, false, false]);
      expect(reads).toBe(first);
    } finally { for (const name of names) unregisterGlobalShaderSource(name); }
  });
});
