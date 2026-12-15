export function multiviewUnlitVertex(source: string): string {
  return source
    .replace("#version 300 es", "#version 300 es\n#extension GL_OVR_multiview2 : require")
    .replace("void main() {", "layout(num_views = 2) in;\nuniform mat4 u_xrRightVP;\nvoid main() {")
    .replace("gl_Position = u_viewProjection * a3dWorld;",
      "gl_Position = (gl_ViewID_OVR == 0u ? u_viewProjection : u_xrRightVP) * a3dWorld;");
}
