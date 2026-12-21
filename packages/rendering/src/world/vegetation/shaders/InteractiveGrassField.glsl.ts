// GLSL ES sources for `InteractiveGrassField.ts`, kept under a `shaders/` directory (arch-gates glsl-location).

export const INTERACTIVE_GRASS_VERT_GLSL = /* glsl */ `#version 300 es
precision highp float;
precision highp int;
// prd10.interactive-grass — dual WebGL2 + WebGPU clipmap grass shader marker.

layout(location = 0) in vec2 a_bladeData; // [t in 0..1 root->tip, side in -1..1]

uniform mat4 u_viewProjection;
uniform vec3 u_cameraPosition;
uniform float u_time;
uniform vec4 u_ringOrigins[4];       // [snapOriginX, snapOriginZ, cellSize, outerHalfCells]
uniform vec4 u_ringBounds[4];        // [innerHalfCells, instanceOffset, instanceCount, ringIndex]
uniform float u_ringCount;
uniform float u_grassRadius;
uniform vec4 u_bladeParams;          // [heightMin, heightMax, width, curve]
uniform vec4 u_windParams;           // [dirX, dirZ, strength, gustFreq]
uniform vec4 u_stateOriginExtent;    // [originX, originZ, worldExtent, invWorldExtent]
uniform vec4 u_terrainBounds;        // [originX, originZ, invSize, heightScale]
uniform vec4 u_speciesParams;        // [wildflowerRatio, reedRatio, clumpScale, seed]
uniform sampler2D u_grassState;      // RGBA8 toroidal ground memory
uniform sampler2D u_heightMap;       // R32F/RGBA8 heightfield (bypassed when heightScale == 0)

out vec3 v_worldPos;
out vec3 v_normal;
out float v_t;
out float v_bladeHash;
out float v_species;
out float v_scorch;
out float v_burn;
out float v_ao;

vec4 a3dGrassCellHash(vec2 cellId, float seed) {
  vec2 p = cellId + vec2(seed * 17.31, seed * 43.17);
  vec4 p4 = fract(vec4(p.xyxy) * vec4(0.1031, 0.1030, 0.0973, 0.1099));
  p4 += dot(p4, p4.wzxy + 33.33);
  return fract((p4.xxyz + p4.yzzw) * p4.zywx);
}

// Map a flat instance ID in O(1) to an exact (cellX, cellZ) inside a hollow square annulus.
ivec2 a3dAnnulusCell(int localId, int outerHalf, int innerHalf) {
  int width = outerHalf * 2;
  int band = outerHalf - innerHalf;
  int topBottomCount = width * band;
  if (localId < topBottomCount) {
    int cx = localId % width;
    int cz = localId / width;
    return ivec2(cx - outerHalf, -outerHalf + cz);
  }
  localId -= topBottomCount;
  if (localId < topBottomCount) {
    int cx = localId % width;
    int cz = localId / width;
    return ivec2(cx - outerHalf, innerHalf + cz);
  }
  localId -= topBottomCount;
  int midRows = innerHalf * 2;
  int sideCount = band * midRows;
  if (localId < sideCount) {
    int cx = localId % band;
    int cz = localId / band;
    return ivec2(-outerHalf + cx, -innerHalf + cz);
  }
  localId -= sideCount;
  int cx = localId % max(band, 1);
  int cz = localId / max(band, 1);
  return ivec2(innerHalf + cx, -innerHalf + cz);
}

void main() {
  int inst = gl_InstanceID;
  int ringCount = int(u_ringCount + 0.5);
  int chosenRing = 0;
  int localId = inst;
  for (int r = 0; r < 4; r++) {
    if (r >= ringCount) break;
    int startIdx = int(u_ringBounds[r].y + 0.5);
    int count = int(u_ringBounds[r].z + 0.5);
    if (inst >= startIdx && inst < startIdx + count) {
      chosenRing = r;
      localId = inst - startIdx;
      break;
    }
  }

  vec4 rOrig = u_ringOrigins[chosenRing];
  vec4 rBnd = u_ringBounds[chosenRing];
  int outerHalf = max(int(rOrig.w + 0.5), 1);
  int innerHalf = max(int(rBnd.x + 0.5), 0);
  float cellSize = max(rOrig.z, 0.01);

  ivec2 localCell = a3dAnnulusCell(localId, outerHalf, innerHalf);
  vec2 baseXZ = rOrig.xy + (vec2(localCell) + 0.5) * cellSize;
  // Quantized world cell ID keeps every blade strictly world-locked across camera movement.
  vec2 worldCellId = floor(baseXZ / cellSize + 0.5);
  vec4 h = a3dGrassCellHash(worldCellId, u_speciesParams.w);
  vec2 worldXZ = baseXZ + (h.xy - 0.5) * (cellSize * 0.92);

  // Terrain elevation lookup (zero when heightScale == 0).
  float groundY = 0.0;
  if (abs(u_terrainBounds.w) > 1e-5) {
    vec2 terrainUv = clamp((worldXZ - u_terrainBounds.xy) * u_terrainBounds.z, 0.0, 1.0);
    groundY = textureLod(u_heightMap, terrainUv, 0.0).r * u_terrainBounds.w;
  }

  // Persistent toroidal RGBA8 ground-memory lookup (trample, mow height, wildfire/scorch).
  vec2 stateDelta = abs(worldXZ - u_stateOriginExtent.xy);
  float halfExtent = u_stateOriginExtent.z * 0.5;
  vec2 trampleBend = vec2(0.0);
  float cutHeight = 1.0;
  float scorch = 0.0;
  float burn = 0.0;
  if (stateDelta.x < halfExtent && stateDelta.y < halfExtent && u_stateOriginExtent.w > 0.0) {
    vec2 stateUv = fract(worldXZ * u_stateOriginExtent.w);
    vec4 st = textureLod(u_grassState, stateUv, 0.0);
    trampleBend = clamp((st.rg * 255.0 - 128.0) / 127.0, -1.0, 1.0);
    cutHeight = st.b;
    float aByte = st.a * 255.0;
    if (aByte >= 160.0) {
      burn = clamp((aByte - 160.0) / 95.0, 0.0, 1.0);
      scorch = 0.55 + 0.45 * burn;
    } else {
      scorch = clamp(aByte / 159.0, 0.0, 1.0);
    }
  }

  // Smooth circular radius falloff.
  float camDist = length(worldXZ - u_cameraPosition.xz);
  float radiusFade = 1.0 - smoothstep(u_grassRadius * 0.78, u_grassRadius, camDist);

  // Species classification: 0 = grass, 1 = wildflower, 2 = tall golden reed.
  float speciesRoll = fract(h.z * 13.73 + h.w * 7.19);
  float species = 0.0;
  float speciesHeightMul = 1.0;
  float speciesWidthMul = 1.0;
  if (speciesRoll < u_speciesParams.x) {
    species = 1.0;
    speciesHeightMul = 1.18;
    speciesWidthMul = 1.45;
  } else if (speciesRoll < u_speciesParams.x + u_speciesParams.y) {
    species = 2.0;
    speciesHeightMul = 1.65;
    speciesWidthMul = 0.85;
  }

  // Clump macro-height modulation.
  float clump = 0.8 + 0.4 * sin(worldXZ.x * u_speciesParams.z + 0.7) * cos(worldXZ.y * u_speciesParams.z - 0.5);
  float bladeHeight = mix(u_bladeParams.x, u_bladeParams.y, h.w) * speciesHeightMul * clump * cutHeight * radiusFade;
  float trampleMag = min(length(trampleBend), 1.0);
  bladeHeight *= mix(1.0, 0.34, trampleMag);

  float t = a_bladeData.x;
  float side = a_bladeData.y;
  float yaw = h.z * 6.28318530718;
  vec2 facing = vec2(cos(yaw), sin(yaw));
  vec2 rightV = vec2(-facing.y, facing.x);

  // Multi-frequency rolling wind gust waves + tip flutter.
  vec2 windDir = normalize(u_windParams.xy + vec2(1e-5, 0.0));
  float gustPhase = dot(worldXZ, windDir) * u_windParams.w - u_time * (1.8 + u_windParams.z * 0.9);
  float gust = 0.55 + 0.45 * sin(gustPhase) + 0.25 * sin(gustPhase * 2.13 + worldXZ.x * 0.41);
  float flutter = sin(u_time * 6.4 + h.x * 6.2831853 + t * 2.5) * 0.08 * u_windParams.z;
  vec2 windLean = windDir * (u_windParams.z * gust * 0.45 + flutter) * (1.0 - 0.75 * trampleMag);

  // Quadratic-Bezier curved blade combining natural droop, wind gusts, and persistent trample memory.
  float naturalLean = u_bladeParams.w * (0.4 + 0.8 * h.y);
  vec2 totalLean = facing * naturalLean + windLean + trampleBend * 1.15;
  float bendWeight = t * t;
  vec2 horizOffset = totalLean * (bladeHeight * bendWeight);

  // Length-preserving vertical compression as the blade bends over.
  float leanSq = dot(totalLean, totalLean);
  float verticalScale = inversesqrt(1.0 + leanSq * bendWeight * 0.85);
  float widthTaper = mix(1.0, 0.06, t * t) * (1.0 + 0.35 * step(0.5, species) * smoothstep(0.65, 0.92, t));
  float bladeWidth = u_bladeParams.z * speciesWidthMul * widthTaper * (bladeHeight > 0.005 ? 1.0 : 0.0);

  vec3 localPos = vec3(
    worldXZ.x + horizOffset.x + rightV.x * (bladeWidth * side),
    groundY + bladeHeight * t * verticalScale,
    worldXZ.y + horizOffset.y + rightV.y * (bladeWidth * side)
  );

  // Analytical curved blade normal with cylindrical cross-section bevel for specular glint.
  vec3 tangent = normalize(vec3(totalLean.x * 2.0 * t, max(verticalScale, 0.15), totalLean.y * 2.0 * t));
  vec3 bitangent = vec3(rightV.x, 0.0, rightV.y);
  vec3 nBase = normalize(cross(bitangent, tangent));
  v_normal = normalize(nBase + bitangent * (side * 0.35));
  v_worldPos = localPos;
  v_t = t;
  v_bladeHash = h.z;
  v_species = species;
  v_scorch = scorch;
  v_burn = burn;
  v_ao = mix(0.32, 1.0, smoothstep(0.0, 0.72, t)) * mix(1.0, 0.65, trampleMag);

  gl_Position = u_viewProjection * vec4(localPos, 1.0);
}
`;

export const INTERACTIVE_GRASS_FRAG_GLSL = /* glsl */ `#version 300 es
precision highp float;
// prd10.interactive-grass — dual WebGL2 + WebGPU clipmap grass shader marker.

in vec3 v_worldPos;
in vec3 v_normal;
in float v_t;
in float v_bladeHash;
in float v_species;
in float v_scorch;
in float v_burn;
in float v_ao;

uniform vec3 u_cameraPosition;
uniform float u_time;
uniform vec3 u_sunDirection;
uniform vec3 u_sunColor;
uniform vec3 u_skyColor;
uniform vec3 u_rootColor;
uniform vec3 u_tipColor;
uniform vec3 u_scorchColor;

out vec4 o_color;

vec3 a3dWildflowerColor(float h) {
  if (h < 0.28) return vec3(0.98, 0.80, 0.16); // buttercup gold
  if (h < 0.54) return vec3(0.72, 0.52, 0.96); // meadow lavender
  if (h < 0.78) return vec3(0.96, 0.34, 0.24); // field poppy coral
  return vec3(0.96, 0.96, 0.92);               // white clover
}

void main() {
  vec3 N = normalize(gl_FrontFacing ? v_normal : -v_normal);
  vec3 V = normalize(u_cameraPosition - v_worldPos);
  vec3 L = normalize(u_sunDirection);

  // Per-blade chlorophyll variation + root-to-tip gradient.
  vec3 rootCol = u_rootColor * (0.88 + 0.24 * v_bladeHash);
  vec3 tipCol = u_tipColor * (0.90 + 0.22 * fract(v_bladeHash * 3.7));
  vec3 albedo = mix(rootCol, tipCol, smoothstep(0.08, 0.95, v_t));

  // Optional wildflower blossom tips and tall golden-tipped reeds.
  if (v_species > 0.5 && v_species < 1.5) {
    float petalMask = smoothstep(0.66, 0.92, v_t);
    albedo = mix(albedo, a3dWildflowerColor(v_bladeHash), petalMask * (1.0 - v_scorch));
  } else if (v_species >= 1.5) {
    float reedTip = smoothstep(0.55, 0.96, v_t);
    albedo = mix(albedo, vec3(0.76, 0.64, 0.30), reedTip * (1.0 - v_scorch));
  }

  // Charred ash darkening when scorched.
  albedo = mix(albedo, u_scorchColor, clamp(v_scorch, 0.0, 1.0));

  // Wrap diffuse + sky hemisphere ambient + backlit subsurface sun translucency.
  float ndl = clamp((dot(N, L) + 0.35) / 1.35, 0.0, 1.0);
  float backLight = pow(clamp(dot(V, -L), 0.0, 1.0), 4.0) * smoothstep(0.15, 0.95, v_t);
  vec3 sss = albedo * vec3(1.15, 1.25, 0.45) * backLight * 0.75 * u_sunColor * (1.0 - 0.85 * v_scorch);

  vec3 H = normalize(L + V);
  float spec = pow(clamp(dot(N, H), 0.0, 1.0), 28.0) * 0.14 * (1.0 - v_scorch) * smoothstep(0.25, 1.0, v_t);

  vec3 hemi = mix(u_rootColor * 0.35, u_skyColor * 0.55, clamp(N.y * 0.5 + 0.5, 0.0, 1.0));
  vec3 color = (albedo * (hemi + u_sunColor * ndl * 0.95) + sss + u_sunColor * spec) * v_ao;

  // Active cellular wildfire glowing ember / flame edge.
  if (v_burn > 0.01) {
    float flicker = 0.75 + 0.25 * sin(u_time * 18.0 + v_worldPos.x * 5.0 + v_worldPos.z * 7.0);
    float flameBand = smoothstep(0.05, 0.85, v_t) * v_burn * flicker;
    vec3 ember = mix(vec3(1.2, 0.22, 0.02), vec3(2.4, 1.35, 0.25), smoothstep(0.25, 0.95, v_burn * v_t));
    color += ember * flameBand;
  }

  o_color = vec4(color, 1.0);
}
`;
