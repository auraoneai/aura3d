export function deriveUnlitMultiviewVertex(vertex: string): string {
  // Right VP × inverse(left VP) maps the original clip position into eye 1.
  return vertex
    .replace("#version 300 es", "#version 300 es\n#extension GL_OVR_multiview2 : require")
    .replace("void main() {", "layout(num_views = 2) in;\nuniform mat4 u_xrRightFromLeft;\nvoid xrVertex() {")
    + "\nvoid main() { xrVertex(); if (gl_ViewID_OVR == 1u) gl_Position = u_xrRightFromLeft * gl_Position; }";
}
