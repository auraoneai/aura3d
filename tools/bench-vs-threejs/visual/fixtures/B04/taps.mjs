// Visual runs only. The replay samples the linked forward programs with
// their live receiver uniforms, shadow textures, instance data and wind.
// Mode zero is the unmodified display path. Depth and ID passes are skipped.
const main = /void\s+main\s*\(\s*(?:void)?\s*\)\s*\{/;
const mode = "uniform highp int b04Mode;\n";
const before = (src, declaration) => src.replace(main, declaration + "\n$&");

export function vertexTap(src, aura) {
  const marker = aura ? /v_worldPosition\s*=\s*a3dWorld.xyz;/ : /vViewPosition\s*=\s*-\s*mvPosition.xyz;/;
  if (!marker.test(src)) return src;
  const origin = aura ? "(u_modelMatrix * instanceMatrix[3]).xyz" : "(modelMatrix * instanceMatrix[3]).xyz";
  const position = aura ? "a_position" : "position";
  const world = aura ? "a3dWorld.xyz" : "(modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xyz";
  return before(src, mode + "flat out highp vec3 b04Data; highp vec4 b04Pixel;").replace(main, "void b04Vertex() {").replace(marker, `$&
  b04Data = vec3(0.);
  ${aura ? "" : "#ifdef USE_INSTANCING"}
  if (b04Mode == 2) b04Data = ${origin};
  if (b04Mode == 4 || b04Mode == 5) {
    b04Data = b04Mode == 4 ? ${world} : ${origin};
    vec2 pixel = vec2(gl_InstanceID % 512, gl_InstanceID / 512);
    b04Pixel = length(${position}) < 0.000001
      ? vec4((pixel + 0.5) / vec2(256., 128.) - 1., 0., 1.) : vec4(2.,2.,2.,1.);
  }
  ${aura ? "" : "#endif"}
  `) + `
void main() {
  b04Vertex();
  if (b04Mode == 4 || b04Mode == 5) { gl_PointSize = 1.; gl_Position = b04Pixel; }
}
`;
}

function controlShadow(i) {
  const s = "directionalLightShadows[" + i + "]";
  return `getShadow(directionalShadowMap[${i}], ${s}.shadowMapSize, ${s}.shadowIntensity,
    ${s}.shadowBias, ${s}.shadowRadius, vDirectionalShadowCoord[${i}])`;
}

export function fragmentTap(src, aura) {
  let fog;
  if (aura) {
    if (!src.includes("float a3dFogFactor(") || !src.includes("out vec4 outColor;") ||
        !/#[ \t]*define\s+FOG_EXP2\b/.test(src) || src.includes("uniform vec4 u_sceneId;")) return src;
    fog = "1.0 - a3dFogFactor(b04Depth, 0.0)";
    const call = /float visibility = (a3dForwardLightShadow(?:Pcss)?\(kind, castsShadow, world, normal, direction\));/;
    if (call.test(src)) {
      src = src.replace("float a3dCascadeVisibility(", "highp vec2 b04Visibility = vec2(-1.);\n" + mode + "float a3dCascadeVisibility(")
        .replace(call, `$&
          if (b04Mode == 1) {
            a3dSplit = 0; b04Visibility.x = $1;
            a3dSplit = 1; b04Visibility.y = $1;
            return visibility;
          }`);
    } else src = before(src, mode + "highp vec2 b04Visibility = vec2(-1.);");
  } else {
    if (!/#define\s+USE_CSM\b/.test(src) || !/#define\s+FOG_EXP2\b/.test(src)) return src;
    const factor = src.match(/float\s+fogFactor\s*=\s*([^;]*\bexp\s*\([^;]*);/);
    if (!factor) throw new Error("B04 missing control fog kernel");
    fog = "1.0 - (" + factor[1].replaceAll("vFogDepth", "b04Depth") + ")";
    src = before(src, mode + "highp vec2 b04Visibility = vec2(-1.);");
  }
  const output = aura ? "outColor" : "gl_FragColor";
  return before(src, "flat in highp vec3 b04Data; uniform highp float b04DepthStep;").replace(main, "void b04Display() {") + `
void main() {
  if (b04Mode >= 4) { ${output} = vec4(b04Data, 1.); return; }
  b04Display();
  if (b04Mode == 1) {
    ${aura ? "" : "b04Visibility = vec2(" + controlShadow(0) + "," + controlShadow(1) + ");"}
    float b04Depth = float(int(gl_FragCoord.x) % 5) * b04DepthStep;
    ${output} = vec4(b04Visibility, ${fog}, 1.);
  }
  if (b04Mode == 2) ${output} = vec4(b04Data, 2.);
  if (b04Mode == 3) ${output} = vec4(0.,0.,0.,3.);
}
`;
}
