export const simulationVertex = `#version 300 es
void main() {
  vec2 pos = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  gl_Position = vec4(pos * 2.0 - 1.0, 0.0, 1.0);
}`;

export function simulationFragment(dependencies: readonly string[], expression: string): string {
  return `#version 300 es
precision highp float;
precision highp int;
${dependencies.map(dep => `uniform highp sampler2D ${dep};`).join("\n")}
out vec4 resultField;
void main() {
  ivec2 cell = ivec2(gl_FragCoord.xy);
  resultField = ${expression};
}`;
}
