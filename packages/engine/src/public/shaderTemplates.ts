import { createDefaultShaderLibrary, type ShaderLibrary } from "@aura3d/rendering";
import { createCustomShaderMaterial } from "../agent-api/compiler/customMaterial.js";
import { basicMaterial, classicToonMaterial, lambertMaterial, phongMaterial } from "../agent-api/nodes/material.classic.js";

/** Extend the renderer's built-in index with the actual default classic material programs.
 * Use the returned library with RendererOptions.shaderLibrary. Each descriptor's name is the
 * material key used for draws. Its family stays stable across changes to compiled keys. */
export function createShaderTemplateLibrary(): ShaderLibrary {
  const library = createDefaultShaderLibrary();
  for (const [family, build] of Object.entries({
    basic: basicMaterial, lambert: lambertMaterial, phong: phongMaterial, toon: classicToonMaterial
  })) {
    const material = createCustomShaderMaterial(build().custom!);
    try {
      library.register({ ...library.get(material.shaderKey), family: `classic/${family}` });
    } finally {
      material.dispose();
    }
  }
  return library;
}
