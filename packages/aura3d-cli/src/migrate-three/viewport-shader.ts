import ts from "typescript";
import type { MigrateRow } from "./emit.js";
import { lifecyclePattern, matchLifecyclePattern } from "./lifecycle-pattern.js";
import { applyMigrationEdits } from "./syntax.js";

const modulePattern = lifecyclePattern(`
  import * as THREE from "three";
  let $camera, $scene, $renderer;
  let $uniforms;
  $setup();
  function $setup() {
    const $host = document.getElementById($string_hostId);
    $camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    $scene = new THREE.Scene();
    const $plane = new THREE.PlaneGeometry(2, 2);
    $uniforms = { $uniform: { value: $number_initial } };
    const $material = new THREE.ShaderMaterial({
      uniforms: $uniforms,
      vertexShader: document.getElementById($string_vertId).textContent,
      fragmentShader: document.getElementById($string_fragId).textContent
    });
    const $mesh = new THREE.Mesh($plane, $material);
    $scene.add($mesh);
    $renderer = new THREE.WebGLRenderer();
    $renderer.setPixelRatio(window.devicePixelRatio);
    $renderer.setSize(window.innerWidth, window.innerHeight);
    $renderer.setAnimationLoop($frame);
    $host.appendChild($renderer.domElement);
    window.addEventListener("resize", $resize);
  }
  function $resize() {
    $renderer.setSize(window.innerWidth, window.innerHeight);
  }
  function $frame() {
    $uniforms[$string_uniform].value = performance.now() / 1000;
    $renderer.render($scene, $camera);
  }
`);

export function migrateViewportShader(source: string) {
  if (!source.includes("THREE.ShaderMaterial") || !source.includes("THREE.OrthographicCamera")) return;
  const file = ts.createSourceFile("migration.ts", source, ts.ScriptTarget.Latest, true);
  const bindings = new Map<string, string>();
  if (file.statements.length !== modulePattern.length ||
      !modulePattern.every((pattern, i) => matchLifecyclePattern(file.statements[i]!, pattern, bindings))) return;
  const get = (name: string) => bindings.get(`$${name}`)!;
  const host = get("host"), initial = Number(get("initial")), uniform = get("uniform");
  if (!Number.isFinite(initial) || !/^[A-Za-z_]\w*$/.test(uniform) ||
      /^(?:gl_|u_|a_|uTime$|uResolution$|cameraPosition$|modelMatrix$|viewMatrix$|projectionMatrix$|modelViewMatrix$|modelViewProjectionMatrix$|normalMatrix$|position$|normal$|uv$)/.test(uniform)) return;
  const jsNames = ["camera", "scene", "renderer", "uniforms", "setup", "host", "plane", "material", "mesh", "frame", "resize"];
  if (new Set([...jsNames.map(get), "THREE", "document", "window", "performance"]).size !== jsNames.length + 4) return;
  const node = JSON.stringify(get("mesh"));
  const script = (name: string) => `document.getElementById(${JSON.stringify(get(name))}).textContent`;
  const fragmentUniform = JSON.stringify(`\\buniform\\s+float\\s+${uniform}\\s*;`);
  const setup = file.statements[4] as ts.FunctionDeclaration;
  const statements = setup.body!.statements;
  const replacements = [
    `const a3d_host = document.getElementById(${JSON.stringify(get("hostId"))});`,
    'const a3d_view = a3d_camera.orthographic({ position: [0, 0, 0.5], target: [0, 0, 0], near: 0.01, far: 1, orthographicSize: 1 });',
    'const a3d_world = a3d_scene().camera(a3d_view);',
    'const a3d_quad = a3d_geometry.define({ positions: [[-1, -1, 0], [1, -1, 0], [1, 1, 0], [-1, 1, 0]], uvs: [[0, 0], [1, 0], [1, 1], [0, 1]], indices: [0, 1, 2, 0, 2, 3] });',
    "",
    `const a3d_vertex = ${script("vertId")}.replace(/\\bvarying\\b/g, "out").replace(new RegExp(${fragmentUniform}, "g"), ""); const a3d_fragment = "out vec4 a3d_fragColor;\\n" + ${script("fragId")}.replace(/\\bvarying\\b/g, "in").replace(/\\bgl_FragColor\\b/g, "a3d_fragColor").replace(new RegExp(${fragmentUniform}, "g"), ""); const a3d_surface = a3d_material.custom({ glsl: { vertex: a3d_vertex, fragment: a3d_fragment }, uniforms: { [${JSON.stringify(uniform)}]: { type: "f32", value: ${initial} } } });`,
    `const a3d_node = a3d_geometry.custom(a3d_quad, { material: a3d_surface }).runtime({ id: ${node} });`,
    'a3d_world.add(a3d_node);',
    "",
    "",
    "",
    "",
    `const a3d_app = a3d_createApp(a3d_host, { scene: a3d_world, pixelRatio: window.devicePixelRatio, resize: true }); const a3d_handle = a3d_app.nodes.require(${node}); a3d_app.onFrame(() => { a3d_handle.setUniform(${JSON.stringify(uniform)}, performance.now() / 1000); });`,
    "",
  ];
  const edits = statements.map((statement, i) => ({ node: statement, replacement: replacements[i]! }));
  edits.push(
    { node: file.statements[0]!, replacement: 'import { camera as a3d_camera, createAuraApp as a3d_createApp, geometry as a3d_geometry, material as a3d_material, scene as a3d_scene } from "@aura3d/engine";' },
    { node: file.statements[1]!, replacement: "" },
    { node: file.statements[2]!, replacement: "" },
    { node: file.statements[5]!, replacement: "" },
    { node: file.statements[6]!, replacement: "" },
  );
  if (get("setup").startsWith("a3d_")) return;
  const constructs = [[1, "OrthographicCamera"], [2, "Scene"], [3, "PlaneGeometry"], [5, "ShaderMaterial"], [6, "Mesh"],
    [8, "WebGLRenderer"], [9, "renderer.setPixelRatio"], [10, "renderer.setSize"], [11, "renderer.setAnimationLoop"]] as const;
  const rows: MigrateRow[] = [...constructs.map(([i, construct]) => ({ node: statements[i]!, construct })),
    { node: file.statements[6]!, construct: "renderer.render" }].map(({ node: site, construct }) => ({
    construct, line: file.getLineAndCharacterOfPosition(site.getStart(file)).line + 1,
    mapping: "approximate", note: "Uses a native custom material, UV quad and runtime uniform update; assumes standalone GLSL1 shader scripts.",
  }));
  return { source: applyMigrationEdits(file, edits), rows };
}
