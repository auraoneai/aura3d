import { portEntry } from "./portRegistry.js";

/**
 * PRD-15 T6.1 — the Three.js → @aura3d/engine mapping table.
 *
 * Each entry covers one construct the migrator rewrites. "exact" means the
 * supported constructor form has a verified equivalent. The automatic porter
 * leaves unsupported consumers untouched and reports them separately.
 * The advisory preview retains the former mapping for manual migrations.
 * An "approximate" means semantics survive but
 * options or framing differ; "none" rows are reported with a TODO comment
 * and no rewrite.
 *
 * threejs-parity (docs/workflows/threejs-parity-gaps.md, lane L10):
 * "pending" rows name a real landing target that is reserved or frozen but
 * not yet public — the construct is left in place with a
 * `// TODO(a3d-migrate): parityPending …` comment naming the planned API and
 * owning lane. A row graduates from "pending" to "approximate|exact" only
 * when the target is exported and backed by a real GPU path (WS-3.4).
 * The table currently has no pending rows (PRD beat-three.js M1); the class is
 * kept for the next reserved target.
 *
 * Fidelity (PRD beat-three.js contract 3.6): "exact" additionally requires a
 * `test` fixture — the same source run against real three.js r187 (goldens in
 * tests/fixtures/migrate-three/goldens.json) and against the Aura3D surface the
 * row names — enforced by tests/unit/aura3d-cli/migrate-three-fidelity.test.ts.
 */

export interface ThreeMapping {
  /** Construct key as produced by parse (e.g. "BoxGeometry", "GLTFLoader.load"). */
  readonly construct: string;
  /** Aura3D factory/class the construct maps to ("" for none). */
  readonly target: string;
  /** Engine namespace member the emitted code imports (for the rewritten import line). */
  readonly engineImport?: string;
  /**
   * Module the `engineImport` resolves from. Defaults to `@aura3d/engine`;
   * subpaths such as `@aura3d/engine/controls` or `@aura3d/engine/math` are
   * emitted as additional import statements.
   */
  readonly engineImportFrom?: string;
  /**
   * Emission style:
   * - `"call"` (default): emit `${target}()` (or the EMIT_ARGS form when the
   *   args map honestly).
   * - `"new"`: emit `new ${target}(...)` — the target is a class.
   * - `"comment"`: emit a TODO comment only; the target is configuration or a
   *   surface member, not a call site.
   */
  readonly emit?: "call" | "new" | "comment";
  readonly mapping: "exact" | "approximate" | "none" | "pending";
  readonly note: string;
  /**
   * Before/after fixture, `tests/fixtures/migrate-three/cases[.extra].mjs#<construct>`.
   * Required on every `exact` row (tests/unit/aura3d-cli/migrate-three-fidelity.test.ts):
   * the case runs against real three.js (recorded in goldens.json) and against the
   * Aura3D surface the row names, and must agree within the stated tolerance.
   * Optional evidence on approximate rows whose semantics the fixture bounds.
   */
  readonly test?: string;
  /** Guidance for the advisory preview when an automatic constructor port cannot apply. */
  readonly preview?: Omit<ThreeMapping, "construct" | "mapping" | "preview">;
}

const controlsSubpath = "@aura3d/engine/controls";
const mathSubpath = "@aura3d/engine/math";
// Mutable three-compatible math classes (PRD beat-three.js part 2, WP-2). A separate package subpath: the
// immutable `@aura3d/engine/math` classes keep their behaviour, so rows that need `v.add(w);` to mutate point here.
const mathThreeSubpath = "@aura3d/math/three";
const animationSubpath = "@aura3d/engine/animation";
const assetsSubpath = "@aura3d/engine/assets";
const audioSubpath = "@aura3d/engine/audio";
const geometryToolsSubpath = "@aura3d/engine/geometry-tools";
const hdrLoaderNote = "Choose the migration by use. The load mapping covers environments and standalone textures.";
const hdrLoadNote = "For environment lighting, add environments.hdri({ texture: assets.<hdrKey> }) after registering the .hdr via `aura3d assets add`, or use environments.hdri({ url }). For standalone sampling, use await texture.load(url) and pass the resulting handle to the material.";

export const THREE_TO_A3D_MAPPINGS: readonly ThreeMapping[] = [
  // ── Core scene/renderer ──────────────────────────────────────────────
  { construct: "Scene", target: "scene", engineImport: "scene", mapping: "approximate", note: "THREE.Scene graph root maps to scene({ nodes }); node add/remove calls migrate to nodes[] entries." },
  { construct: "PerspectiveCamera", ...portEntry("PerspectiveCamera"), mapping: "exact",
    preview: { target: "camera.perspective", engineImport: "camera", note: "fov/near/far map 1:1; the aspect arg derives from the viewport; position/target move into camera spec options instead of set/lookAt calls." } },
  { construct: "OrthographicCamera", ...portEntry("OrthographicCamera"), mapping: "exact",
    preview: { target: "camera.orthographic", engineImport: "camera", note: "left/right/top/bottom collapse to orthographicSize = (top - bottom) / 2; near/far map 1:1." } },
  { construct: "Mesh", target: "primitives", engineImport: "primitives", note: "Mesh is not a standalone object: emit the matching primitives.* or model() node and carry material over.", mapping: "approximate" },
  { construct: "Group", ...portEntry("Group"), mapping: "exact",
    preview: { target: "group", engineImport: "group", note: "THREE.Group maps to a group node; children move into the group's nodes[] list." } },
  { construct: "Object3D", ...portEntry("Object3D"), mapping: "exact",
    preview: { target: "group", engineImport: "group", note: "A bare Object3D is a transform parent — the Aura3D equivalent is a group node." } },
  { construct: "SkinnedMesh", target: "model", emit: "comment", engineImport: "model", mapping: "approximate", note: "Skinned meshes arrive as GLB assets: model(assets.<typedKey>) plus AnimationController for clips; no constructor port." },
  { construct: "Bone", target: "model", emit: "comment", engineImport: "model", mapping: "approximate", note: "bones ride inside the GLB skeleton — model(assets.<key>) plus AnimationController; cloneSkinned (characters.clone) is public (SA-04)." },
  { construct: "Skeleton", target: "model", emit: "comment", engineImport: "model", mapping: "approximate", note: "skeletons ride inside the GLB asset — model(assets.<key>); cloneSkinned (characters.clone) is public (SA-04)." },
  { construct: "LOD", target: "groups.lod", engineImport: "groups", mapping: "approximate", note: "THREE.LOD → groups.lod: each level takes arbitrary children (primitives, models, nested groups) switched by camera distance with hysteresis (SG-11); distanceLod covers single-primitive swaps." },
  { construct: "WebGLRenderer", target: "createAuraApp", engineImport: "createAuraApp", mapping: "approximate", note: "WebGLRenderer + render loop maps to createAuraApp({ scene }) lifecycle; setSize/animation loops fold into the app spec." },
  { construct: "WebGPURenderer", target: "createAuraApp", engineImport: "createAuraApp", mapping: "approximate", note: "WebGPURenderer maps to createAuraApp too — apps mount WebGL2 today; a WebGPU-only pipeline needs Renderer.create({ backend: \"webgpu\" }) (@aura3d/engine/renderer). NodeMaterial/TSL constructs are pending (SH-01)." },

  // ── Geometry ─────────────────────────────────────────────────────────
  { construct: "BoxGeometry", ...portEntry("BoxGeometry"), mapping: "exact",
    preview: { target: "primitives.box", engineImport: "primitives", note: "width/height/depth args map to primitives.box({ size: [w, h, d] }); segment counts map to params." } },
  { construct: "SphereGeometry", ...portEntry("SphereGeometry"), mapping: "exact",
    preview: { target: "primitives.sphere", engineImport: "primitives", note: "Aura spheres are unit diameter 1 — radius maps to size: r * 2; segment counts map to params." } },
  { construct: "CylinderGeometry", ...portEntry("CylinderGeometry"), mapping: "exact",
    preview: { target: "primitives.cylinder", engineImport: "primitives", note: "Aura cylinders are unit (radius .5, height 1): radiusBottom maps to size 2*rB and radiusTop becomes params.radiusTop = rT / (2*rB)." } },
  { construct: "PlaneGeometry", ...portEntry("PlaneGeometry"), mapping: "exact",
    preview: { target: "primitives.plane", engineImport: "primitives", note: "three's PlaneGeometry faces +Z (XY); Aura's plane lies in XZ — rotate the node -90° about X for an XY wall." } },
  { construct: "TorusGeometry", ...portEntry("TorusGeometry"), mapping: "exact",
    preview: { target: "primitives.torus", engineImport: "primitives", note: "Aura torus is unit ring radius 0.43/tube 0.045 — size = R / 0.43 and params.tube = t / (R / 0.43)." } },
  { construct: "CapsuleGeometry", ...portEntry("CapsuleGeometry"), mapping: "exact",
    preview: { target: "primitives.capsule", engineImport: "primitives", note: "Aura capsules are unit: radius maps to size 2*r on x/z and size (length + 2*r) on y (three's length = mid-section)." } },
  { construct: "BufferGeometry", target: "geometry.dynamic", emit: "comment", engineImport: "geometry", mapping: "approximate", note: "geometry.dynamic(spec) is public (SG-05) — typed-array attributes validate up front and handle.setGeometry/updateAttribute rewrite live buffers in place." },
  { construct: "BufferAttribute", ...portEntry("BufferAttribute"), mapping: "exact",
    preview: { target: "geometry.dynamic", emit: "comment", engineImport: "geometry", note: "a BufferAttribute is a field of the geometry.dynamic(spec) typed-array spec (SG-05): position → positions, normal → normals, uv → uvs, color → colors, setIndex → indices; later writes go through handle.updateAttribute. A custom-named attribute (setAttribute(\"pigmentVein\", …)) maps to the spec's `attributes: { pigmentVein: { itemSize, data } }` field (R-23) and is read by name in material.custom GLSL." } },
  { construct: "Float32BufferAttribute", ...portEntry("Float32BufferAttribute"), mapping: "exact",
    preview: { target: "geometry.dynamic", emit: "comment", engineImport: "geometry", note: "a Float32BufferAttribute is a Float32Array field of the geometry.dynamic(spec) spec (SG-05): position → positions, normal → normals, uv → uvs, color → colors; later writes go through handle.updateAttribute. A custom-named attribute (setAttribute(\"pigmentVein\", …)) maps to the spec's `attributes: { pigmentVein: { itemSize, data } }` field (R-23) and is read by name in material.custom GLSL." } },
  { construct: "Uint16BufferAttribute", ...portEntry("Uint16BufferAttribute"), mapping: "exact",
    preview: { target: "geometry.dynamic", emit: "comment", engineImport: "geometry", note: "an index Uint16BufferAttribute maps to the indices field of geometry.dynamic(spec) (SG-05; Uint16Array or Uint32Array accepted)." } },
  { construct: "Uint32BufferAttribute", ...portEntry("Uint32BufferAttribute"), mapping: "exact",
    preview: { target: "geometry.dynamic", emit: "comment", engineImport: "geometry", note: "an index Uint32BufferAttribute maps to the indices field of geometry.dynamic(spec) (SG-05; Uint16Array or Uint32Array accepted)." } },
  { construct: "CanvasTexture", ...portEntry("CanvasTexture"), mapping: "exact",
    preview: { target: "texture.canvas", emit: "comment", engineImport: "texture", note: "texture.canvas({ canvas, colorSpace, flipY }) is public (ST-01) — set colorSpace explicitly (\"srgb\" for colour maps, \"linear\" for data; three's CanvasTexture defaults to no colour space) and set handle.needsUpdate = true after repainting; the upload happens only then." } },
  { construct: "ConeGeometry", target: "primitives.cone", emit: "comment", engineImport: "primitives", mapping: "exact", note: "primitives.cone is public (SG-03) — params carry radius/height/radialSegments/heightSegments/openEnded (+ thetaStart/thetaLength). Buffers (positions, normals, uvs, indices) equal three r187's within 1e-5 for the same parameters at the default segment tier; the half quality tier halves segment counts (fixture). Defaults differ: three's ConeGeometry radius defaults to 1, primitives.cone is unit-sized with radius 0.5, so write params.radius whenever the three call omits the radius.", test: "tests/fixtures/migrate-three/cases.extra.mjs#ConeGeometry" },
  { construct: "CircleGeometry", target: "primitives.circle", emit: "comment", engineImport: "primitives", mapping: "exact", note: "primitives.circle is public (SG-03) — params carry radius/segments/thetaStart/thetaLength. Buffers (positions, normals, uvs, indices) equal three r187's within 1e-5 for the same parameters at the default segment tier; the half quality tier halves segment counts (fixture).", test: "tests/fixtures/migrate-three/cases.extra.mjs#CircleGeometry" },
  { construct: "RingGeometry", target: "primitives.ring", emit: "comment", engineImport: "primitives", mapping: "exact", note: "primitives.ring is public (SG-03) — params carry innerRadius/outerRadius/thetaSegments. Buffers (positions, normals, uvs, indices) equal three r187's within 1e-5 for the same parameters at the default segment tier; the half quality tier halves segment counts (fixture).", test: "tests/fixtures/migrate-three/cases.extra.mjs#RingGeometry" },
  { construct: "TubeGeometry", target: "primitives.tube", emit: "comment", engineImport: "primitives", mapping: "exact", note: "primitives.tube is public (SG-03) — params.path takes an @aura3d/engine/math Curve or point list; params carry radius/tubularSegments/closed. Buffers (positions, normals, uvs, indices) equal three r187's within 1e-5 for the same parameters at the default segment tier; the half quality tier halves segment counts (fixture).", test: "tests/fixtures/migrate-three/cases.extra.mjs#TubeGeometry" },
  { construct: "LatheGeometry", ...portEntry("LatheGeometry"), mapping: "exact",
    preview: { target: "primitives.lathe", emit: "comment", engineImport: "primitives", note: "primitives.lathe is public (SG-03) — params carry points/segments/phiStart/phiLength. Same parameters and surface, but the 5.0 independent generator does not reproduce three r187's buffers (vertex order, seams, uvs and indices differ), so code that indexes three's buffer layout needs review; the half quality tier halves segment counts." } },
  { construct: "ExtrudeGeometry", target: "primitives.extrude", emit: "comment", engineImport: "primitives", mapping: "approximate", note: "primitives.extrude is public (SG-03) — params carry depth/steps/bevel*/extrudePath over an @aura3d/engine/math Shape. Same parameters and surface, but the 5.0 independent generator does not reproduce three r187's buffers (vertex order, seams, uvs and indices differ), so code that indexes three's buffer layout needs review; the half quality tier halves segment counts." },
  { construct: "ShapeGeometry", target: "primitives.shape", emit: "comment", engineImport: "primitives", mapping: "approximate", note: "primitives.shape is public (SG-03) — consumes an @aura3d/engine/math Shape (with holes). Same parameters and surface, but the 5.0 independent generator does not reproduce three r187's buffers (vertex order, seams, uvs and indices differ), so code that indexes three's buffer layout needs review; the half quality tier halves segment counts." },
  { construct: "TorusKnotGeometry", ...portEntry("TorusKnotGeometry"), mapping: "exact",
    preview: { target: "primitives.torusKnot", emit: "comment", engineImport: "primitives", note: "primitives.torusKnot is public (SG-03) — params carry radius/tube/tubularSegments/radialSegments/p/q. Same parameters and surface, but the 5.0 independent generator does not reproduce three r187's buffers (vertex order, seams, uvs and indices differ), so code that indexes three's buffer layout needs review; the half quality tier halves segment counts." } },
  { construct: "PolyhedronGeometry", ...portEntry("PolyhedronGeometry"), mapping: "exact",
    preview: { target: "primitives.polyhedron", emit: "comment", engineImport: "primitives", note: "primitives.polyhedron({ params: { variant, radius, detail } }) is public (SG-03) — variant covers tetrahedron/octahedron/icosahedron/dodecahedron." } },
  { construct: "IcosahedronGeometry", ...portEntry("IcosahedronGeometry"), mapping: "exact",
    preview: { target: "primitives.polyhedron", emit: "comment", engineImport: "primitives", note: "primitives.polyhedron({ params: { variant: \"icosahedron\", detail } }) is public (SG-03). Same parameters and surface, but the 5.0 independent generator does not reproduce three r187's buffers (vertex order, seams, uvs and indices differ), so code that indexes three's buffer layout needs review; the half quality tier halves segment counts." } },
  { construct: "TetrahedronGeometry", ...portEntry("TetrahedronGeometry"), mapping: "exact",
    preview: { target: "primitives.polyhedron", emit: "comment", engineImport: "primitives", note: "primitives.polyhedron({ params: { variant: \"tetrahedron\", detail } }) is public (SG-03). Same parameters and surface, but the 5.0 independent generator does not reproduce three r187's buffers (vertex order, seams, uvs and indices differ), so code that indexes three's buffer layout needs review; the half quality tier halves segment counts." } },
  { construct: "OctahedronGeometry", ...portEntry("OctahedronGeometry"), mapping: "exact",
    preview: { target: "primitives.polyhedron", emit: "comment", engineImport: "primitives", note: "primitives.polyhedron({ params: { variant: \"octahedron\", detail } }) is public (SG-03). Same parameters and surface, but the 5.0 independent generator does not reproduce three r187's buffers (vertex order, seams, uvs and indices differ), so code that indexes three's buffer layout needs review; the half quality tier halves segment counts." } },
  { construct: "DodecahedronGeometry", ...portEntry("DodecahedronGeometry"), mapping: "exact",
    preview: { target: "primitives.polyhedron", emit: "comment", engineImport: "primitives", note: "primitives.polyhedron({ params: { variant: \"dodecahedron\", detail } }) is public (SG-03). Same parameters and surface, but the 5.0 independent generator does not reproduce three r187's buffers (vertex order, seams, uvs and indices differ), so code that indexes three's buffer layout needs review; the half quality tier halves segment counts." } },
  { construct: "RoundedBoxGeometry", target: "primitives.roundedBox", emit: "comment", engineImport: "primitives", mapping: "approximate", note: "primitives.roundedBox is public (SG-03/AD-07) — params carry radius/segments. Same parameters and surface, but the 5.0 independent generator does not reproduce three r187's buffers (vertex order, seams, uvs and indices differ), so code that indexes three's buffer layout needs review; the half quality tier halves segment counts." },
  { construct: "EdgesGeometry", target: "geometry.edges", emit: "comment", engineImport: "geometry", mapping: "approximate", note: "geometry.edges(src, thresholdAngle) is public (SG-04) — emits a lines-topology spec of sharp-edge segments. Same parameters and surface, but the 5.0 independent generator does not reproduce three r187's buffers (vertex order, seams, uvs and indices differ), so code that indexes three's buffer layout needs review; the half quality tier halves segment counts." },
  { construct: "WireframeGeometry", target: "geometry.wireframe", emit: "comment", engineImport: "geometry", mapping: "approximate", note: "geometry.wireframe(src) is public (SG-04) — every triangle edge once, in traversal order, lines topology. Same parameters and surface, but the 5.0 independent generator does not reproduce three r187's buffers (vertex order, seams, uvs and indices differ), so code that indexes three's buffer layout needs review; the half quality tier halves segment counts." },
  { construct: "TextGeometry", target: "text3D", emit: "comment", engineImport: "text3D", mapping: "approximate", note: "three's font-extruded TextGeometry maps to the text3D node (SDF text catalog) — the font is an authored catalog, not a parsed typeface." },
  { construct: "FontLoader", target: "TypefaceLoader", emit: "comment", engineImport: "TypefaceLoader", engineImportFrom: geometryToolsSubpath, mapping: "approximate", note: "Register new TypefaceLoader() with AssetManager or use loadTypeface(url). For JSON use parseTypeface(json), then createAuraTextGeometry(text, font, options)." },
  { construct: "FontLoader.load", target: "loadTypeface", emit: "comment", engineImport: "loadTypeface", engineImportFrom: geometryToolsSubpath, mapping: "approximate", note: "Use loadTypeface(url, { onProgress, signal }).then(onLoad, onError) for a typeface.json URL." },
  { construct: "FontLoader.loadAsync", target: "loadTypeface", emit: "comment", engineImport: "loadTypeface", engineImportFrom: geometryToolsSubpath, mapping: "approximate", note: "Use await loadTypeface(url, { onProgress, signal }) for a typeface.json URL." },
  { construct: "FontLoader.parse", target: "parseTypeface", emit: "comment", engineImport: "parseTypeface", engineImportFrom: geometryToolsSubpath, mapping: "approximate", note: "Use parseTypeface(json) for an already decoded typeface.json document." },

  // ── Materials ────────────────────────────────────────────────────────
  { construct: "MeshStandardMaterial", ...portEntry("MeshStandardMaterial"), mapping: "exact",
    preview: { target: "material.pbr", engineImport: "material", note: "color/metalness/roughness map to material.pbr options; envMapIntensity semantics differ." } },
  { construct: "MeshPhysicalMaterial", ...portEntry("MeshPhysicalMaterial"), mapping: "exact",
    preview: { target: "material.physical", engineImport: "material", note: "clearcoat, transmission and sheen survive as material.physical options (engine material-physical layer bounds them)." } },
  { construct: "MeshBasicMaterial", ...portEntry("MeshBasicMaterial"), mapping: "exact",
    preview: { target: "material.pbr", engineImport: "material", note: "unlit three materials map to material.pbr({ unlit: true }) on the AuraMaterialSpec." } },
  { construct: "MeshLambertMaterial", ...portEntry("MeshLambertMaterial"), mapping: "exact",
    preview: { target: "material.pbr", engineImport: "material", note: "diffuse-only Lambert collapses into material.pbr with high roughness and zero metalness." } },
  { construct: "MeshPhongMaterial", ...portEntry("MeshPhongMaterial"), mapping: "exact",
    preview: { target: "material.pbr", engineImport: "material", note: "Phong specular has no direct slot; shininess/specular highlights approximate onto material.pbr({ clearcoat })." } },
  { construct: "MeshNormalMaterial", ...portEntry("MeshNormalMaterial"), mapping: "exact",
    preview: { target: "material.normal", engineImport: "material", note: "material.normal(options) is the public normal-debug material; check the options it accepts (flatShading, wireframe and depth options carry across, normal maps and the displacement and bump slots may not)." } },
  { construct: "MeshDepthMaterial", ...portEntry("MeshDepthMaterial"), mapping: "exact",
    preview: { target: "material.depth", emit: "comment", engineImport: "material",
    note: "For a manual depth preview use material.depth({ near, far, side }): opaque linear view-distance grayscale, near white and far black, independent of camera clip planes; it is not a packed shadow-depth material. Standard-depth rigid triangle primitives have WebGL2 and WebGPU forward paths with paired GLSL/WGSL; no GLB/model, batches, scene override, clipping or deformation. WebGPU device and pixel acceptance remain unverified." } },
  {
    construct: "MeshDistanceMaterial", target: "material.distance", emit: "comment", engineImport: "material", mapping: "approximate",
    note: "For a manual primitive preview use material.distance({ referencePosition: [x, y, z], near, far, side }): clamped world-space radial distance, near black and far white. The position is a snapshot, not a light binding; this is not a packed point-light shadow-depth pass. Paired GLSL/WGSL exist, not a WebGPU route or pixel claim. GLB custom replacement is whole-model; skinned models and PBR slot overrides are unsupported."
  },
  {
    construct: "MeshMatcapMaterial", target: "material.matcap", emit: "comment", engineImport: "material", mapping: "approximate",
    note: "Manually supply the required map as an Aura texture handle or typed texture asset (port three's matcap, not its separate map), plus optional color, opacity, transparent and side. On primitives with normals it samples view-normal xy; lighting comes from the texture, not scene lights. Paired GLSL/WGSL exist, not a WebGPU route or pixel claim. GLB custom replacement is whole-model; skinned models and PBR slot overrides are unsupported."
  },
  { construct: "MeshToonMaterial", ...portEntry("MeshToonMaterial"), mapping: "exact",
    preview: { target: "material.toon", emit: "comment", engineImport: "material",
    note: "Manually author material.toon({ color, steps, ramp, shadowColor, rim }) on a primitive; steps are 1..8 and ramp is a typed texture asset, not a direct gradientMap conversion. The GLSL-only shader bands summed direct-light luminance, adds hemisphere fill and supports directional sun shadow; rect-area lights are skipped. No WebGPU program. GLB custom replacement is whole-model; skinned models and PBR slot overrides are unsupported." } },
  { construct: "ShadowMaterial", ...portEntry("ShadowMaterial"), mapping: "exact",
    preview: { target: "material.shadow", emit: "comment", engineImport: "material",
    note: "Manually assign material.shadow({ color, opacity, side, light }) to a receiving primitive with normals and a matching shadow-casting light and packet. It is transparent with depth writes off; light selects one directional (default), point or spot packet, not a light ID or combined shadows. Point/spot require standalone pointLight/spotLight packets; the PRD-02 local atlas does not feed these variants. Paired GLSL/WGSL exist, not a WebGPU route or pixel claim. GLB custom replacement is whole-model; skinned models and PBR slot overrides are unsupported." } },
  { construct: "ShaderMaterial", target: "material.custom", emit: "comment", engineImport: "material", mapping: "approximate", note: "material.custom({ glsl: { vertex?, fragment }, wgsl?, uniforms, defines, transparent, side, blending }) is public (SH-02) — GLSL is required (WebGL2 is the live backend); wgsl runs only on the WebGPU backend." },
  { construct: "RawShaderMaterial", target: "material.custom", emit: "comment", engineImport: "material", mapping: "approximate", note: "material.custom({ glsl, uniforms, defines }) is public (SH-02); raw vs. built-in-uniform binding is part of the spec." },
  { construct: "NodeMaterial", target: "material.node", emit: "comment", engineImport: "material", mapping: "approximate", note: "material.node({ colorNode, emissiveNode, opacityNode, positionNode, alphaTest, transparent, side }) (SH-01) lowers a TSL-subset graph to a GLSL material.custom spec; rebuild the graph with tsl.positionLocal/positionWorld/normalLocal/normalWorld/uv/time/cameraPosition/uniform/uniformArray/texture/color/float/int/bool/vec2/vec3/vec4, add/sub/mul/div/mod/mix/smoothstep/clamp/pow/abs/min/max/dot/cross/normalize/length/distance/sin/cos/tan/fract/floor/ceil/sign/sqrt/exp/log/step/atan2/saturate/oneMinus/negate/select, comparisons, Fn/If/Loop. NOT supported (throws tsl-unsupported-node / tsl-unsupported-output): normalNode, roughnessNode, metalnessNode, other three/tsl names (triplanarTexture, viewportUV, screenUV, storage, instanceIndex, bumpMap, normalMap, ...), uv() set 1+, WGSL output, lighting/PBR inputs." },
  { construct: "MeshBasicNodeMaterial", target: "material.node", emit: "comment", engineImport: "material", mapping: "approximate", note: "material.node({ colorNode, emissiveNode, opacityNode, positionNode, alphaTest, transparent, side }) (SH-01) lowers a TSL-subset graph to a GLSL material.custom spec; rebuild the graph with tsl.positionLocal/positionWorld/normalLocal/normalWorld/uv/time/cameraPosition/uniform/uniformArray/texture/color/float/int/bool/vec2/vec3/vec4, add/sub/mul/div/mod/mix/smoothstep/clamp/pow/abs/min/max/dot/cross/normalize/length/distance/sin/cos/tan/fract/floor/ceil/sign/sqrt/exp/log/step/atan2/saturate/oneMinus/negate/select, comparisons, Fn/If/Loop. NOT supported (throws tsl-unsupported-node / tsl-unsupported-output): normalNode, roughnessNode, metalnessNode, other three/tsl names (triplanarTexture, viewportUV, screenUV, storage, instanceIndex, bumpMap, normalMap, ...), uv() set 1+, WGSL output, lighting/PBR inputs. MeshBasicNodeMaterial is unlit, which matches material.node output." },
  { construct: "MeshStandardNodeMaterial", target: "material.node", emit: "comment", engineImport: "material", mapping: "approximate", note: "material.node({ colorNode, emissiveNode, opacityNode, positionNode, alphaTest, transparent, side }) (SH-01) lowers a TSL-subset graph to a GLSL material.custom spec; rebuild the graph with tsl.positionLocal/positionWorld/normalLocal/normalWorld/uv/time/cameraPosition/uniform/uniformArray/texture/color/float/int/bool/vec2/vec3/vec4, add/sub/mul/div/mod/mix/smoothstep/clamp/pow/abs/min/max/dot/cross/normalize/length/distance/sin/cos/tan/fract/floor/ceil/sign/sqrt/exp/log/step/atan2/saturate/oneMinus/negate/select, comparisons, Fn/If/Loop. NOT supported (throws tsl-unsupported-node / tsl-unsupported-output): normalNode, roughnessNode, metalnessNode, other three/tsl names (triplanarTexture, viewportUV, screenUV, storage, instanceIndex, bumpMap, normalMap, ...), uv() set 1+, WGSL output, lighting/PBR inputs. MeshStandardNodeMaterial is lit in three; material.node output is unlit (custom materials have no scene-light access), so lighting terms must be authored into colorNode or the mesh should use material.pbr." },
  { construct: "LineBasicMaterial", ...portEntry("LineBasicMaterial"), mapping: "exact",
    preview: { target: "lines", emit: "comment", note: "Set material color on the line spec. Use lines.fat for wide polylines and lines.segments({ width }) for wide independent pairs." } },
  { construct: "LineDashedMaterial", ...portEntry("LineDashedMaterial"), mapping: "exact",
    preview: { target: "lines", emit: "comment", note: "Set dashed, dashSize and gapSize on the line node. Preserve independent pairs with lines.segments." } },
  { construct: "LineMaterial", ...portEntry("LineMaterial"), mapping: "exact",
    preview: { target: "lines", emit: "comment", note: "Copy linewidth to width and carry worldUnits, color and dash settings into lines.fat or lines.segments. The viewport sets resolution." } },
  { construct: "PointsMaterial", ...portEntry("PointsMaterial"), mapping: "exact",
    preview: { target: "points", emit: "comment", note: "point size/sizeAttenuation/map/alphaTest/transparent fold into the points node (SG-07)." } },
  { construct: "SpriteMaterial", ...portEntry("SpriteMaterial"), mapping: "exact",
    preview: { target: "sprites", emit: "comment", note: "sprite map/center/rotation/sizeAttenuation fold into sprites.sprite (SG-08)." } },

  // ── Lights ───────────────────────────────────────────────────────────
  { construct: "DirectionalLight", ...portEntry("DirectionalLight"), mapping: "exact",
    preview: { target: "lights.directional", engineImport: "lights", note: "color/intensity map; move position and shadow settings into the directional light options." } },
  { construct: "DirectionalLight.shadow.normalBias", target: "lights.directional", emit: "comment", mapping: "approximate", note: "Move this assignment into lights.directional({ shadow: { normalBias } }). Three.js supplies world units. Aura3D uses shadow texels: divide the source normalBias by the world units per texel (fitted directional cascade extent / effective shadow map size). A changing fit or multiple cascade extents can require different factors; verify the receiving surface at the intended camera framing." },
  { construct: "PointLight", ...portEntry("PointLight"), mapping: "exact",
    preview: { target: "lights.point", engineImport: "lights", note: "color/intensity/distance map to lights.point options." } },
  { construct: "SpotLight", ...portEntry("SpotLight"), mapping: "exact",
    preview: { target: "lights.spot", engineImport: "lights", note: "angle/penumbra/decay/distance map to lights.spot options." } },
  { construct: "AmbientLight", ...portEntry("AmbientLight"), mapping: "exact",
    preview: { target: "lights.ambient", engineImport: "lights", note: "color/intensity map to lights.ambient options." } },
  { construct: "HemisphereLight", ...portEntry("HemisphereLight"), mapping: "exact",
    preview: { target: "lights.hemisphere", engineImport: "lights", note: "skyColor, groundColor and intensity map to lights.hemisphere options." } },
  { construct: "RectAreaLight", ...portEntry("RectAreaLight"), mapping: "exact",
    preview: { target: "lights.rectArea", emit: "comment", engineImport: "lights", note: "lights.rectArea is public (AD-16) — an alias over lights.rect (width/height, position/target, twoSided)." } },
  { construct: "LightProbe", ...portEntry("LightProbe"), mapping: "exact",
    preview: { target: "lights.lightProbe", engineImport: "lights", note: "THREE.LightProbe (SH9 ambient) → lights.lightProbe({sh:[27],intensity}) — SH9 evaluated ±direction into the hemisphere-irradiance channel (AD-16)." } },
  { construct: "AmbientLightProbe", target: "lights.lightProbe", engineImport: "lights", mapping: "approximate", note: "AmbientLightProbe → lights.lightProbe — ambient SH irradiance; sky/ground colours also accepted (AD-16)." },
  { construct: "HemisphereLightProbe", target: "lights.lightProbe", engineImport: "lights", mapping: "approximate", note: "HemisphereLightProbe → lights.lightProbe({skyColor,groundColor}) — the two-lobe hemisphere channel (AD-16)." },
  { construct: "PCFSoftShadowMap", target: "shadow.filter", emit: "comment", engineImport: "lights", mapping: "approximate", note: 'Legacy PCFSoftShadowMap maps to PCF. Set shadow: { filter: "pcf", softness: 1.5 } on the light for an explicit edge width.' },
  { construct: "LightShadow.radius", target: "shadow.softness", emit: "comment", engineImport: "lights", mapping: "approximate", note: "light.shadow.radius = r → lights.directional({ shadow: { softness: r } }): softness is the PCF kernel reach in shadow-map texels (default 1 = three's default radius; 0 = hard; clamps at 8). three r180's PCFSoftShadowMap ignores radius and always draws a fixed ±1.5-texel bilinear 3x3 filter, so the matching setting for a PCFSoftShadowMap scene is shadow.softness (about 1.5 for its footprint), not the ignored radius value; under PCFShadowMap carry the radius over as softness. Reaches PBR receivers and material.shadow catchers on WebGL2 and WebGPU; shadow.filter: \"hard\" ignores it." },
  { construct: "CSM", target: "lights.directional", emit: "comment", engineImport: "lights", mapping: "approximate", note: "three/addons CSM collapses into lights.directional({ shadow: { cascades: 1-4|\"auto\", maxDistance, splitLambda } }) — CascadedShadowMaps is wired in ShadowOrchestration (AD-12)." },

  // ── Loaders and assets ───────────────────────────────────────────────
  { construct: "GLTFLoader", target: "model", emit: "comment", mapping: "approximate", note: "loader objects disappear — the load call becomes model(assets.<typedKey>); see the .load row." },
  { construct: "GLTFLoader.load", target: "model", engineImport: "model", mapping: "approximate", note: "loader.load(url) becomes model(assets.<typedKey>) — register the GLB via `aura3d assets add` and reference the generated asset key." },
  { construct: "HDRLoader", target: "environments.hdri", emit: "comment", mapping: "approximate", note: hdrLoaderNote },
  { construct: "HDRLoader.load", target: "environments.hdri", emit: "comment", mapping: "approximate", note: hdrLoadNote },
  { construct: "HDRLoader.loadAsync", target: "environments.hdri", emit: "comment", mapping: "approximate", note: hdrLoadNote },
  { construct: "RGBELoader", target: "environments.hdri", emit: "comment", mapping: "approximate", note: hdrLoaderNote },
  { construct: "RGBELoader.load", target: "environments.hdri", emit: "comment", mapping: "approximate", note: hdrLoadNote },
  { construct: "RGBELoader.loadAsync", target: "environments.hdri", emit: "comment", mapping: "approximate", note: hdrLoadNote },
  { construct: "TextureLoader", ...portEntry("TextureLoader"), mapping: "exact",
    preview: { target: "texture.load", emit: "comment", engineImport: "texture", note: "texture.load(url, opts) is public (ST-07) — async decode to TextureHandle over @aura3d/assets; .exr URLs route to rgba16f/rgba32f; progress/error events ride createAuraApp({ onAssetProgress, onAssetError })." } },
  { construct: "TextureLoader.load", ...portEntry("TextureLoader.load"), mapping: "exact",
    preview: { target: "assets", note: "TextureLoader.load(url) maps to a typed aura-assets texture ref (assets.<key>) plus material options." } },
  { construct: "CubeTextureLoader", ...portEntry("CubeTextureLoader"), mapping: "exact",
    preview: { target: "texture.cube", emit: "comment", engineImport: "texture", note: "texture.cube(faces) is public (ST-01) — six faces in px,nx,py,ny,pz,nz order." } },
  { construct: "CubeTextureLoader.load", ...portEntry("CubeTextureLoader.load"), mapping: "exact",
    preview: { target: "texture.cube", engineImport: "texture", note: "a CubeTextureLoader.load(urls) call maps to texture.cube(faces) — decode the six face images (texture.load or ImageBitmapLoader) then pass them in px,nx,py,ny,pz,nz order." } },
  { construct: "EXRLoader", target: "environments.hdri", emit: "comment", engineImport: "environments", mapping: "approximate", note: "EXR decode is public (AD-03): `aura3d assets add` accepts .exr and texture.load routes .exr URLs to rgba16f/rgba32f textures — feed environments.hdri({ texture: assets.<key> })." },
  { construct: "EXRLoader.load", target: "environments.hdri", engineImport: "environments", mapping: "approximate", note: "EXRLoader.load(url) collapses into environments.hdri({ texture: assets.<exrKey> }) — register the .exr via `aura3d assets add`; the raw decode lives on @aura3d/engine/assets (EXRLoader/parseEXR)." },
  { construct: "AudioLoader", ...portEntry("AudioLoader"), mapping: "exact",
    preview: { target: "AudioLoader", emit: "comment", engineImport: "AudioLoader", engineImportFrom: assetsSubpath, note: "@aura3d/engine/assets exports AudioLoader — it is an AssetManager loader whose ctor requires an AudioDecodeContext, not a standalone .load(url, onLoad); decode to AudioBuffer then wrap in AudioClip." } },
  { construct: "AudioLoader.load", ...portEntry("AudioLoader.load"), mapping: "exact",
    preview: { target: "assets", note: "audio decodes via AudioLoader over AssetManager (typed assets.<key>) or fetch + AudioContext.decodeAudioData into AudioClip (AU-04)." } },
  { construct: "FileLoader", ...portEntry("FileLoader"), mapping: "exact",
    preview: { target: "FileLoader", emit: "comment", engineImport: "FileLoader", engineImportFrom: assetsSubpath, note: "@aura3d/engine/assets exports FileLoader (ST-04) — a three-parity class (responseType/mimeType/withCredentials/requestHeader/path)." } },
  { construct: "FileLoader.load", ...portEntry("FileLoader.load"), mapping: "exact",
    preview: { target: "FileLoader", engineImport: "FileLoader", engineImportFrom: assetsSubpath, note: "FileLoader.load(url, onLoad?, onProgress?, onError?) is a real async fetch (ST-04) — three's signature, decoded per responseType." } },
  { construct: "ImageBitmapLoader", ...portEntry("ImageBitmapLoader"), mapping: "exact",
    preview: { target: "ImageBitmapLoader", emit: "comment", engineImport: "ImageBitmapLoader", engineImportFrom: assetsSubpath, note: "@aura3d/engine/assets exports ImageBitmapLoader (ST-04) — ctor takes ImageBitmapLoaderOptions, not a LoadingManager." } },
  { construct: "ImageBitmapLoader.load", ...portEntry("ImageBitmapLoader.load"), mapping: "exact",
    preview: { target: "ImageBitmapLoader", engineImport: "ImageBitmapLoader", engineImportFrom: assetsSubpath, note: "ImageBitmapLoader.load(url, onLoad?, onProgress?, onError?) resolves an ImageBitmap (ST-04)." } },
  { construct: "DataTextureLoader", target: "DataTextureLoader", emit: "comment", engineImport: "DataTextureLoader", engineImportFrom: assetsSubpath, mapping: "approximate", note: "@aura3d/engine/assets exports DataTextureLoader (ST-04) — typed-array texture payloads decoded over FileLoader." },
  { construct: "DataTextureLoader.load", target: "DataTextureLoader", engineImport: "DataTextureLoader", engineImportFrom: assetsSubpath, mapping: "approximate", note: "DataTextureLoader.load(url, onLoad?, onProgress?, onError?) resolves a DataTexture-like payload (ST-04)." },
  { construct: "LoadingManager", ...portEntry("LoadingManager"), mapping: "exact",
    preview: { target: "createAuraApp", emit: "comment", engineImport: "createAuraApp", note: "loading progress/error plumbing is public (ST-06): createAuraApp({ onAssetProgress, onAssetError }) over the shared asset manager." } },
  // AD-04 deliberate exclusions: convert offline to GLB (`aura3d assets add`).
  { construct: "FBXLoader", target: "model", emit: "comment", mapping: "approximate", note: "Use native FBX decode for supported assets. For a GLB workflow (AD-04): convert once with `aura3d assets convert walk.fbx --out walk.glb` (bounded importer, partial parity — read its diagnostics), register the GLB with `aura3d assets add`, then load it with model(assets.<typedKey>); see the .load row." },
  { construct: "FBXLoader.load", target: "model", engineImport: "model", mapping: "approximate", note: "loader.load(url) becomes model(assets.<typedKey>) after `aura3d assets convert walk.fbx --out walk.glb` and `aura3d assets add walk.glb`; materials, units and up-axis can differ from three's FBXLoader." },
  { construct: "MMDLoader", target: "", mapping: "none", note: "excluded (AD-04): convert MMD assets to GLB offline." },
  { construct: "MMDLoader.load", target: "", mapping: "none", note: "excluded (AD-04): convert MMD assets to GLB offline." },
  { construct: "PLYLoader", ...portEntry("PLYLoader"), mapping: "exact",
    preview: { target: "model", emit: "comment", note: "Use native PLY decode for supported assets. For a GLB workflow (AD-04): convert once with `aura3d assets convert scan.ply --out scan.glb` (bounded importer, partial parity — read its diagnostics), register the GLB with `aura3d assets add`, then load it with model(assets.<typedKey>); see the .load row." } },
  { construct: "PLYLoader.load", ...portEntry("PLYLoader.load"), mapping: "exact",
    preview: { target: "model", engineImport: "model", note: "loader.load(url) becomes model(assets.<typedKey>) after `aura3d assets convert scan.ply --out scan.glb` and `aura3d assets add scan.glb`; materials, units and up-axis can differ from three's PLYLoader." } },
  { construct: "STLLoader", ...portEntry("STLLoader"), mapping: "exact",
    preview: { target: "model", emit: "comment", note: "Use native STL decode for supported assets. For a GLB workflow (AD-04): convert once with `aura3d assets convert part.stl --out part.glb` (bounded importer, partial parity — read its diagnostics), register the GLB with `aura3d assets add`, then load it with model(assets.<typedKey>); see the .load row." } },
  { construct: "STLLoader.load", ...portEntry("STLLoader.load"), mapping: "exact",
    preview: { target: "model", engineImport: "model", note: "loader.load(url) becomes model(assets.<typedKey>) after `aura3d assets convert part.stl --out part.glb` and `aura3d assets add part.glb`; materials, units and up-axis can differ from three's STLLoader." } },
  { construct: "USDZLoader", target: "model", emit: "comment", mapping: "approximate", note: "Use native USDZ decode for supported assets. For a GLB workflow (AD-04): convert once with `aura3d assets convert scene.usdz --out scene.glb` (bounded importer, partial parity — read its diagnostics), register the GLB with `aura3d assets add`, then load it with model(assets.<typedKey>); see the .load row." },
  { construct: "USDZLoader.load", target: "model", engineImport: "model", mapping: "approximate", note: "loader.load(url) becomes model(assets.<typedKey>) after `aura3d assets convert scene.usdz --out scene.glb` and `aura3d assets add scene.glb`; materials, units and up-axis can differ from three's USDZLoader." },
  { construct: "ThreeMFLoader", target: "model", emit: "comment", mapping: "approximate", note: "Use native 3MF decode for supported assets. For a GLB workflow (AD-04): convert once with `aura3d assets convert part.3mf --out part.glb` (bounded importer, partial parity — read its diagnostics), register the GLB with `aura3d assets add`, then load it with model(assets.<typedKey>); see the .load row." },
  { construct: "ThreeMFLoader.load", target: "model", engineImport: "model", mapping: "approximate", note: "loader.load(url) becomes model(assets.<typedKey>) after `aura3d assets convert part.3mf --out part.glb` and `aura3d assets add part.glb`; materials, units and up-axis can differ from three's ThreeMFLoader." },
  { construct: "VOXLoader", target: "model", emit: "comment", mapping: "approximate", note: "Use native VOX decode for supported assets. For a GLB workflow (AD-04): convert once with `aura3d assets convert model.vox --out model.glb` (bounded importer, partial parity — read its diagnostics), register the GLB with `aura3d assets add`, then load it with model(assets.<typedKey>); see the .load row." },
  { construct: "VOXLoader.load", target: "model", engineImport: "model", mapping: "approximate", note: "loader.load(url) becomes model(assets.<typedKey>) after `aura3d assets convert model.vox --out model.glb` and `aura3d assets add model.glb`; materials, units and up-axis can differ from three's VOXLoader." },
  { construct: "ColladaLoader", target: "model", emit: "comment", mapping: "approximate", note: "Use native Collada decode for supported assets. For a GLB workflow (AD-04): convert once with `aura3d assets convert scene.dae --out scene.glb` (bounded importer, partial parity — read its diagnostics), register the GLB with `aura3d assets add`, then load it with model(assets.<typedKey>); see the .load row." },
  { construct: "ColladaLoader.load", target: "model", engineImport: "model", mapping: "approximate", note: "loader.load(url) becomes model(assets.<typedKey>) after `aura3d assets convert scene.dae --out scene.glb` and `aura3d assets add scene.glb`; materials, units and up-axis can differ from three's ColladaLoader." },
  { construct: "TDSLoader", target: "", mapping: "none", note: "excluded (AD-04): convert 3DS to GLB offline." },
  { construct: "AMFLoader", target: "", mapping: "none", note: "excluded (AD-04): convert AMF to GLB offline." },
  { construct: "IFCLoader", target: "", mapping: "none", note: "excluded (AD-04): convert IFC to GLB offline." },
  // AD-05 deliberate exclusions: bake offline.
  { construct: "GLTFExporter", target: "", mapping: "none", note: "excluded (AD-05): exporters are an offline concern; bake with gltf-transform/three in a build step." },
  { construct: "OBJExporter", target: "", mapping: "none", note: "excluded (AD-05): bake offline." },
  { construct: "PLYExporter", target: "", mapping: "none", note: "excluded (AD-05): bake offline." },
  { construct: "STLExporter", target: "", mapping: "none", note: "excluded (AD-05): bake offline." },
  { construct: "USDZExporter", target: "", mapping: "none", note: "excluded (AD-05): bake offline." },
  { construct: "DRACOExporter", target: "", mapping: "none", note: "excluded (AD-05): bake offline." },
  { construct: "ColladaExporter", target: "", mapping: "none", note: "excluded (AD-05): bake offline." },

  // ── Controls (three addons → @aura3d/engine/controls, SC-02) ─────────
  { construct: "OrbitControls", ...portEntry("OrbitControls"), mapping: "exact",
    preview: { target: "camera.orbit", engineImport: "camera", note: "OrbitControls target/damping maps to camera.orbit({ target, distance, fov }); the OrbitControls class also exists on @aura3d/engine/controls for a native-camera drive." } },
  { construct: "MapControls", ...portEntry("MapControls"), mapping: "exact",
    preview: { target: "MapControls", emit: "new", engineImport: "MapControls", engineImportFrom: controlsSubpath, note: "@aura3d/engine/controls exports MapControls; it drives an Aura camera-like rather than a three renderer." } },
  { construct: "TrackballControls", ...portEntry("TrackballControls"), mapping: "exact",
    preview: { target: "TrackballControls", emit: "new", engineImport: "TrackballControls", engineImportFrom: controlsSubpath, note: "@aura3d/engine/controls exports TrackballControls; camera/dom wiring differs (Aura camera-like)." } },
  { construct: "ArcballControls", target: "ArcballControls", emit: "new", engineImport: "ArcballControls", engineImportFrom: controlsSubpath, mapping: "approximate", note: "@aura3d/engine/controls exports ArcballControls; camera/dom wiring differs." },
  { construct: "FlyControls", target: "FlyControls", emit: "new", engineImport: "FlyControls", engineImportFrom: controlsSubpath, mapping: "approximate", note: "@aura3d/engine/controls exports FlyControls; update(dt) is driven by the app frame, not wall-clock." },
  { construct: "FirstPersonControls", target: "FirstPersonControls", emit: "new", engineImport: "FirstPersonControls", engineImportFrom: controlsSubpath, mapping: "approximate", note: "@aura3d/engine/controls exports FirstPersonControls; a PointerLockControlsEngine/FirstPersonControlsEngine variant also exists." },
  { construct: "PointerLockControls", target: "PointerLockControls", emit: "new", engineImport: "PointerLockControls", engineImportFrom: controlsSubpath, mapping: "approximate", note: "@aura3d/engine/controls exports PointerLockControls; look direction feeds an Aura camera-like." },
  { construct: "DragControls", target: "DragControls", emit: "new", engineImport: "DragControls", engineImportFrom: controlsSubpath, mapping: "approximate", note: "@aura3d/engine/controls exports DragControls but marks DRAG_CONTROLS_DEPRECATION — prefer InteractionControls/picking for object drags." },
  { construct: "TransformControls", target: "TransformControls", emit: "new", engineImport: "TransformControls", engineImportFrom: controlsSubpath, mapping: "approximate", note: "@aura3d/engine/controls exports TransformControls (gizmo); handles attach to Aura objects, not a three scene." },

  // ── Audio (AU) ───────────────────────────────────────────────────────
  { construct: "Audio", ...portEntry("Audio"), mapping: "exact",
    preview: { target: "AudioSource", emit: "comment", engineImport: "AudioSource", engineImportFrom: audioSubpath, note: "@aura3d/engine/audio AudioSource plays an AudioBuffer through an AudioBus — its ctor takes { clip, loop, context }, not a three listener; positional behaviour moves to PositionalEmitter." } },
  { construct: "AudioListener", ...portEntry("AudioListener"), mapping: "exact",
    preview: { target: "AudioListener", emit: "new", engineImport: "AudioListener", engineImportFrom: audioSubpath, note: "@aura3d/engine/audio AudioListener drives ctx.listener (AU-01): setTransform(position, forward, up) writes the pose into the bound context's native listener; SceneAudioBridge/listenerSync keep calling it per frame." } },
  { construct: "PositionalAudio", ...portEntry("PositionalAudio"), mapping: "exact",
    preview: { target: "PositionalEmitter", emit: "comment", engineImport: "PositionalEmitter", engineImportFrom: audioSubpath, note: "@aura3d/engine/audio PositionalEmitter exists — its ctor takes a PositionalEmitterOptions object (source/position/attenuation/doppler), not a three listener arg; the panner carries distanceModel, cone angles/outer gain and orientation, and spatial attenuation is applied once (AU-02, C10 fixed)." } },

  // ── Post / effects (AD-01) ───────────────────────────────────────────
  { construct: "EffectComposer", target: "effects", emit: "comment", engineImport: "effects", mapping: "approximate", note: "no composer object: the scene renders through the v2 post graph — express passes as effects.* scene nodes or app.addPostPass for custom GLSL." },
  { construct: "RenderPass", target: "scene", emit: "comment", mapping: "approximate", note: "the base render pass is implicit — carry its scene+camera into createAuraApp({ scene, camera }); no pass object is needed." },
  { construct: "UnrealBloomPass", target: "effects.bloom", engineImport: "effects", mapping: "approximate", note: "resolution is graph-owned; strength/radius/threshold map to effects.bloom({ intensity, radius, threshold })." },
  { construct: "BloomPass", ...portEntry("BloomPass"), mapping: "exact",
    preview: { target: "effects.bloom", engineImport: "effects", note: "three's legacy BloomPass approximates to effects.bloom." } },
  { construct: "SMAAPass", target: "effects.antiAlias", engineImport: "effects", mapping: "approximate", note: "Add effects.antiAlias({ mode: \"smaa\" }) to the scene. Aura3D uses its own edge detection and blending on WebGL2 and WebGPU, so compare rendered edges when porting." },
  { construct: "TAARenderPass", target: "effects.antiAlias", engineImport: "effects", mapping: "approximate", note: "TAA is an antiAlias mode: effects.antiAlias({ mode: \"taa\" }) — opaque rigid triangles only carry velocity." },
  { construct: "SSAARenderPass", target: "effects.antiAlias", engineImport: "effects", mapping: "approximate", note: "supersample AA has no post mode — MSAA lives at the framebuffer (createAuraApp antialias: \"msaa\"); post modes are fxaa/taa." },
  { construct: "BokehPass", target: "effects.depthOfField", engineImport: "effects", mapping: "approximate", note: "Bokeh focus/aperture/maxblur map to effects.depthOfField({ focus, aperture, maxBlur }); focus is a linear-distance fraction, not a physical f-stop." },
  { construct: "SSAOPass", target: "effects.ambientOcclusion", engineImport: "effects", mapping: "approximate", note: "SSAO maps to effects.ambientOcclusion." },
  { construct: "SAOPass", target: "effects.ambientOcclusion", engineImport: "effects", mapping: "approximate", note: "SAO maps to effects.ambientOcclusion." },
  { construct: "GTAOPass", target: "effects.ambientOcclusion", engineImport: "effects", mapping: "approximate", note: "GTAO maps to effects.ambientOcclusion." },
  { construct: "SSRPass", target: "effects.screenSpaceReflections", engineImport: "effects", mapping: "approximate", note: "SSR maps to effects.screenSpaceReflections." },
  { construct: "OutlinePass", target: "effects.outline", engineImport: "effects", mapping: "approximate", note: "OutlinePass maps to effects.outline({ color, width, threshold })." },
  { construct: "FilmPass", ...portEntry("FilmPass"), mapping: "exact",
    preview: { target: "effects.filmGrain", engineImport: "effects", note: "film grain + scanlines approximate to effects.filmGrain({ size, intensity, luminanceResponse })." } },
  { construct: "LUTPass", ...portEntry("LUTPass"), mapping: "exact",
    preview: { target: "effects.colorGrade", engineImport: "effects", note: "LUT color grading maps to effects.colorGrade({ lut }) (3D LUT texture slot)." } },
  { construct: "OutputPass", target: "output", emit: "comment", mapping: "approximate", note: "the output stage (tone mapping + sRGB) is built into the pipeline — set it via createAuraApp({ output: { toneMapping, exposure, dither } }) or app.setOutput." },
  { construct: "AdaptiveToneMappingPass", target: "output", emit: "comment", mapping: "approximate", note: "adaptive tone mapping maps to output options autoExposure ({ minEv, maxEv, speedUp, speedDown }) on createAuraApp/app.setOutput." },
  { construct: "ShaderPass", ...portEntry("ShaderPass"), mapping: "exact",
    preview: { target: "app.addPostPass", emit: "comment", note: "a GLSL ShaderPass maps to app.addPostPass({ name, insertAt, fragment: { glsl }, uniforms }) — real GPU path today (A3D_QR_POST default-on); an effects.shaderPass scene node is not yet public (SH-03)." } },
  { construct: "MaskPass", target: "effects.mask", emit: "comment", engineImport: "effects", mapping: "approximate", note: "effects.mask({ texture, invert, opacity }) blends the following native effects by the red channel of a texture until effects.clearMask(); three's MaskPass masks with a stencil render of (scene, camera), so render the mask into a texture first." },
  { construct: "ClearMaskPass", ...portEntry("ClearMaskPass"), mapping: "exact",
    preview: { target: "effects.clearMask", engineImport: "effects", note: "effects.clearMask() ends the region opened by effects.mask, as ClearMaskPass ends a MaskPass." } },
  { construct: "TexturePass", ...portEntry("TexturePass"), mapping: "exact",
    preview: { target: "effects.shaderPass", emit: "comment", engineImport: "effects", note: "a TexturePass becomes effects.shaderPass({ name, glsl: \"uniform sampler2D u_map; uniform float u_opacity; void main() { outColor = texture(u_map, v_uv) * u_opacity; }\", textures: { u_map: texture }, uniforms: { u_opacity } }); blend over the scene in the GLSL if the original pass was not the first." } },
  { construct: "SavePass", ...portEntry("SavePass"), mapping: "exact",
    preview: { target: "effects.shaderPass", emit: "comment", engineImport: "effects", note: "a SavePass becomes effects.shaderPass({ name, glsl: copy, saveAs: \"name\", swap: false }); later passes read it with reads: { u_saved: \"name\" } instead of sampling savePass.renderTarget.texture." } },
  { construct: "CopyPass", target: "effects.shaderPass", emit: "comment", engineImport: "effects", mapping: "approximate", note: "buffer copies are internal to the post graph — drop the pass; when the copy fed a later pass, use effects.shaderPass({ glsl: \"void main() { outColor = texture(u_color, v_uv); }\", saveAs, swap: false })." },
  { construct: "DotScreenPass", ...portEntry("DotScreenPass"), mapping: "exact",
    preview: { target: "effects.dotScreen", engineImport: "effects", note: "effects.dotScreen({ size, angle, strength }) is the native dot-screen pass; three's (center, angle, scale) map to angle and size (output pixels per cell), and the pattern centre is fixed." } },
  { construct: "HalftonePass", target: "effects.halftone", engineImport: "effects", mapping: "approximate", note: "effects.halftone({ size, angle, strength }) is the native halftone pass; three's per-channel rotations, shape and greyscale options have no equivalent." },
  { construct: "GlitchPass", target: "effects.glitch", engineImport: "effects", mapping: "approximate", note: "effects.glitch({ intensity, seed }) is the native glitch pass; it is seeded and deterministic, so three's random burst timing and goWild flag do not carry across." },
  { construct: "AfterimagePass", target: "effects.afterimage", engineImport: "effects", mapping: "approximate", note: "effects.afterimage({ decay }) is the native afterimage pass; three's damp (default 0.96) maps to decay (default 0.85)." },
  { construct: "Scene.overrideMaterial", target: "scene().overrideMaterial", emit: "comment", engineImport: "scene", mapping: "approximate", note: "scene.overrideMaterial = m → scene().overrideMaterial(material.*) (SG-10). Applies to primitives (incl. instanced/LOD), models and instances.mesh/batched.mesh at snapshot time; lines, points, sprites and procedural character parts keep their own materials, and nodes added at runtime after mount are not overridden. `scene.overrideMaterial = null` → `.overrideMaterial(null)`." },
  { construct: "Lensflare", target: "lights.lensFlare", emit: "comment", engineImport: "lights", mapping: "approximate", note: "THREE.Lensflare (+ light.add(lensflare)) → lights.lensFlare({ position | light: '<name>', elements }) (AD-15). Elements place with three's exact rule (ndc + -2·ndc·distance, size in px) as additive sprites; DIFFERENCE: three fades with a depth-buffer occlusion query, this does not — occlusion:'frustum' only hides it behind the camera and fades it toward the screen edge." },
  { construct: "LensflareElement", ...portEntry("LensflareElement"), mapping: "exact",
    preview: { target: "lights.lensFlare", emit: "comment", engineImport: "lights", note: "new LensflareElement(texture, size, distance, color) → one entry in lights.lensFlare({ elements: [{ texture, size, distance, color }] }); texture must be a texture.* handle (texture.load/data/canvas), omit it for the generated soft glow." } },
  { construct: "Reflector", target: "surfaces.mirror", emit: "comment", engineImport: "surfaces", mapping: "approximate", note: "surfaces.mirror({ size, resolution, tint, position }) is public (AD-15) — a live planar-reflection surface." },
  { construct: "GPUComputationRenderer", target: "compute.pipeline", engineImport: "compute", mapping: "none", note: "no automatic rewrite (AD-11): GPUComputationRenderer is a GLSL texture ping-pong; Aura3D compute (SH-04) is WGSL storage buffers — hand-port each variable to compute.pipeline + compute.buffer + compute.dispatch. WebGPU only: createAuraApp mounts WebGL2, so call compute.bind(renderer.device) from a Renderer.create({ backend: \"webgpu\" }) first or every call throws compute-requires-webgpu. Real-GPU execution is unit-tested against a fake GPUDevice only." },
  { construct: "ComputeNode", target: "compute.pipeline", engineImport: "compute", mapping: "none", note: "three/tsl compute(node, count) has no TSL-to-WGSL compiler behind it (SH-01 not built); write the kernel as WGSL and dispatch it with compute.pipeline + compute.buffer + compute.dispatch({ items }). WebGPU only (compute-requires-webgpu on WebGL2); WGSL is required, there is no GLSL compute path." },

  // ── Environment / PMREM (SH-07, AD-12) ───────────────────────────────
  { construct: "PMREMGenerator", target: "environments.capture", emit: "comment", engineImport: "environments", mapping: "approximate", note: "PMREMGenerator+fromScene collapses into environments.capture({ resolution, update, include }); fromEquirectangular+RGBELoader collapses into environments.hdri (SH-07, closed)." },
  { construct: "RoomEnvironment", target: "environments.neutral", engineImport: "environments", mapping: "approximate", note: "three's generated RoomEnvironment probe maps to environments.neutral() (code-generated room probe, background off by default)." },

  // ── Fog / atmosphere ─────────────────────────────────────────────────
  { construct: "Fog", ...portEntry("Fog"), mapping: "exact",
    preview: { target: "effects.fog", engineImport: "effects", note: "Fog(color, near, far) maps to effects.fog({ mode: 'linear', color, near, far, depth: 'view', interpolation: 'smooth' }). Replace the scene.fog assignment with scene.add(...) and enable A3D_QR_VFX_FOG if disabled." } },
  { construct: "FogExp2", ...portEntry("FogExp2"), mapping: "exact",
    preview: { target: "effects.fog", engineImport: "effects", note: "FogExp2(color, density) maps to effects.fog({ mode: 'exp2', color, density, depth: 'view', heightFalloff: 0 }). Replace the scene.fog assignment with scene.add(...) and enable A3D_QR_VFX_FOG if disabled." } },

  // ── Instancing / batching ────────────────────────────────────────────
  { construct: "InstancedMesh", ...portEntry("InstancedMesh"), mapping: "exact",
    preview: { target: "instances.box", engineImport: "instances", note: "InstancedMesh maps to instances.<shape matching the geometry>({ transforms }); the per-instance setMatrixAt/setColorAt handle ships as instances.mesh (SG-01)." } },
  { construct: "BatchedMesh", ...portEntry("BatchedMesh"), mapping: "exact",
    preview: { target: "batched.mesh", emit: "comment", engineImport: "batched", note: "batched.mesh({ maxInstances, maxVertices, geometries }) is public (SG-02) — addGeometry packs each input; setMatrixAt/setColorAt write the dense store." } },
  { construct: "InstancedBufferGeometry", target: "instances", emit: "comment", engineImport: "instances", mapping: "approximate", note: "instances.mesh exposes live per-instance writes (SG-01) — instanceMatrix/instanceColor buffer views + setMatrixAt/setColorAt on the real GPU path; arbitrary custom instanced attributes still have no slot." },

  // ── Lines / points / sprites ─────────────────────────────────────────
  { construct: "Line", ...portEntry("Line"), mapping: "exact",
    preview: { target: "lines.line", emit: "comment", engineImport: "lines", note: "lines.line({ positions }) is public (SG-06) — a polyline node; per-point colors and material options ride the spec." } },
  { construct: "LineLoop", ...portEntry("LineLoop"), mapping: "exact",
    preview: { target: "lines.loop", emit: "comment", engineImport: "lines", note: "lines.loop({ positions }) is public (SG-06) — a closed polyline node." } },
  { construct: "LineSegments", ...portEntry("LineSegments"), mapping: "exact",
    preview: { target: "lines.segments", emit: "comment", engineImport: "lines", note: "Pass independent segment pairs to lines.segments({ positions }). Add width for an expanded stroke and dashSize/gapSize for dashes." } },
  { construct: "Line2", ...portEntry("Line2"), mapping: "exact",
    preview: { target: "lines.fat", emit: "comment", engineImport: "lines", note: "Pass the ordered polyline positions to lines.fat({ positions, width, worldUnits }). Copy colors and dash settings from the geometry and material." } },
  { construct: "LineSegments2", ...portEntry("LineSegments2"), mapping: "exact",
    preview: { target: "lines.segments", emit: "comment", engineImport: "lines", note: "Pass independent endpoint pairs to lines.segments({ positions, width, worldUnits }). Copy colors and dash settings from the geometry and material." } },
  { construct: "LineGeometry", ...portEntry("LineGeometry"), mapping: "exact",
    preview: { target: "lines.fat", emit: "comment", note: "Pass setPositions and setColors data to the line node. For live changes use setGeometry and updateAttribute on a mounted handle." } },
  { construct: "LineSegmentsGeometry", ...portEntry("LineSegmentsGeometry"), mapping: "exact",
    preview: { target: "lines.segments", emit: "comment", note: "Pass setPositions data in independent endpoint pairs. Build triangle edges with geometry.wireframe and pass its positions to the line node." } },
  { construct: "Points", ...portEntry("Points"), mapping: "exact",
    preview: { target: "points", emit: "comment", engineImport: "points", note: "points({ positions, colors?, size, sizeAttenuation, map, alphaTest, transparent }) is public (SG-07)." } },
  { construct: "Sprite", ...portEntry("Sprite"), mapping: "exact",
    preview: { target: "sprites", emit: "comment", engineImport: "sprites", note: "sprites.sprite({ map, center, rotation, sizeAttenuation, color }) is public (SG-08) — a camera-facing billboard." } },

  // ── Math (SM) ────────────────────────────────────────────────────────
  { construct: "Vector2", target: "Vector2", emit: "new", engineImport: "Vector2", engineImportFrom: mathThreeSubpath, mapping: "exact", note: "Vector2 -> @aura3d/math/three Vector2. Mutates and returns `this` like three; every public r187 member is present and numerically equal (goldens from three@0.187.0, tests/unit/math/three-compat-parity.test.ts). Add `@aura3d/math` to the project's dependencies for the `@aura3d/math/three` import. fromImmutable()/toImmutable() cross into the immutable @aura3d/math class; node specs take AuraVec3 tuples, so pass `v.toArray()` there.", test: "tests/fixtures/migrate-three/cases.mjs#Vector2" },
  { construct: "Vector3", target: "Vector3", emit: "new", engineImport: "Vector3", engineImportFrom: mathThreeSubpath, mapping: "exact", note: "Vector3 -> @aura3d/math/three Vector3 (not a tuple): `v.add(w);` mutates as in three. Where the codemod sees a node-spec key (`position:`, `scale:` ...) or an argument of a construct it rewrites, it emits the [x, y, z] tuple instead. Mutates and returns `this` like three; every public r187 member is present and numerically equal (goldens from three@0.187.0, tests/unit/math/three-compat-parity.test.ts). Add `@aura3d/math` to the project's dependencies for the `@aura3d/math/three` import. fromImmutable()/toImmutable() cross into the immutable @aura3d/math class; node specs take AuraVec3 tuples, so pass `v.toArray()` there.", test: "tests/fixtures/migrate-three/cases.mjs#Vector3" },
  { construct: "Vector4", target: "Vector4", emit: "new", engineImport: "Vector4", engineImportFrom: mathThreeSubpath, mapping: "exact", note: "Vector4 -> @aura3d/math/three Vector4. Mutates and returns `this` like three; every public r187 member is present and numerically equal (goldens from three@0.187.0, tests/unit/math/three-compat-parity.test.ts). Add `@aura3d/math` to the project's dependencies for the `@aura3d/math/three` import. fromImmutable()/toImmutable() cross into the immutable @aura3d/math class; node specs take AuraVec3 tuples, so pass `v.toArray()` there.", test: "tests/fixtures/migrate-three/cases.mjs#Vector4" },
  { construct: "Quaternion", target: "Quaternion", emit: "new", engineImport: "Quaternion", engineImportFrom: mathThreeSubpath, mapping: "exact", note: "Quaternion -> @aura3d/math/three Quaternion, including the _onChange callback hook. Mutates and returns `this` like three; every public r187 member is present and numerically equal (goldens from three@0.187.0, tests/unit/math/three-compat-parity.test.ts). Add `@aura3d/math` to the project's dependencies for the `@aura3d/math/three` import. fromImmutable()/toImmutable() cross into the immutable @aura3d/math class; node specs take AuraVec3 tuples, so pass `v.toArray()` there.", test: "tests/fixtures/migrate-three/cases.mjs#Quaternion" },
  { construct: "Euler", target: "Euler", emit: "new", engineImport: "Euler", engineImportFrom: mathThreeSubpath, mapping: "exact", note: "Euler -> @aura3d/math/three Euler (all six orders, _onChange hook), not a rotation tuple; a `rotation:` key or a rewritten construct's argument gets the [x, y, z] tuple (non-XYZ orders are flagged). Mutates and returns `this` like three; every public r187 member is present and numerically equal (goldens from three@0.187.0, tests/unit/math/three-compat-parity.test.ts). Add `@aura3d/math` to the project's dependencies for the `@aura3d/math/three` import. fromImmutable()/toImmutable() cross into the immutable @aura3d/math class; node specs take AuraVec3 tuples, so pass `v.toArray()` there.", test: "tests/fixtures/migrate-three/cases.mjs#Euler" },
  { construct: "Matrix3", target: "Matrix3", emit: "new", engineImport: "Matrix3", engineImportFrom: mathThreeSubpath, mapping: "exact", note: "Matrix3 -> @aura3d/math/three Matrix3 (set() is row-major, elements column-major, as in three; the r187-deprecated scale/rotate/translate keep their premultiply semantics and warn once). Mutates and returns `this` like three; every public r187 member is present and numerically equal (goldens from three@0.187.0, tests/unit/math/three-compat-parity.test.ts). Add `@aura3d/math` to the project's dependencies for the `@aura3d/math/three` import. fromImmutable()/toImmutable() cross into the immutable @aura3d/math class; node specs take AuraVec3 tuples, so pass `v.toArray()` there.", test: "tests/fixtures/migrate-three/cases.mjs#Matrix3" },
  { construct: "Matrix4", target: "Matrix4", emit: "new", engineImport: "Matrix4", engineImportFrom: mathThreeSubpath, mapping: "exact", note: "Matrix4 -> @aura3d/math/three Matrix4 (set() is row-major, elements column-major, as in three; compose/decompose/makePerspective/makeOrthographic/lookAt included). Mutates and returns `this` like three; every public r187 member is present and numerically equal (goldens from three@0.187.0, tests/unit/math/three-compat-parity.test.ts). Add `@aura3d/math` to the project's dependencies for the `@aura3d/math/three` import. fromImmutable()/toImmutable() cross into the immutable @aura3d/math class; node specs take AuraVec3 tuples, so pass `v.toArray()` there.", test: "tests/fixtures/migrate-three/cases.mjs#Matrix4" },
  { construct: "Box3", target: "Box3", emit: "new", engineImport: "Box3", engineImportFrom: mathThreeSubpath, mapping: "exact", note: "Box3 -> @aura3d/math/three Box3. The pure-math members are exact. setFromObject/expandByObject walk three-shaped duck objects (updateWorldMatrix, matrixWorld, children, geometry.getAttribute); Aura3D scene nodes are not three Object3D instances, so for a node use setFromPoints over its bounds corners or the node's bounds provider instead. Mutates and returns `this` like three; every public r187 member is present and numerically equal (goldens from three@0.187.0, tests/unit/math/three-compat-parity.test.ts). Add `@aura3d/math` to the project's dependencies for the `@aura3d/math/three` import. fromImmutable()/toImmutable() cross into the immutable @aura3d/math class; node specs take AuraVec3 tuples, so pass `v.toArray()` there.", test: "tests/fixtures/migrate-three/cases.mjs#Box3" },
  { construct: "Sphere", target: "Sphere", emit: "new", engineImport: "Sphere", engineImportFrom: mathThreeSubpath, mapping: "exact", note: "Sphere -> @aura3d/math/three Sphere (radius -1 is the empty sentinel, as in three). Mutates and returns `this` like three; every public r187 member is present and numerically equal (goldens from three@0.187.0, tests/unit/math/three-compat-parity.test.ts). Add `@aura3d/math` to the project's dependencies for the `@aura3d/math/three` import. fromImmutable()/toImmutable() cross into the immutable @aura3d/math class; node specs take AuraVec3 tuples, so pass `v.toArray()` there.", test: "tests/fixtures/migrate-three/cases.mjs#Sphere" },
  { construct: "Plane", target: "Plane", emit: "new", engineImport: "Plane", engineImportFrom: mathThreeSubpath, mapping: "exact", note: "Plane -> @aura3d/math/three Plane (the constructor and setters do not normalize, as in three; misses return null). intersectLine/intersectsLine read `start`, `end` and `delta(target)`: a `{ start, end, delta }` line or the immutable @aura3d/math Line3 both work (Line3 through a type cast, pinned by tests/unit/math/three-compat-line3.test.ts). Mutates and returns `this` like three; every public r187 member is present and numerically equal (goldens from three@0.187.0, tests/unit/math/three-compat-parity.test.ts). Add `@aura3d/math` to the project's dependencies for the `@aura3d/math/three` import. fromImmutable()/toImmutable() cross into the immutable @aura3d/math class; node specs take AuraVec3 tuples, so pass `v.toArray()` there.", test: "tests/fixtures/migrate-three/cases.mjs#Plane" },
  { construct: "Ray", target: "Ray", emit: "new", engineImport: "Ray", engineImportFrom: mathThreeSubpath, mapping: "exact", note: "Ray -> @aura3d/math/three Ray (misses return null, as in three; the immutable Ray returns undefined). Mutates and returns `this` like three; every public r187 member is present and numerically equal (goldens from three@0.187.0, tests/unit/math/three-compat-parity.test.ts). Add `@aura3d/math` to the project's dependencies for the `@aura3d/math/three` import. fromImmutable()/toImmutable() cross into the immutable @aura3d/math class; node specs take AuraVec3 tuples, so pass `v.toArray()` there.", test: "tests/fixtures/migrate-three/cases.mjs#Ray" },
  { construct: "Frustum", target: "Frustum", emit: "new", engineImport: "Frustum", engineImportFrom: mathThreeSubpath, mapping: "exact", note: "Frustum -> @aura3d/math/three Frustum (plane order right, left, bottom, top, far, near; WebGL and WebGPU clip depth and reversed depth supported). Mutates and returns `this` like three; every public r187 member is present and numerically equal (goldens from three@0.187.0, tests/unit/math/three-compat-parity.test.ts). Add `@aura3d/math` to the project's dependencies for the `@aura3d/math/three` import. fromImmutable()/toImmutable() cross into the immutable @aura3d/math class; node specs take AuraVec3 tuples, so pass `v.toArray()` there.", test: "tests/fixtures/migrate-three/cases.mjs#Frustum" },
  { construct: "Color", target: "Color", emit: "new", engineImport: "Color", engineImportFrom: mathThreeSubpath, mapping: "exact", note: "Color -> @aura3d/math/three Color in the linear-sRGB working space (hex and CSS strings convert from sRGB, getStyle/getHex convert back; ColorManagement mirrors r187 for srgb and srgb-linear). Material and light options still take hex strings: the codemod emits the hex string itself where it sees an option site (a rewritten construct's argument, `scene.background =`, a `color:` key), and keeps the class everywhere else, where you pass `#${color.getHexString()}`. Mutates and returns `this` like three; every public r187 member is present and numerically equal (goldens from three@0.187.0, tests/unit/math/three-compat-parity.test.ts). Add `@aura3d/math` to the project's dependencies for the `@aura3d/math/three` import. fromImmutable()/toImmutable() cross into the immutable @aura3d/math class; node specs take AuraVec3 tuples, so pass `v.toArray()` there.", test: "tests/fixtures/migrate-three/cases.mjs#Color" },
  { construct: "Spherical", target: "Spherical", emit: "comment", engineImportFrom: mathSubpath, engineImport: "Spherical", mapping: "exact", note: "@aura3d/engine/math exports Spherical — radius/phi/theta with setFromCartesianCoords/makeSafe (SM-01). Public method set and numerics equal three r187's (fixture).", test: "tests/fixtures/migrate-three/cases.mjs#Spherical" },
  { construct: "Cylindrical", target: "Cylindrical", emit: "comment", engineImportFrom: mathSubpath, engineImport: "Cylindrical", mapping: "exact", note: "@aura3d/engine/math exports Cylindrical — radius/theta/y with setFromCartesianCoords (SM-01). Public method set and numerics equal three r187's (fixture).", test: "tests/fixtures/migrate-three/cases.mjs#Cylindrical" },
  { construct: "Line3", target: "Line3", emit: "comment", engineImportFrom: mathSubpath, engineImport: "Line3", mapping: "exact", note: "@aura3d/engine/math exports Line3 — start/end with closestPointToPoint/delta/at (SM-01). Public method set and numerics equal three r187's (fixture).", test: "tests/fixtures/migrate-three/cases.mjs#Line3" },
  { construct: "Triangle", target: "Triangle", emit: "new", engineImport: "Triangle", engineImportFrom: mathThreeSubpath, mapping: "exact", note: "Triangle -> @aura3d/math/three Triangle (statics getNormal/getBarycoord/containsPoint/getInterpolation/isFrontFacing included). Mutates and returns `this` like three; every public r187 member is present and numerically equal (goldens from three@0.187.0, tests/unit/math/three-compat-parity.test.ts). Add `@aura3d/math` to the project's dependencies for the `@aura3d/math/three` import. fromImmutable()/toImmutable() cross into the immutable @aura3d/math class; node specs take AuraVec3 tuples, so pass `v.toArray()` there.", test: "tests/fixtures/migrate-three/cases.mjs#Triangle" },
  { construct: "MathUtils", target: "MathUtils", emit: "comment", engineImportFrom: mathSubpath, engineImport: "MathUtils", mapping: "exact", note: "@aura3d/engine/math exports the MathUtils namespace — degToRad/damp/mapLinear/seededRandom/generateUUID/… (SM-04). Public method set and numerics equal three r187's (fixture).", test: "tests/fixtures/migrate-three/cases.mjs#MathUtils" },
  { construct: "SphericalHarmonics3", target: "SphericalHarmonics3", emit: "comment", engineImportFrom: mathSubpath, engineImport: "SphericalHarmonics3", mapping: "exact", note: "@aura3d/engine/math exports SphericalHarmonics3 — getBasisAt/getIrradianceAt/lerp over the 9 coefficients (SM-04). Public method set and numerics equal three r187's, including the getBasisAt(normal, target) out-parameter (fixture).", test: "tests/fixtures/migrate-three/cases.mjs#SphericalHarmonics3" },
  { construct: "Octree", target: "Octree", emit: "comment", engineImportFrom: mathSubpath, engineImport: "Octree", mapping: "approximate", note: "@aura3d/engine/math exports Octree — fromTriangles plus capsuleIntersect/sphereIntersect/rayIntersect sweeps (AD-14). addTriangle/build and sphere/capsule/ray intersect follow three's API; the 5.0 independent boxIntersect resolves the deepest contact first, so its push-out normal can differ from three r187's where a box touches several triangles; fromGraphNode(group) is absent (no three scene graph) - use fromTriangles/fromPositions." },
  { construct: "ConvexGeometry", target: "ConvexHull", emit: "comment", engineImportFrom: mathSubpath, engineImport: "ConvexHull", mapping: "approximate", note: "ConvexHull ships on @aura3d/engine/math (AD-07) — setFromPoints computes the hull; wrap the result in geometry.custom for a renderable node." },

  // ── Curves (SM-02) ───────────────────────────────────────────────────
  { construct: "CatmullRomCurve3", target: "CatmullRomCurve3", emit: "comment", engineImportFrom: mathSubpath, engineImport: "CatmullRomCurve3", mapping: "exact", note: "@aura3d/engine/math exports CatmullRomCurve3 — a 1:1 port (points, closed, curveType, tension); L3 delivered the curve family via the math barrel — there is no engine-root curve.* namespace. Numerics equal three r187's (fixture); no copy() method - construct a new curve instead.", test: "tests/fixtures/migrate-three/cases.mjs#CatmullRomCurve3" },
  { construct: "CubicBezierCurve3", target: "CubicBezierCurve3", emit: "comment", engineImportFrom: mathSubpath, engineImport: "CubicBezierCurve3", mapping: "exact", note: "@aura3d/engine/math exports CubicBezierCurve3 (v0, v1, v2, v3) — a 1:1 port (SM-02). Numerics equal three r187's (fixture); no copy() method - construct a new curve instead.", test: "tests/fixtures/migrate-three/cases.mjs#CubicBezierCurve3" },
  { construct: "CubicBezierCurve", target: "CubicBezierCurve", emit: "comment", engineImportFrom: mathSubpath, engineImport: "CubicBezierCurve", mapping: "exact", note: "@aura3d/engine/math exports CubicBezierCurve (v0..v3 Vector2s) — a 1:1 port (SM-02). Numerics equal three r187's (fixture); no copy() method - construct a new curve instead.", test: "tests/fixtures/migrate-three/cases.mjs#CubicBezierCurve" },
  { construct: "QuadraticBezierCurve3", target: "QuadraticBezierCurve3", emit: "comment", engineImportFrom: mathSubpath, engineImport: "QuadraticBezierCurve3", mapping: "exact", note: "@aura3d/engine/math exports QuadraticBezierCurve3 (v0, v1, v2) — a 1:1 port (SM-02). Numerics equal three r187's (fixture); no copy() method - construct a new curve instead.", test: "tests/fixtures/migrate-three/cases.mjs#QuadraticBezierCurve3" },
  { construct: "QuadraticBezierCurve", target: "QuadraticBezierCurve", emit: "comment", engineImportFrom: mathSubpath, engineImport: "QuadraticBezierCurve", mapping: "exact", note: "@aura3d/engine/math exports QuadraticBezierCurve (v0..v2 Vector2s) — a 1:1 port (SM-02). Numerics equal three r187's (fixture); no copy() method - construct a new curve instead.", test: "tests/fixtures/migrate-three/cases.mjs#QuadraticBezierCurve" },
  { construct: "LineCurve3", target: "LineCurve3", emit: "comment", engineImportFrom: mathSubpath, engineImport: "LineCurve3", mapping: "exact", note: "@aura3d/engine/math exports LineCurve3 (v1, v2) — a 1:1 port (SM-02). Numerics equal three r187's (fixture); no copy() method - construct a new curve instead.", test: "tests/fixtures/migrate-three/cases.mjs#LineCurve3" },
  { construct: "LineCurve", target: "LineCurve", emit: "comment", engineImportFrom: mathSubpath, engineImport: "LineCurve", mapping: "exact", note: "@aura3d/engine/math exports LineCurve (v1, v2 Vector2s) — a 1:1 port (SM-02). Numerics equal three r187's (fixture); no copy() method - construct a new curve instead.", test: "tests/fixtures/migrate-three/cases.mjs#LineCurve" },
  { construct: "SplineCurve", target: "SplineCurve", emit: "comment", engineImportFrom: mathSubpath, engineImport: "SplineCurve", mapping: "exact", note: "@aura3d/engine/math exports SplineCurve (points) — a 1:1 port (SM-02). Numerics equal three r187's (fixture); no copy() method - construct a new curve instead.", test: "tests/fixtures/migrate-three/cases.mjs#SplineCurve" },
  { construct: "EllipseCurve", target: "EllipseCurve", emit: "comment", engineImportFrom: mathSubpath, engineImport: "EllipseCurve", mapping: "exact", note: "@aura3d/engine/math exports EllipseCurve (aX, aY, xRadius, yRadius, aStartAngle, aEndAngle, aClockwise, aRotation) — a 1:1 port (SM-02). Numerics equal three r187's (fixture); no copy() method - construct a new curve instead.", test: "tests/fixtures/migrate-three/cases.mjs#EllipseCurve" },
  { construct: "ArcCurve", target: "ArcCurve", emit: "comment", engineImportFrom: mathSubpath, engineImport: "ArcCurve", mapping: "exact", note: "@aura3d/engine/math exports ArcCurve (aX, aY, aRadius, aStartAngle, aEndAngle, aClockwise) — a 1:1 port (SM-02). Numerics equal three r187's (fixture); no copy() method - construct a new curve instead.", test: "tests/fixtures/migrate-three/cases.mjs#ArcCurve" },
  { construct: "CurvePath", target: "CurvePath", emit: "comment", engineImportFrom: mathSubpath, engineImport: "CurvePath", mapping: "exact", note: "@aura3d/engine/math exports CurvePath — chained curves with shared arc-length getPoint/getLength (SM-02). Numerics equal three r187's (fixture); no copy() method - construct a new curve instead.", test: "tests/fixtures/migrate-three/cases.mjs#CurvePath" },
  { construct: "Path", target: "Path", emit: "comment", engineImportFrom: mathSubpath, engineImport: "Path", mapping: "exact", note: "@aura3d/engine/math exports Path — moveTo/lineTo/quadraticCurveTo/bezierCurveTo/splineThru/arc/absarc/ellipse/absellipse (SM-02); consumed by primitives.shape/extrude. Numerics equal three r187's (fixture); no copy() method - construct a new curve instead.", test: "tests/fixtures/migrate-three/cases.mjs#Path" },
  { construct: "Shape", target: "Shape", emit: "comment", engineImportFrom: mathSubpath, engineImport: "Shape", mapping: "exact", note: "@aura3d/engine/math exports Shape — Path with holes + extractPoints (SM-02); consumed by primitives.shape/extrude. Numerics equal three r187's (fixture); no copy() method - construct a new curve instead.", test: "tests/fixtures/migrate-three/cases.mjs#Shape" },

  // ── Runtime / cameras / render targets ───────────────────────────────
  { construct: "VRButton.createButton", target: "xr.button", emit: "comment", engineImport: "xr", mapping: "approximate", note: "VRButton.createButton(renderer) maps to xr.button({ app, mode: \"immersive-vr\" }) (SC-04): append the returned `.element`. The device path (setExternalFramebuffer + persistent setViewport) now exists and the session flow is verified end to end against the independent iwer WebXR emulator in remote Chromium (software WebGL2); real-headset behaviour, frame pacing and the opaque-framebuffer path are untested." },
  { construct: "ARButton.createButton", target: "xr.button", emit: "comment", engineImport: "xr", mapping: "approximate", note: "ARButton.createButton(renderer, init) maps to xr.button({ app, mode: \"immersive-ar\", sessionInit }) (SC-04). The device path now exists and the session flow is verified against the iwer emulator (not a headset); AR passthrough compositing and hit-test source setup are not implemented." },
  { construct: "WebXRManager", target: "app.xr", emit: "comment", mapping: "approximate", note: "renderer.xr.* maps to app.xr (SC-04): enter()/exit()/isPresenting/on(\"sessionstart\"|\"sessionend\"|\"frame\"). There is no renderer.xr.enabled flag, no setAnimationLoop hand-off and no getController/getHand objects; read controller and hand state from app.xr.lastSample. Verified against the iwer emulator, not a headset; see VRButton.createButton." },
  { construct: "Clock", target: "Clock", emit: "comment", engineImport: "Clock", mapping: "exact", note: "Clock is public at the engine root (SR-06) — a three-parity port: getDelta/getElapsedTime/start/stop/running/elapsedTime/autoStart over the frame loop. Public methods and numerics equal three r187's, including start() restarting elapsedTime and new Clock(false) (fixture).", test: "tests/fixtures/migrate-three/cases.extra.mjs#Clock" },
  { construct: "Raycaster", target: "raycast", emit: "comment", engineImport: "raycast", mapping: "approximate", note: "raycast({ origin, direction } | { camera, ndc }, { targets, nodes, layers, near, far, firstHitOnly }) is public (SR-03) — raycastFirst returns the nearest hit; AABB targets today, mesh-exact via raycastMesh." },
  { construct: "Layers", ...portEntry("Layers"), mapping: "exact",
    preview: { target: "layers", emit: "comment", note: "reserved for a layers namespace — node specs take `layers` bitmasks, runtime handles expose AuraLayerMask (set/enable/disable/toggle/test), and raycast filters on layers (SR-04); the camera-side layer mask is not yet public." } },
  { construct: "WebGLRenderTarget", ...portEntry("WebGLRenderTarget"), mapping: "exact",
    preview: { target: "RenderTarget", emit: "comment", note: "RenderTarget + renderer.render({ target }) are public (SH-06) on @aura3d/engine/renderer — device.createRenderTarget(descriptor) allocates (dimension/layers/depth/samples options)." } },
  { construct: "WebGLCubeRenderTarget", ...portEntry("WebGLCubeRenderTarget"), mapping: "exact",
    preview: { target: "RenderTarget", emit: "comment", note: "cube targets are public (SH-06): RenderTargetDescriptor dimension \"cube\" + Renderer.renderProbeFace — feeds cameras.cube envMap captures." } },
  { construct: "WebGL3DRenderTarget", ...portEntry("WebGL3DRenderTarget"), mapping: "exact",
    preview: { target: "RenderTarget", emit: "comment", note: "createRenderTarget(renderer, { width, height, dimension: \"3d\", layers: depth, depth: false }) allocates one colour volume; render each slice through target.layerTargets[z] and sample target.colorTexture as a 3D texture. Colour only, single-sample, one mip." } },
  { construct: "WebGLArrayRenderTarget", ...portEntry("WebGLArrayRenderTarget"), mapping: "exact",
    preview: { target: "RenderTarget", emit: "comment", note: "2D-array targets are public (SH-06): RenderTargetDescriptor dimension \"2d-array\" + layers on @aura3d/engine/renderer." } },
  { construct: "CubeCamera", ...portEntry("CubeCamera"), mapping: "exact",
    preview: { target: "cameras.cube", emit: "comment", engineImport: "cameras", note: "cameras.cube({ resolution, near, far, updateEvery, position }) is public (SC-01) — renders through Renderer.renderProbeFace; consume via material.*({ envMap: { cubeCamera: name } })." } },
  { construct: "ArrayCamera", ...portEntry("ArrayCamera"), mapping: "exact",
    preview: { target: "cameras.array", emit: "comment", engineImport: "cameras", note: "cameras.array({ cameras: [{ camera?, viewport }] }) renders the scene once per entry into its viewport (SC-01). Viewports are fractions of the target in [0, 1] (origin bottom-left), not three's pixel Vector4; sub-camera overrides inherit the scene camera; not supported with postprocess; the first view clears the whole target and later views share depth." } },
  { construct: "StereoCamera", ...portEntry("StereoCamera"), mapping: "exact",
    preview: { target: "cameras.stereo", emit: "comment", engineImport: "cameras", note: "cameras.stereo({ eyeSeparation, focus, fov, aspect, zoom, layout }) uses three's StereoCamera.update off-axis maths (eye matrices equal three's within 1e-6) and renders left/right eyes into viewport halves of the target (SC-01). `eyeSep` becomes `eyeSeparation`; the three `aspect` multiplier defaults to 0.5 side-by-side; requires a perspective scene camera and is not supported with postprocess." } },

  // ── Helpers (SC-03) ──────────────────────────────────────────────────
  { construct: "AxesHelper", ...portEntry("AxesHelper"), mapping: "exact",
    preview: { target: "helpers.axes", emit: "comment", engineImport: "helpers", note: "helpers.axes({ size }) is public (SC-03) — every glyph is a real line-segment node." } },
  { construct: "GridHelper", ...portEntry("GridHelper"), mapping: "exact",
    preview: { target: "helpers.grid", emit: "comment", engineImport: "helpers", note: "helpers.grid({ size, divisions, colorCenterLine, colorGrid }) is public (SC-03)." } },
  { construct: "PolarGridHelper", ...portEntry("PolarGridHelper"), mapping: "exact",
    preview: { target: "helpers.polarGrid", emit: "comment", engineImport: "helpers", note: "helpers.polarGrid is public (SC-03) — a polar line-segment grid node." } },
  { construct: "BoxHelper", ...portEntry("BoxHelper"), mapping: "exact",
    preview: { target: "helpers.box", emit: "comment", engineImport: "helpers", note: "helpers.box is public (SC-03) — an object-bounds wireframe box." } },
  { construct: "Box3Helper", ...portEntry("Box3Helper"), mapping: "exact",
    preview: { target: "helpers.box3", emit: "comment", engineImport: "helpers", note: "helpers.box3 is public (SC-03) — a Box3 wireframe node." } },
  { construct: "CameraHelper", ...portEntry("CameraHelper"), mapping: "exact",
    preview: { target: "helpers.camera", emit: "comment", engineImport: "helpers", note: "helpers.camera is public (SC-03) — a camera-frustum glyph node." } },
  { construct: "DirectionalLightHelper", ...portEntry("DirectionalLightHelper"), mapping: "exact",
    preview: { target: "helpers.directionalLight", emit: "comment", engineImport: "helpers", note: "helpers.directionalLight is public (SC-03) — light direction glyph node." } },
  { construct: "HemisphereLightHelper", target: "helpers.hemisphereLight", emit: "comment", engineImport: "helpers", mapping: "approximate", note: "helpers.hemisphereLight({ position, size, skyColor, groundColor }) draws the sky/ground glyph from explicit options; to follow a live light use helpers.lightOf(app, id)." },
  { construct: "PointLightHelper", ...portEntry("PointLightHelper"), mapping: "exact",
    preview: { target: "helpers.pointLight", emit: "comment", engineImport: "helpers", note: "helpers.pointLight is public (SC-03) — point-light glyph node." } },
  { construct: "SpotLightHelper", ...portEntry("SpotLightHelper"), mapping: "exact",
    preview: { target: "helpers.spotLight", emit: "comment", engineImport: "helpers", note: "helpers.spotLight is public (SC-03) — spot cone glyph node." } },
  { construct: "SkeletonHelper", target: "helpers.skeleton", emit: "comment", engineImport: "helpers", mapping: "approximate", note: "helpers.skeleton is public (SC-03) — bone-wire glyph node." },
  { construct: "ArrowHelper", target: "helpers.arrow", emit: "comment", engineImport: "helpers", mapping: "approximate", note: "helpers.arrow is public (SC-03) — direction arrow glyph node." },
  { construct: "PlaneHelper", target: "helpers.plane", emit: "comment", engineImport: "helpers", mapping: "approximate", note: "helpers.plane({ normal, constant, size, color }) draws the plane square, diagonals and normal tick; pass plane.normal and plane.constant instead of the Plane object." },

  // ── Animation ────────────────────────────────────────────────────────
  { construct: "AnimationMixer", ...portEntry("AnimationMixer"), mapping: "exact",
    preview: { target: "AnimationController", emit: "comment", engineImport: "AnimationController", note: "the mixer folds into AnimationController over the model asset; crossfade/retarget survive as controller methods (SA-01 mostly closed)." } },
  { construct: "AnimationObjectGroup", ...portEntry("AnimationObjectGroup"), mapping: "exact",
    preview: { target: "AnimationObjectGroup", emit: "comment", engineImport: "AnimationObjectGroup", engineImportFrom: animationSubpath, note: "AnimationObjectGroup is public on @aura3d/engine/animation (SA-02) — same add/remove/uncache semantics as three." } },
  { construct: "AnimationUtils", target: "AnimationUtils", emit: "comment", engineImport: "AnimationUtils", engineImportFrom: animationSubpath, mapping: "approximate", note: "AnimationUtils is public on @aura3d/engine/animation (SA-06) — subclip/optimize/merge/makeClipAdditive and helpers." },
  { construct: "KeyframeTrack", ...portEntry("KeyframeTrack"), mapping: "exact",
    preview: { target: "AnimationTrack", emit: "comment", engineImport: "AnimationTrack", engineImportFrom: animationSubpath, note: "three's KeyframeTrack base maps to AnimationTrack on @aura3d/engine/animation (SM-03); concrete tracks are the same-name factories below." } },
  { construct: "NumberKeyframeTrack", ...portEntry("NumberKeyframeTrack"), mapping: "exact",
    preview: { target: "NumberKeyframeTrack", emit: "comment", engineImport: "NumberKeyframeTrack", engineImportFrom: animationSubpath, note: "NumberKeyframeTrack is public on @aura3d/engine/animation (SM-03) — a same-name factory (target, times, values, interpolation) returning AnimationTrack<number>; drop the `new`. Sampled values equal three r187's interpolants at 11 probe times (fixture); the API differs: track.sample(t) replaces createInterpolant().evaluate(t) and keyframes[] replaces times/values." } },
  { construct: "VectorKeyframeTrack", ...portEntry("VectorKeyframeTrack"), mapping: "exact",
    preview: { target: "VectorKeyframeTrack", emit: "comment", engineImport: "VectorKeyframeTrack", engineImportFrom: animationSubpath, note: "VectorKeyframeTrack is public on @aura3d/engine/animation (SM-03) — a same-name factory returning AnimationTrack<Vec3>; drop the `new`. Sampled values equal three r187's interpolants at 11 probe times (fixture); the API differs: track.sample(t) replaces createInterpolant().evaluate(t) and keyframes[] replaces times/values." } },
  { construct: "ColorKeyframeTrack", ...portEntry("ColorKeyframeTrack"), mapping: "exact",
    preview: { target: "ColorKeyframeTrack", emit: "comment", engineImport: "ColorKeyframeTrack", engineImportFrom: animationSubpath, note: "ColorKeyframeTrack is public on @aura3d/engine/animation (SM-03) — a same-name factory returning AnimationTrack<Vec3>; drop the `new`. Sampled values equal three r187's interpolants at 11 probe times (fixture); the API differs: track.sample(t) replaces createInterpolant().evaluate(t) and keyframes[] replaces times/values." } },
  { construct: "QuaternionKeyframeTrack", ...portEntry("QuaternionKeyframeTrack"), mapping: "exact",
    preview: { target: "QuaternionKeyframeTrack", emit: "comment", engineImport: "QuaternionKeyframeTrack", engineImportFrom: animationSubpath, note: "QuaternionKeyframeTrack is public on @aura3d/engine/animation (SM-03) — a same-name factory returning AnimationTrack<Quat>; drop the `new`. Sampled values equal three r187's interpolants at 11 probe times (fixture); the API differs: track.sample(t) replaces createInterpolant().evaluate(t) and keyframes[] replaces times/values." } },
  { construct: "BooleanKeyframeTrack", ...portEntry("BooleanKeyframeTrack"), mapping: "exact",
    preview: { target: "BooleanKeyframeTrack", emit: "comment", engineImport: "BooleanKeyframeTrack", engineImportFrom: animationSubpath, note: "BooleanKeyframeTrack is public on @aura3d/engine/animation (SM-03) — a same-name factory returning AnimationTrack<boolean>; drop the `new`. Sampled values equal three r187's interpolants at 11 probe times, including exactly at keyframe times (fixture); the API differs: track.sample(t) replaces createInterpolant().evaluate(t) and keyframes[] replaces times/values." } },
  { construct: "StringKeyframeTrack", ...portEntry("StringKeyframeTrack"), mapping: "exact",
    preview: { target: "StringKeyframeTrack", emit: "comment", engineImport: "StringKeyframeTrack", engineImportFrom: animationSubpath, note: "StringKeyframeTrack is public on @aura3d/engine/animation (SM-03) — a same-name factory returning AnimationTrack<string>; drop the `new`. Sampled values equal three r187's interpolants at 11 probe times, including exactly at keyframe times (fixture); the API differs: track.sample(t) replaces createInterpolant().evaluate(t) and keyframes[] replaces times/values." } },

];

const byConstruct = new Map<string, ThreeMapping>(THREE_TO_A3D_MAPPINGS.map((m) => [m.construct, m]));

export function threeMappingFor(construct: string): ThreeMapping | undefined {
  return byConstruct.get(construct);
}

/** Keep manual suggestions separate from automatic constructor substitutions. */
export function threePreviewFor(construct: string): ThreeMapping | undefined {
  const entry = threeMappingFor(construct);
  return entry?.preview ? { ...entry.preview, construct, mapping: "approximate" } : entry;
}
