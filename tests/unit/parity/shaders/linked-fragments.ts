export const linkedLibrary = `uniform float amplitude;
float pulse(float t) {
  float value = sin(t);
  value *= amplitude;
  return value;
}`;

export const linkedFragment = `uniform float amplitude;
void main() {
  vec2 uv = v_uv.st;
  gl_FragColor = vec4(uv, gl_FrontFacing ? pulse(u_time) : gl_FragCoord.z, 1.);
  gl_FragColor *= amplitude;
}`;

export const duplicateUniform = "uniform float amplitude;\nuniform float amplitude;";
export const conflictingUniform = "\nuniform vec3 amplitude;";
