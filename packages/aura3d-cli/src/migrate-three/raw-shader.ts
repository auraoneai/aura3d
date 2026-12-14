import ts from "typescript";
import type { MigrateRow } from "./emit.js";
import { lifecyclePattern, matchLifecyclePattern } from "./lifecycle-pattern.js";
import { applyMigrationEdits } from "./syntax.js";

const statsModule = /^(?:three\/addons|three\/examples\/jsm)\/libs\/stats\.module\.js$/;
const sourcePattern = lifecyclePattern(`
  import * as THREE from "three";
  import $Stats from $string_statsModule;
  let $host, $stats;
  let $camera, $scene, $renderer;
  $setup();
  function $setup() {
    $host = document.getElementById($string_hostId);
    $camera = new THREE.PerspectiveCamera($number_fov, window.innerWidth / window.innerHeight, $number_near, $number_far);
    $camera.position.z = $number_z;
    $scene = new THREE.Scene();
    $scene.background = new THREE.Color($number_background);
    const $count = $number_triangles * 3;
    const $geometry = new THREE.BufferGeometry();
    const $positions = [];
    const $colors = [];
    for (let $i = 0; $i < $count; $i++) {
      $positions.push(Math.random() - 0.5);
      $positions.push(Math.random() - 0.5);
      $positions.push(Math.random() - 0.5);
      $colors.push(Math.random() * 255);
      $colors.push(Math.random() * 255);
      $colors.push(Math.random() * 255);
      $colors.push(Math.random() * 255);
    }
    const $positionAttribute = new THREE.Float32BufferAttribute($positions, 3);
    const $colorAttribute = new THREE.Uint8BufferAttribute($colors, 4);
    $colorAttribute.normalized = true;
    $geometry.setAttribute("position", $positionAttribute);
    $geometry.setAttribute("color", $colorAttribute);
    const $material = new THREE.RawShaderMaterial({
      uniforms: { $uniform: { value: $number_initial } },
      vertexShader: document.getElementById($string_vertId).textContent,
      fragmentShader: document.getElementById($string_fragId).textContent,
      side: THREE.DoubleSide,
      transparent: true
    });
    const $mesh = new THREE.Mesh($geometry, $material);
    $scene.add($mesh);
    $renderer = new THREE.WebGLRenderer();
    $renderer.setPixelRatio(window.devicePixelRatio);
    $renderer.setSize(window.innerWidth, window.innerHeight);
    $renderer.setAnimationLoop($frame);
    $host.appendChild($renderer.domElement);
    $stats = new $Stats();
    $host.appendChild($stats.dom);
    window.addEventListener("resize", $resize);
  }
  function $resize() {
    $camera.aspect = window.innerWidth / window.innerHeight;
    $camera.updateProjectionMatrix();
    $renderer.setSize(window.innerWidth, window.innerHeight);
  }
  function $frame() {
    const $time = performance.now();
    const $object = $scene.children[0];
    $object.rotation.y = $time * $number_rotationRate;
    $object.material.uniforms.$uniform.value = $time * $number_clockRate;
    $renderer.render($scene, $camera);
    $stats.update();
  }
`);

export function migrateRawShader(source: string) {
  if (!source.includes("THREE.RawShaderMaterial") || !source.includes("stats.module.js")) return;
  const file = ts.createSourceFile("migration.ts", source, ts.ScriptTarget.Latest, true);
  const bindings = new Map<string, string>();
  if (file.statements.length !== sourcePattern.length ||
      !sourcePattern.every((pattern, i) => matchLifecyclePattern(file.statements[i]!, pattern, bindings))) return;
  const get = (key: string) => bindings.get(`$${key}`)!;
  const numeric = (key: string) => Number(get(key));
  const [fov, near, far, z, background, triangles, initial, rotationRate, clockRate] =
    ["fov", "near", "far", "z", "background", "triangles", "initial", "rotationRate", "clockRate"].map(numeric) as
    [number, number, number, number, number, number, number, number, number];
  const uniform = get("uniform");
  if (!statsModule.test(get("statsModule")) || !/^[A-Za-z_]\w*$/.test(uniform) ||
      ![fov, near, far, z, background, triangles, initial, rotationRate, clockRate].every(Number.isFinite) ||
      fov <= 0 || fov >= 180 || near <= 0 || far <= near || z <= near || z >= far ||
      !Number.isSafeInteger(triangles * 3) || triangles <= 0 || !Number.isInteger(background) || background > 0xffffff) return;
  const names = ["Stats", "host", "stats", "camera", "scene", "renderer", "setup", "count", "geometry", "positions", "colors",
    "i", "positionAttribute", "colorAttribute", "material", "mesh", "frame", "resize", "time", "object"].map(get);
  if (new Set([...names, "THREE", "document", "window", "performance", "Math"]).size !== names.length + 5 ||
      names.some((name) => name.startsWith("a3d_"))) return;

  const setup = file.statements[5] as ts.FunctionDeclaration;
  const statements = setup.body!.statements;
  const frame = file.statements[7] as ts.FunctionDeclaration;
  const script = (key: string) => `document.getElementById(${JSON.stringify(get(key))}).textContent`;
  const declaration = JSON.stringify(`\\buniform\\s+float\\s+${uniform}\\s*;`);
  const lowerUniform = `.replace(new RegExp(${declaration}, "g"), "").replace(/\\b${uniform}\\b/g, "a3d_migratedTime")`;
  const node = JSON.stringify(get("mesh"));
  const color = JSON.stringify(`#${background.toString(16).padStart(6, "0")}`);
  const edits: { node: ts.Node; replacement: string }[] = [];
  const rows: MigrateRow[] = [];
  const add = (site: ts.Node, replacement: string, ...constructs: string[]) => {
    edits.push({ node: site, replacement });
    for (const construct of constructs) rows.push({
      construct, line: file.getLineAndCharacterOfPosition(site.getStart(file)).line + 1,
      mapping: "approximate", note: "Uses a native shader mesh and runtime frame updates with the app diagnostics overlay.",
    });
  };
  add(file.statements[0]!, 'import { camera as a3d_camera, createAuraApp as a3d_createApp, geometry as a3d_geometry, material as a3d_material, scene as a3d_scene } from "@aura3d/engine";');
  add(file.statements[1]!, "", `import "${get("statsModule")}"`);
  add(file.statements[2]!, "");
  add(file.statements[3]!, "");
  add(file.statements[6]!, "", "renderer.setSize");
  add(statements[0]!, `const a3d_host = document.getElementById(${JSON.stringify(get("hostId"))});`);
  add(statements[1]!, `const a3d_view = a3d_camera.perspective({ fov: ${fov}, near: ${near}, far: ${far}, position: [0, 0, ${z}], target: [0, 0, 0] });`, "PerspectiveCamera");
  add(statements[2]!, "");
  add(statements[3]!, `const a3d_world = a3d_scene().camera(a3d_view).background(${color});`, "Scene");
  add(statements[4]!, "", "Color");
  add(statements[6]!, "", "BufferGeometry");
  add(statements[10]!, "", "Float32BufferAttribute");
  add(statements[11]!, `const a3d_meshGeometry = a3d_geometry.define({ positions: new Float32Array(${get("positions")}), attributes: { migratedColor: { data: new Uint8Array(${get("colors")}), itemSize: 4, normalized: true } } });`, "Uint8BufferAttribute");
  for (const i of [12, 13, 14]) add(statements[i]!, "");
  add(statements[15]!, `const a3d_vertex = ${script("vertId")}${lowerUniform}.replace(/\\buniform\\s+mat4\\s+(?:modelViewMatrix|projectionMatrix)\\s*;/g, "").replace(/\\battribute\\s+vec3\\s+position\\s*;/g, "").replace(/\\battribute\\s+vec4\\s+color\\s*;/g, "in vec4 migratedColor;").replace(/\\bcolor\\b/g, "migratedColor").replace(/\\bvarying\\b/g, "out"); const a3d_fragment = "out vec4 a3d_fragColor;\\n" + ${script("fragId")}${lowerUniform}.replace(/\\bvarying\\b/g, "in").replace(/\\bgl_FragColor\\b/g, "a3d_fragColor"); const a3d_surface = a3d_material.custom({ glsl: { vertex: a3d_vertex, fragment: a3d_fragment }, uniforms: { a3d_migratedTime: { type: "f32", value: ${initial} } }, side: "double", transparent: true, depthWrite: false });`, "RawShaderMaterial");
  add(statements[16]!, `a3d_world.add(a3d_geometry.custom(a3d_meshGeometry, { material: a3d_surface }).runtime({ id: ${node} }));`, "Mesh");
  add(statements[17]!, "");
  add(statements[18]!, "", "WebGLRenderer");
  add(statements[19]!, "", "renderer.setPixelRatio");
  add(statements[20]!, "", "renderer.setSize");
  add(statements[21]!, "", "renderer.setAnimationLoop");
  add(statements[22]!, `const a3d_app = a3d_createApp(a3d_host, { scene: a3d_world, pixelRatio: window.devicePixelRatio, resize: true, diagnostics: { overlay: true } }); const a3d_handle = a3d_app.nodes.require(${node}); a3d_app.onFrame(() => { const a3d_now = performance.now(); a3d_handle.setRotation(0, a3d_now * ${rotationRate}, 0); a3d_handle.setUniform("a3d_migratedTime", a3d_now * ${clockRate}); });`);
  add(statements[23]!, "", "Stats");
  add(statements[24]!, "", "stats.dom");
  add(statements[25]!, "");
  add(frame, "", "renderer.render", "stats.update");
  return { source: applyMigrationEdits(file, edits), rows };
}
