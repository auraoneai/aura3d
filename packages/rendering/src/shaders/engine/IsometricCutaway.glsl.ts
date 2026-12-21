/**
 * Standalone GLSL ES 3.00 wrapper for the isometric cutaway material stages (`createIsometricCutawayShaderSpec`
 * in `@aura3d/engine`, agent-api/camera/IsometricCutaway.ts): adds the version, precision, built-in transform
 * uniforms and one declaration per authored uniform.
 */
export type CutawayGlslUniformType = "f32" | "i32" | "u32" | "bool" | "vec2" | "vec3" | "vec4";

function uniformTypeToGlsl(type: CutawayGlslUniformType): string {
  switch (type) {
    case "f32": return "float";
    case "i32": return "int";
    case "u32": return "uint";
    case "bool": return "bool";
    case "vec2": return "vec2";
    case "vec3": return "vec3";
    case "vec4": return "vec4";
  }
}

export function wrapCutawayStandaloneGlsl(
  glsl: { readonly vertex: string; readonly fragment: string },
  uniforms: Readonly<Record<string, { readonly type: CutawayGlslUniformType }>>
): { readonly vertex: string; readonly fragment: string } {
  const decls = Object.entries(uniforms)
    .map(([name, u]) => `uniform ${uniformTypeToGlsl(u.type)} ${name};`)
    .join("\n");
  return Object.freeze({
    vertex: `#version 300 es
precision highp float;
precision highp int;
in vec3 position;
in vec3 normal;
in vec2 uv;
uniform mat4 modelMatrix;
uniform mat4 viewMatrix;
uniform mat4 projectionMatrix;
uniform mat3 normalMatrix;
uniform vec3 cameraPosition;
uniform float uTime;
${decls}
${glsl.vertex}`,
    fragment: `#version 300 es
precision highp float;
precision highp int;
uniform mat4 modelMatrix;
uniform mat4 viewMatrix;
uniform mat4 projectionMatrix;
uniform mat3 normalMatrix;
uniform vec3 cameraPosition;
uniform float uTime;
${decls}
${glsl.fragment}`
  });
}
