/** x = UV/reflection/refraction, y = equirectangular/cube atlas, z = yaw, w = relative IOR.
 * Linear columns are deltas from identity so an unset uniform preserves existing materials. */
export const TEXTURE_MAPPING_GLSL = `
uniform vec4 u_baseColorMapping;
uniform vec4 u_baseColorLinear;
vec2 a3dMappedUv(vec2 uv, vec3 incident, vec3 normal) {
  vec4 m = u_baseColorMapping;
  if (m.x > 0.5 && dot(normal,normal) > 0.0 && dot(incident,incident) > 0.0) {
    vec3 i = normalize(incident), n = normalize(normal);
    vec3 d = m.x < 1.5 ? reflect(i,n) : refract(i,n,m.w);
    if (dot(d,d) < 1e-8) d = reflect(i,n);
    float c = cos(m.z), s = sin(m.z);
    d = normalize(vec3(c*d.x+s*d.z, d.y, c*d.z-s*d.x));
    if (m.y < 0.5) {
      float longitude = dot(d.xz,d.xz) < 1e-12 ? 0.0 : atan(d.z,d.x);
      uv = vec2(longitude*0.15915494309, asin(clamp(d.y,-1.0,1.0))*0.31830988618)+0.5;
    } else {
      vec3 a = abs(d);
      float major = max(a.x,max(a.y,a.z));
      float axis = major == a.x ? 0.0 : (major == a.y ? 1.0 : 2.0);
      float side = sign(axis == 0.0 ? d.x : (axis == 1.0 ? d.y : d.z));
      vec2 face = axis == 0.0 ? vec2(-side*d.z,-d.y) : (axis == 1.0 ? vec2(d.x,side*d.z) : vec2(side*d.x,-d.y));
      uv = (vec2(axis, side < 0.0 ? 1.0 : 0.0) + 0.5 + 0.5*face/major) / vec2(3.0,2.0);
    }
  }
  return uv + mat2(u_baseColorLinear.xy,u_baseColorLinear.zw)*uv;
}`;

export const TEXTURE_MAPPING_WGSL = `
fn mappedUv(inputUv: vec2f, incident: vec3f, normal: vec3f) -> vec2f {
  var uv = inputUv;
  let m = material.baseMapping;
  if (m.x > 0.5 && dot(normal,normal) > 0.0 && dot(incident,incident) > 0.0) {
    let i = normalize(incident); let n = normalize(normal);
    var d = reflect(i,n);
    if (m.x > 1.5) {
      let transmitted = refract(i,n,m.w);
      if (dot(transmitted,transmitted) >= 1e-8) { d = transmitted; }
    }
    let c = cos(m.z); let s = sin(m.z);
    d = normalize(vec3f(c*d.x+s*d.z,d.y,c*d.z-s*d.x));
    if (m.y < 0.5) {
      var longitude = 0.0;
      if (dot(d.xz,d.xz) >= 1e-12) { longitude = atan2(d.z,d.x); }
      uv = vec2f(longitude*0.15915494309,asin(clamp(d.y,-1.0,1.0))*0.31830988618)+vec2f(0.5);
    } else {
      let a = abs(d);
      let major = max(a.x,max(a.y,a.z));
      let axis = select(select(2.0,1.0,major == a.y),0.0,major == a.x);
      let side = sign(select(select(d.z,d.y,axis == 1.0),d.x,axis == 0.0));
      let face = select(select(vec2f(side*d.x,-d.y),vec2f(d.x,side*d.z),axis == 1.0),vec2f(-side*d.z,-d.y),axis == 0.0);
      uv = (vec2f(axis,select(0.0,1.0,side < 0.0))+vec2f(0.5)+0.5*face/major)/vec2f(3.0,2.0);
    }
  }
  return uv + mat2x2f(material.baseLinear.xy,material.baseLinear.zw)*uv;
}`;

// Derivative normals permit projection on unlit surfaces without requiring a normal attribute.
// WebGPU fragment y points down, so reverse the cross product relative to GL.
export function mappedBaseUv(uv: string, lit: boolean): string {
  const normal = lit ? "geometryNormal" : "cross(dFdx(v_worldPosition), dFdy(v_worldPosition))";
  return `a3dMappedUv(${uv}, v_worldPosition - u_cameraPositionNear.xyz, ${normal})`;
}

export function unlitMappedBaseUv(uv: string): string {
  return `mappedUv(${uv}, input.world - frame.cameraPositionNear.xyz, cross(dpdy(input.world), dpdx(input.world)))`;
}

export const LEGACY_GLOSS_UNIFORM = "uniform float u_specularGlossinessMap;";
export const LEGACY_GLOSS_SAMPLE = `
  vec4 specularColorTexel = texture(u_specularColorTexture, a3dTexturedPbrWrapUv(specularColorUv, u_specularColorTextureWrap));
  specularColor *= mix(vec3(1.0), a3dTexturedPbrDecodeSrgb(specularColorTexel.rgb), step(0.5, u_specularColorTextureEnabled));
  if (u_specularGlossinessMap > 0.5 && u_specularColorTextureEnabled > 0.5) {
    roughness = 1.0 - (1.0 - u_roughness) * specularColorTexel.a;
  }`;
