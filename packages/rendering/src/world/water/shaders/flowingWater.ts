/** Linear flow and depth-traced reflection use identical world metres on both shader targets.
 * Positive velocity translates texture features forward, so the sample coordinate moves back.
 * At each wrapping phase its contribution is zero with a zero derivative. */
export function waterSampling(language: "glsl" | "wgsl"): string {
  const wg = language === "wgsl";
  const u = wg ? "aura." : "";
  const v2 = wg ? "vec2f" : "vec2";
  const v3 = wg ? "vec3f" : "vec3";
  const v4 = wg ? "vec4f" : "vec4";
  const scalar = wg ? "f32" : "float";
  const variable = (type: string) => wg ? "let" : type;
  const sample = (name: string, uv: string) => wg
    ? `textureSampleLevel(${name}Texture, ${name}Sampler, ${uv}, 0.0)` : `textureLod(${name}, ${uv}, 0.0)`;
  return `
${wg ? "fn a3dWaterFlow(xz: vec2f, time: f32) -> vec2f" : "vec2 a3dWaterFlow(vec2 xz, float time)"} {
  ${variable(v2)} uv = xz / ${u}u_detailSize;
  ${wg ? "var velocity" : "vec2 velocity"} = ${u}u_flow0;
  if (${u}u_flow1.x > 0.5) {
    velocity = (${sample("u_flowMap", "uv")}.rg * 2.0 - ${v2}(1.0)) * ${u}u_flow1.y;
  }
  ${variable(scalar)} phase = fract(time * 0.25);
  ${variable(scalar)} other = fract(phase + 0.5);
  ${variable(v2)} travel = velocity * (4.0 / ${u}u_detailSize);
  ${variable(v2)} a = ${sample("u_normal0", "uv - phase * travel")}.rg;
  ${variable(v2)} b = ${sample("u_normal1", "uv - other * travel")}.rg;
  ${variable(scalar)} weight = 0.5 - 0.5 * cos(6.28318530718 * phase);
  return mix(b, a, weight) * 2.0 - ${v2}(1.0);
}

${wg ? "fn a3dWaterTrace(origin: vec3f, dir: vec3f, fallback: vec3f) -> vec3f" : "vec3 a3dWaterTrace(vec3 origin, vec3 dir, vec3 fallback)"} {
  for (${wg ? "var" : "int"} stepIndex = 1; stepIndex <= 24; stepIndex++) {
    ${variable(scalar)} s = ${scalar}(stepIndex);
    ${variable(v4)} hit = ${v4}(origin + dir * (0.045 * s * s), 1.0);
    ${variable(v4)} clip = ${u}u_viewProjection * hit;
    if (clip.w <= 0.0001) { break; }
    ${variable(v2)} uv = clip.xy / clip.w * ${v2}(0.5, ${wg ? "-0.5" : "0.5"}) + ${v2}(0.5);
    if (min(uv.x, uv.y) <= 0.0 || max(uv.x, uv.y) >= 1.0) { break; }
    ${variable(scalar)} diff = dot(hit, ${u}u_viewDepth) - a3dWaterSceneLinearDepth(uv);
    if (diff >= 0.0 && diff < 0.05 + 0.09 * s) {
      ${variable(v2)} edge = min(uv, ${v2}(1.0) - uv);
      return mix(fallback, ${sample("u_sceneColor", "uv")}.rgb, smoothstep(0.0, 0.08, min(edge.x, edge.y)));
    }
  }
  return fallback;
}
`;
}
