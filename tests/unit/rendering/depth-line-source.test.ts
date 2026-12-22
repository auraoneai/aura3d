import { describe, expect, it } from "vitest";
import { createDefaultShaderLibrary, DEFAULT_SCREEN_SPACE_LINE_SHADER_NAME } from "../../../packages/rendering/src/ShaderLibrary";
import { createLeanCoreShaderLibrary } from "../../../packages/rendering/src/ShaderLibraryCore";
import { certifiedDefaultScreenLineSource, certifiedDepthLineSource } from "../../../packages/rendering/src/renderer/TrustedShaderLibrary";
import { registerPrd02DepthShader } from "../../../packages/rendering/src/shadows/Prd02DepthShaderLibrary";

describe("line source for shadow and prepass depth", () => {
  it("a shadow system's lean library specializes the factory line shader", () => {
    const full = createDefaultShaderLibrary();
    const shadow = createLeanCoreShaderLibrary();
    registerPrd02DepthShader(shadow);
    expect(certifiedDefaultScreenLineSource(shadow)).toBeUndefined();
    expect(certifiedDepthLineSource(shadow)).toEqual(certifiedDefaultScreenLineSource(full));
  });

  it("a library whose line shader the caller replaced is refused", () => {
    const library = createLeanCoreShaderLibrary();
    library.register({ name: DEFAULT_SCREEN_SPACE_LINE_SHADER_NAME, marker: "custom", vertex: "// custom\nvoid main(){}", fragment: "// custom\nvoid main(){}" });
    expect(certifiedDepthLineSource(library)).toBeUndefined();
  });
});
