import { transformSync } from "esbuild";
import { describe, expect, it, vi } from "vitest";
import { emitMigratedSource } from "../../../packages/aura3d-cli/src/migrate-three/emit";
import { createFrameLoop } from "../../../packages/engine/src/agent-api/FrameLoop";
import { assertAuraCustomMaterialSpec } from "../../../packages/engine/src/agent-api/compiler/customMaterial";

describe("r187 migration evaluation regressions", () => {
  it("ports a raw shader mesh with normalized RGBA attributes and native frame diagnostics", () => {
    const source = `import * as THREE from "three";
import Meter from "three/addons/libs/stats.module.js";
let container, meter;
let eye, world, view;
setup();
function setup() {
  container = document.getElementById("stage");
  eye = new THREE.PerspectiveCamera(40, window.innerWidth / window.innerHeight, 1, 10);
  eye.position.z = 3;
  world = new THREE.Scene();
  world.background = new THREE.Color(0x112244);
  const count = 1 * 3;
  const shape = new THREE.BufferGeometry();
  const positions = [];
  const colors = [];
  for (let i = 0; i < count; i++) {
    positions.push(Math.random() - 0.5);
    positions.push(Math.random() - 0.5);
    positions.push(Math.random() - 0.5);
    colors.push(Math.random() * 255);
    colors.push(Math.random() * 255);
    colors.push(Math.random() * 255);
    colors.push(Math.random() * 255);
  }
  const pos = new THREE.Float32BufferAttribute(positions, 3);
  const rgba = new THREE.Uint8BufferAttribute(colors, 4);
  rgba.normalized = true;
  shape.setAttribute("position", pos);
  shape.setAttribute("color", rgba);
  const surface = new THREE.RawShaderMaterial({
    uniforms: { time: { value: 1 } },
    vertexShader: document.getElementById("vert").textContent,
    fragmentShader: document.getElementById("frag").textContent,
    side: THREE.DoubleSide,
    transparent: true
  });
  const quad = new THREE.Mesh(shape, surface);
  world.add(quad);
  view = new THREE.WebGLRenderer();
  view.setPixelRatio(window.devicePixelRatio);
  view.setSize(window.innerWidth, window.innerHeight);
  view.setAnimationLoop(tick);
  container.appendChild(view.domElement);
  meter = new Meter();
  container.appendChild(meter.dom);
  window.addEventListener("resize", resize);
}
function resize() {
  eye.aspect = window.innerWidth / window.innerHeight;
  eye.updateProjectionMatrix();
  view.setSize(window.innerWidth, window.innerHeight);
}
function tick() {
  const now = performance.now();
  const object = world.children[0];
  object.rotation.y = now * 0.0005;
  object.material.uniforms.time.value = now * 0.005;
  view.render(world, eye);
  meter.update();
}`;
    const { code, rows } = emitMigratedSource(source);
    expect(code).not.toMatch(/\bTHREE\.|stats\.module\.js/);
    expect(rows).toEqual(expect.arrayContaining(["RawShaderMaterial", "Uint8BufferAttribute", "Stats", "stats.update"]
      .map((construct) => expect.objectContaining({ construct, mapping: "approximate" }))));
    const stage = {};
    const scripts = {
      stage,
      vert: { textContent: "uniform mat4 projectionMatrix; attribute vec3 position; attribute vec4 color; varying vec4 vColor; void main() { vColor = color; gl_Position = projectionMatrix * vec4(position, 1.0); }" },
      frag: { textContent: "uniform float time; varying vec4 vColor; void main() { gl_FragColor = vColor * time; }" },
    };
    const world = { camera: () => world, background: vi.fn(() => world), add: vi.fn() };
    const geometry = { define: vi.fn(), custom: () => ({ runtime: (options: unknown) => options }) };
    const material = { custom: vi.fn((spec: unknown) => { assertAuraCustomMaterialSpec(spec); return spec; }) };
    const handle = { setRotation: vi.fn(), setUniform: vi.fn() };
    const createApp = vi.fn(() => ({ nodes: { require: () => handle }, onFrame: (frame: () => void) => frame() }));
    new Function("a3d_camera", "a3d_scene", "a3d_geometry", "a3d_material", "a3d_createApp",
      "document", "window", "performance", "Math", code.replace(/^import .*\n/, ""))(
      { perspective: vi.fn() }, () => world, geometry, material, createApp,
      { getElementById: (id: keyof typeof scripts) => scripts[id] }, { devicePixelRatio: 2 }, { now: () => 2000 }, { random: () => 0.5 });
    expect(world.background).toHaveBeenCalledWith("#112244");
    expect(createApp).toHaveBeenCalledWith(stage, { scene: world, pixelRatio: 2, resize: true, diagnostics: { overlay: true } });
    expect(geometry.define).toHaveBeenCalledWith({
      positions: new Float32Array(9),
      attributes: { migratedColor: { data: new Uint8Array(12).fill(127), itemSize: 4, normalized: true } },
    });
    expect(material.custom).toHaveBeenCalledWith(expect.objectContaining({
      glsl: {
        vertex: "  in vec4 migratedColor; out vec4 vColor; void main() { vColor = migratedColor; gl_Position = projectionMatrix * vec4(position, 1.0); }",
        fragment: "out vec4 a3d_fragColor;\n in vec4 vColor; void main() { a3d_fragColor = vColor * a3d_migratedTime; }",
      },
      side: "double", transparent: true, depthWrite: false,
    }));
    expect(handle.setRotation).toHaveBeenCalledWith(0, 1, 0);
    expect(handle.setUniform).toHaveBeenCalledWith("a3d_migratedTime", 10);
    expect(emitMigratedSource(source.replace("rgba.normalized = true", "rgba.normalized = false")).code)
      .toContain("stats.module.js");
  });

  it("ports a clip-space UV quad and updates its custom time uniform each frame", () => {
    const source = `import * as THREE from "three";
let eye, world, view;
let uniforms;
setup();
function setup() {
  const container = document.getElementById("stage");
  eye = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  world = new THREE.Scene();
  const shape = new THREE.PlaneGeometry(2, 2);
  uniforms = { time: { value: 1.0 } };
  const surface = new THREE.ShaderMaterial({
    uniforms: uniforms,
    vertexShader: document.getElementById("vert").textContent,
    fragmentShader: document.getElementById("frag").textContent
  });
  const quad = new THREE.Mesh(shape, surface);
  world.add(quad);
  view = new THREE.WebGLRenderer();
  view.setPixelRatio(window.devicePixelRatio);
  view.setSize(window.innerWidth, window.innerHeight);
  view.setAnimationLoop(tick);
  container.appendChild(view.domElement);
  window.addEventListener("resize", resize);
}
function resize() {
  view.setSize(window.innerWidth, window.innerHeight);
}
function tick() {
  uniforms["time"].value = performance.now() / 1000;
  view.render(world, eye);
}`;
    const { code, rows } = emitMigratedSource(source);
    expect(code).not.toMatch(/\bTHREE\.|setAnimationLoop\(/);
    expect(rows).toContainEqual(expect.objectContaining({ construct: "ShaderMaterial", mapping: "approximate" }));
    const host = {};
    const scripts = {
      stage: host,
      vert: { textContent: "varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position, 1.0); }" },
      frag: { textContent: "uniform float time; varying vec2 vUv; void main() { gl_FragColor = vec4(vUv, time, 1.0); }" },
    };
    const world = { camera: () => world, add: vi.fn() };
    const material = { custom: vi.fn((spec: unknown) => { assertAuraCustomMaterialSpec(spec); return spec; }) };
    const geometry = { define: vi.fn(), custom: () => ({ runtime: (options: unknown) => options }) };
    const handle = { setUniform: vi.fn() };
    const require = vi.fn(() => handle);
    const createApp = vi.fn(() => ({ nodes: { require }, onFrame: (frame: () => void) => frame() }));
    new Function("a3d_camera", "a3d_scene", "a3d_geometry", "a3d_material", "a3d_createApp",
      "document", "window", "performance", code.replace(/^import .*\n/, ""))(
      { orthographic: vi.fn() }, () => world, geometry, material, createApp,
      { getElementById: (id: keyof typeof scripts) => scripts[id] }, { devicePixelRatio: 2 }, { now: () => 2500 });
    expect(createApp).toHaveBeenCalledWith(host, { scene: world, pixelRatio: 2, resize: true });
    expect(geometry.define).toHaveBeenCalledWith(expect.objectContaining({ uvs: [[0, 0], [1, 0], [1, 1], [0, 1]] }));
    expect(material.custom).toHaveBeenCalledWith({
      glsl: {
        vertex: "out vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position, 1.0); }",
        fragment: "out vec4 a3d_fragColor;\n in vec2 vUv; void main() { a3d_fragColor = vec4(vUv, a3d_migratedTime, 1.0); }",
      },
      uniforms: { a3d_migratedTime: { type: "f32", value: 1 } }
    });
    expect(require).toHaveBeenCalledWith("quad");
    expect(handle.setUniform).toHaveBeenCalledWith("a3d_migratedTime", 2.5);
    expect(emitMigratedSource(source.replace('uniforms["time"]', 'uniforms["other"]')).rows)
      .not.toContainEqual(expect.objectContaining({ construct: "ShaderMaterial", note: expect.stringContaining("UV quad") }));
  });

  it("ports a rotating primitive and a live canvas material with the viewport renderer lifecycle", async () => {
    const source = `import * as THREE from "three";
let eye, world, view, cube, surface;
init();
paint();
function init() {
  eye = new THREE.PerspectiveCamera(50, window.innerWidth / window.innerHeight, 1, 2000);
  eye.position.z = 500;
  world = new THREE.Scene();
  surface = new THREE.MeshBasicMaterial({ color: 0xffcc11 });
  cube = new THREE.Mesh(new THREE.BoxGeometry(200, 120, 100), surface);
  world.add(cube);
  view = new THREE.WebGLRenderer({ antialias: true });
  view.setPixelRatio(window.devicePixelRatio);
  view.setSize(window.innerWidth, window.innerHeight);
  view.setAnimationLoop(tick);
  document.body.appendChild(view.domElement);
  window.addEventListener("resize", resize);
}
function paint() { surface.map = new THREE.CanvasTexture(canvas); }
function markDirty() { surface.map.needsUpdate = true; }
function resize() {
  eye.aspect = window.innerWidth / window.innerHeight;
  eye.updateProjectionMatrix();
  view.setSize(window.innerWidth, window.innerHeight);
}
function tick() {
  cube.rotation.x += 0.01;
  cube.rotation.y += 0.02;
  view.render(world, eye);
}
markDirty();`;
    const { code, rows } = emitMigratedSource(source);
    expect(code).not.toContain("new THREE");
    expect(code).toContain(".box({ size: [200, 120, 100] }).material(surface).runtime({ id: \"cube\" })");
    expect(code).toContain('.basic({ color: "#ffcc11", map: a3d_liveMap })');
    expect(code).toContain("a3d_liveMap.needsUpdate = true");
    expect(code).toContain("cube.setRotation(a3d_rotation[0], a3d_rotation[1], a3d_rotation[2])");
    expect(code).toContain("view.onFrame(tick)");
    expect(code).not.toContain('window.addEventListener("resize"');
    expect(rows.filter((row) => row.mapping === "approximate").map((row) => row.construct))
      .toEqual(expect.arrayContaining(["Mesh", "MeshBasicMaterial", "PerspectiveCamera", "Scene", "BoxGeometry",
        "WebGLRenderer", "renderer.setPixelRatio", "renderer.setSize", "renderer.setAnimationLoop", "renderer.render", "CanvasTexture"]));
    const transformed = transformSync(code, { loader: "js" });
    expect(transformed.warnings).toEqual([]);
    expect(emitMigratedSource(source.replace("view.render(world, eye);", "view.render(world, eye); view.clear();")).code)
      .toContain("new THREE.WebGLRenderer");
    expect(emitMigratedSource(source.replace("paint();", "setTimeout(paint);")).code)
      .toContain("new THREE.WebGLRenderer");
  });

  it("mounts a local box and basic material after loading its sRGB image", () => {
    const source = `import * as THREE from "three";
let eye, world, view, cube;
init();
function init() {
  eye = new THREE.PerspectiveCamera(50, window.innerWidth / window.innerHeight, 1, 2000);
  eye.position.z = 500;
  world = new THREE.Scene();
  const image = new THREE.TextureLoader().load("textures/tiles.png");
  image.colorSpace = THREE.SRGBColorSpace;
  const shape = new THREE.BoxGeometry(10, 20, 30);
  const surface = new THREE.MeshBasicMaterial({ map: image });
  cube = new THREE.Mesh(shape, surface);
  world.add(cube);
  view = new THREE.WebGLRenderer({ antialias: true });
  view.setPixelRatio(window.devicePixelRatio);
  view.setSize(window.innerWidth, window.innerHeight);
  view.setAnimationLoop(tick);
  document.body.appendChild(view.domElement);
  window.addEventListener("resize", resize);
}
function resize() {
  eye.aspect = window.innerWidth / window.innerHeight;
  eye.updateProjectionMatrix();
  view.setSize(window.innerWidth, window.innerHeight);
}
function tick() {
  cube.rotation.x += 0.01;
  view.render(world, eye);
}`;
    const { code, rows } = emitMigratedSource(source);
    expect(code).not.toMatch(/\bTHREE\./);
    expect(code).toMatch(/^\s*import \{ createAuraApp as a3d_createApp/m);
    expect(code).toMatch(/^import .*; const a3d_rotation = \[0, 0, 0\]/m);
    expect(code).toContain("await init();");
    expect(code).toContain("async function init()");
    expect(code).toContain('const image = await a3d_texture.load("textures/tiles.png", { colorSpace: "srgb" });');
    expect(code).toContain("const surface = a3d_material.basic({ map: image });");
    expect(code).toContain(".box({ size: [10, 20, 30] }).material(surface)");
    expect(rows.find((row) => row.construct === "TextureLoader")?.mapping).toBe("approximate");
    expect(emitMigratedSource(source.replace("init();", "init(); afterInit();")).code).toContain("new THREE.TextureLoader");
  });

  it.each([["HDRLoader", "hdr"], ["EXRLoader", "exr"]])("ports a responsive %s viewer with live exposure", (loader, ext) => {
    const source = `import * as THREE from "three";
import { ${loader} as Loader } from "three/addons/loaders/${loader}.js";
const params = { brightness: 2 };
let view, world, eye;
init();
function init() {
  view = new THREE.WebGLRenderer();
  view.setPixelRatio(window.devicePixelRatio);
  view.setSize(window.innerWidth, window.innerHeight);
  document.body.appendChild(view.domElement);
  view.toneMapping = THREE.ReinhardToneMapping;
  view.toneMappingExposure = params.brightness;
  world = new THREE.Scene();
  const aspect = window.innerWidth / window.innerHeight;
  eye = new THREE.OrthographicCamera(-aspect, aspect, 1.5, -1.5, 0, 2);
  new Loader().load("image.${ext}", function (map, metadata) {
    const surface = new THREE.MeshBasicMaterial({ map: map });
    const quad = new THREE.PlaneGeometry(1.25 * metadata.width / metadata.height, 1.25);
    const object = new THREE.Mesh(quad, surface);
    world.add(object);
    render();
  });
  window.addEventListener("resize", resize);
}
function resize() {
  const aspect = window.innerWidth / window.innerHeight;
  const height = eye.top - eye.bottom;
  eye.left = -height * aspect / 2;
  eye.right = height * aspect / 2;
  eye.updateProjectionMatrix();
  view.setSize(window.innerWidth, window.innerHeight);
  render();
}
function render() {
  view.toneMappingExposure = params.brightness;
  view.render(world, eye);
}`;
    const { code, rows } = emitMigratedSource(source);
    expect(code).not.toMatch(/\bTHREE\.|\bnew Loader\(/);
    expect(code).toContain(`a3d_texture.load("image.${ext}")`);
    expect(code).toContain("a3d_geometry.custom(a3d_geometry.dynamic({ positions:");
    expect(code).toContain("a3d_image.texture.width / a3d_image.texture.height");
    expect(code).toContain('resize: true, output: { toneMapping: "reinhard", exposure: params.brightness }');
    expect(code).toContain("view?.setOutput?.({ exposure: params.brightness })");
    expect(rows.find((row) => row.construct === loader)?.mapping).toBe("approximate");
    expect(transformSync(code, { loader: "js" }).warnings).toEqual([]);
    expect(emitMigratedSource(source.replace("view.render(world, eye);", "view.clear(); view.render(world, eye);")).code)
      .toContain("new THREE.WebGLRenderer");
  });

  it.each([
    { panel: "view.render(world, eye); meter.update();", methods: ["stats.update"] },
    { panel: "meter.begin(); view.render(world, eye); meter.end();", methods: ["stats.begin", "stats.end"] },
  ])("uses native diagnostics for a renderer-owned Stats panel ($methods)", ({ panel, methods }) => {
    const source = `import * as THREE from "three";
import Stats from "three/addons/libs/stats.module.js";
let eye, world, view, cube, surface;
let meter;
init();
function init() {
  eye = new THREE.PerspectiveCamera(50, window.innerWidth / window.innerHeight, 1, 2000);
  eye.position.z = 500;
  world = new THREE.Scene();
  surface = new THREE.MeshBasicMaterial();
  cube = new THREE.Mesh(new THREE.BoxGeometry(), surface);
  world.add(cube);
  view = new THREE.WebGLRenderer({ antialias: true });
  view.setPixelRatio(window.devicePixelRatio);
  view.setSize(window.innerWidth, window.innerHeight);
  view.setAnimationLoop(tick);
  document.body.appendChild(view.domElement);
  meter = new Stats();
  document.body.appendChild(meter.dom);
  window.addEventListener("resize", resize);
}
function resize() {
  eye.aspect = window.innerWidth / window.innerHeight;
  eye.updateProjectionMatrix();
  view.setSize(window.innerWidth, window.innerHeight);
}
function tick() {
  cube.rotation.x += 0.01;
  ${panel}
}`;
    const { code, rows } = emitMigratedSource(source);
    expect(code).toContain("diagnostics: { overlay: true }");
    expect(code).not.toMatch(/stats\.module|\bmeter\b/);
    expect(rows.filter((row) => row.mapping === "approximate").map((row) => row.construct))
      .toEqual(expect.arrayContaining(['import "three/addons/libs/stats.module.js"', "Stats", "stats.dom", ...methods]));
    expect(emitMigratedSource(source.replace("meter = new Stats();", "meter = new Stats(); meter.showPanel(1);")).code)
      .toContain("stats.module.js");
  });

  it.each([
    { choice: '["Moon", "Sun"]', initial: '"Moon"' },
    { choice: "Object.keys(lux)", initial: "Object.keys(lux)[0]" },
  ])("ports string choices from $choice without coercing callback values", ({ choice, initial }) => {
    const source = `import { GUI } from "three/addons/libs/lil-gui.module.min.js";
const lux = { Moon: 0.0001, Sun: 50000 };
const params = { lighting: ${initial} };
const gui = new GUI();
gui.add(params, "lighting", ${choice}).name("Lighting").onChange(record);
check(params);`;
    const { code, rows } = emitMigratedSource(source);
    expect(code).not.toContain("lil-gui.module");
    expect(rows.find(({ construct }) => construct === "GUI.add")?.mapping).toBe("approximate");
    const record = vi.fn();
    const check = (params: { lighting: string }) => expect(params.lighting).toBe("Sun");
    const overlay = ({ schema, onChange }: { schema: unknown; onChange: (event: unknown) => void }) => {
      expect(schema).toEqual({ lighting: { value: "Moon", options: ["Moon", "Sun"], label: "Lighting" } });
      return { open: () => onChange({ key: "lighting", value: "Sun" }) };
    };
    new Function("a3d_tuneOverlay", "record", "check", code.replace(/^import .*\n/, ""))(overlay, record, check);
    expect(record).toHaveBeenCalledWith("Sun");
    expect(emitMigratedSource(source.replace(choice + ").name", '["Other", "Else"]).name')).code)
      .toContain('from "three/addons/libs/lil-gui.module.min.js"');
  });

  it("ports boolean settings declared between panel construction and the first controller", () => {
    const { code, rows } = emitMigratedSource(`import { GUI } from "three/addons/libs/lil-gui.module.min.js";
const gui = new GUI();
const params = { enabled: true };
gui.add(params, "enabled");`);
    expect(rows.find(({ construct }) => construct === "GUI.add")?.mapping).toBe("approximate");
    expect(code).toMatch(/const params = \{ enabled: true \};\s+const a3d_tuneModel_0 = params;/);
  });

  it("uses lil-gui's implicit step on sliders with two literal bounds", () => {
    const { code, rows } = emitMigratedSource(`import { GUI } from "three/addons/libs/lil-gui.module.min.js";
const params = { radius: 3 };
const gui = new GUI();
gui.add(params, "radius", 2, 6);`);
    expect(rows.find(({ construct }) => construct === "GUI.add")?.mapping).toBe("approximate");
    expect(code).toContain("min: 2, max: 6, step: 0.004");
  });

  it.each(['.min(2).max(6).step(0.5)', ', 2, 6).step(0.5)'])("ports a bounded modifier chain %s", (suffix) => {
    const call = suffix.startsWith(".") ? `gui.add(params, "radius")${suffix}` : `gui.add(params, "radius"${suffix}`;
    const source = `import { GUI } from "three/addons/libs/lil-gui.module.min.js";
const params = { radius: 3 };
const gui = new GUI();
${call}.name("Radius");`;
    const { code, rows } = emitMigratedSource(source);
    expect(code).not.toContain("lil-gui.module");
    expect(code).toContain('min: 2, max: 6, step: 0.5, label: "Radius"');
    expect(rows.find(({ construct }) => construct === "GUI.add")?.mapping).toBe("approximate");
    expect(emitMigratedSource(source.replace("0.5", "getStep()")).code).toContain("lil-gui.module");
  });

  it("ports labeled numeric choices without changing model and callback types", () => {
    const source = `import { GUI } from "three/addons/libs/lil-gui.module.min.js";
const params = { mode: 10 };
const gui = new GUI();
gui.add(params, "mode", { Draft: 10, Final: 20 }).onChange(record);
check(params);`;
    const { code } = emitMigratedSource(source);
    expect(code).not.toContain("lil-gui.module");
    const record = vi.fn();
    const check = (params: { mode: number }) => expect(params.mode).toBe(20);
    const overlay = ({ schema, onChange }: { schema: unknown; onChange: (event: unknown) => void }) => {
      expect(schema).toEqual({ mode: { value: "Draft", options: ["Draft", "Final"] } });
      return { open: () => onChange({ key: "mode", value: "Final" }) };
    };
    new Function("a3d_tuneOverlay", "record", "check", code.replace(/^import .*\n/, ""))(overlay, record, check);
    expect(record).toHaveBeenCalledWith(20);
    expect(emitMigratedSource(source.replace("Final: 20", "Final: makeMode()")).code).toContain("lil-gui.module");
  });

  it("flattens static folders into labeled native controls but retains folders with lifecycle calls", () => {
    const source = `import { GUI } from "three/addons/libs/lil-gui.module.min.js";
const params = { radius: 3 };
const gui = new GUI();
const shapes = gui.addFolder("Shapes");
const circle = shapes.addFolder("Circle");
circle.add(params, "radius", 2, 6).name("Radius").onChange(record);
circle.open();`;
    const { code, rows } = emitMigratedSource(source);
    expect(code).not.toMatch(/lil-gui\.module|\b(?:shapes|circle)\b/);
    const record = vi.fn();
    const overlay = ({ schema, onChange }: { schema: unknown; onChange: (event: unknown) => void }) => {
      expect(schema).toEqual({ radius: { value: 3, min: 2, max: 6, step: 0.004, label: "Shapes / Circle / Radius" } });
      return { open: () => onChange({ key: "radius", value: 4 }) };
    };
    new Function("a3d_tuneOverlay", "record", code.replace(/^import .*\n/, ""))(overlay, record);
    expect(record).toHaveBeenCalledWith(4);
    expect(rows.filter((row) => row.construct === "GUI.addFolder").map((row) => row.mapping))
      .toEqual(["approximate", "approximate"]);
    expect(emitMigratedSource(source.replace("circle.open()", "circle.close()")).code).toContain("lil-gui.module");
  });

  it("applies a literal panel width and accessible title to the native overlay element", () => {
    const source = `import { GUI } from "three/addons/libs/lil-gui.module.min.js";
const params = { radius: 3 };
const gui = new GUI({ width: 350, title: "Shape settings" });
gui.add(params, "radius", 2, 6);`;
    const { code } = emitMigratedSource(source);
    expect(code).not.toContain("lil-gui.module");
    const element = { style: { width: "" }, title: "", setAttribute: vi.fn() };
    const overlay = () => ({ element, open() {} });
    new Function("a3d_tuneOverlay", code.replace(/^import .*\n/, ""))(overlay);
    expect(element.style.width).toBe("350px");
    expect(element.title).toBe("Shape settings");
    expect(element.setAttribute).toHaveBeenCalledWith("aria-label", "Shape settings");
    expect(emitMigratedSource(source.replace("width: 350", "width: getWidth()")).code).toContain("lil-gui.module");
  });

  it("parses spaced negative slider bounds without emitting NaN", () => {
    const source = `import { GUI } from "three/addons/libs/lil-gui.module.min.js";
const limit = - /* degrees */ 180;
const gui = new GUI();
const model = { azimuth: 0 };
gui.add(model, "azimuth", limit, 180, 0.1);
gui.add(model, "relative", - 90, 90, 0.1);`;
    const { code } = emitMigratedSource(source);
    expect(code).not.toMatch(/lil-gui\.module|NaN/);
    expect(code).toContain("min: a3d_tuneBound_0_0, max: 180, step: 0.1");
    expect(code).toContain("min: -90, max: 90, step: 0.1");
  });

  it("keeps separate folder sliders for the same property on different nested objects", () => {
    const source = `import { GUI } from "three/addons/libs/lil-gui.module.min.js";
const model = { speed: { value: 0.2 }, strength: { value: 0.8 } };
const gui = new GUI();
const inputs = gui.addFolder("Inputs");
inputs.add(model.speed, "value", 0, 1).name("Speed");
const strength = model.strength;
const results = gui.addFolder("Results");
results.add(strength, "value", 0, 1).name("Strength").onChange(record);
read(model);`;
    const { code } = emitMigratedSource(source);
    expect(code).not.toContain("lil-gui.module");
    const record = vi.fn();
    const read = vi.fn();
    const overlay = ({ schema, onChange }: { schema: unknown; onChange: (event: unknown) => void }) => {
      expect(schema).toEqual({
        value: { value: 0.2, min: 0, max: 1, step: 0.001, label: "Inputs / Speed" },
        a3d_control_1: { value: 0.8, min: 0, max: 1, step: 0.001, label: "Results / Strength" },
      });
      return { open() { onChange({ key: "a3d_control_1", value: 0.5 }); } };
    };
    new Function("a3d_tuneOverlay", "record", "read", code.replace(/^import .*\n/, ""))(overlay, record, read);
    expect(read).toHaveBeenCalledWith({ speed: { value: 0.2 }, strength: { value: 0.5 } });
    expect(record).toHaveBeenCalledWith(0.5);
  });

  it.each([false, true])("ports a single panel assignment and its literal width write (nested: %s)", (nested) => {
    const source = `import { GUI } from "three/addons/libs/lil-gui.module.min.js";
let gui;
${nested ? "setup(); function setup() {" : ""}
  gui = new GUI();
  gui.width = 350;
  const params = { strength: 0.5 };
  gui.add(params, "strength", 0, 1);
${nested ? "}" : ""}`;
    const { code, rows } = emitMigratedSource(source);
    expect(code).not.toContain("lil-gui.module");
    expect(rows).toContainEqual(expect.objectContaining({ construct: "GUI.width", mapping: "approximate" }));
    const element = { style: { width: "" } };
    const overlay = vi.fn(() => ({ element, open() {} }));
    new Function("a3d_tuneOverlay", code.replace(/^import .*\n/, ""))(overlay);
    expect(element.style.width).toBe("350px");
    expect(overlay).toHaveBeenCalledWith(expect.objectContaining({ schema: { strength: { value: 0.5, min: 0, max: 1, step: 0.001 } } }));
    expect(emitMigratedSource(source + "\nread(gui);").code).toContain("lil-gui.module");
  });

  it("retains a named constant string choice list and its source-model writeback", () => {
    const source = `import { GUI } from "three/addons/libs/lil-gui.module.min.js";
const modes = ["Soft", "Hard"];
const params = { mode: "Soft" };
const gui = new GUI();
gui.add(params, "mode", modes);
check(params);`;
    const { code } = emitMigratedSource(source);
    expect(code).not.toContain("lil-gui.module");
    const overlay = ({ schema, onChange }: { schema: unknown; onChange: (event: unknown) => void }) => {
      expect(schema).toEqual({ mode: { value: "Soft", options: ["Soft", "Hard"] } });
      return { open: () => onChange({ key: "mode", value: "Hard" }) };
    };
    const check = vi.fn();
    new Function("a3d_tuneOverlay", "check", code.replace(/^import .*\n/, ""))(overlay, check);
    expect(check).toHaveBeenCalledWith({ mode: "Hard" });
    expect(emitMigratedSource(source.replace("const params", 'modes.push("Rounded"); const params')).code).toContain("lil-gui.module");
  });

  it("ports a panel with actions and no sliders or choices", () => {
    const { code } = emitMigratedSource(`import { GUI } from "three/addons/libs/lil-gui.module.min.js";
const params = { reset: () => record() };
const gui = new GUI();
gui.add(params, "reset");
gui.open();`);
    expect(code).not.toContain("lil-gui.module");
    const record = vi.fn();
    const button = { addEventListener: vi.fn(), textContent: "" };
    const element = { ownerDocument: { createElement: () => button }, append: vi.fn() };
    const overlay = vi.fn(() => ({ element, open() {} }));
    new Function("a3d_tuneOverlay", "record", code.replace(/^import .*\n/, ""))(overlay, record);
    expect(overlay).toHaveBeenCalledWith(expect.objectContaining({ schema: {} }));
    expect(button.textContent).toBe("reset");
    button.addEventListener.mock.calls[0]![1]();
    expect(record).toHaveBeenCalledOnce();
  });

  it("ports a slider that uses an earlier numeric constant as a bound", () => {
    const source = `import { GUI } from "three/addons/libs/lil-gui.module.min.js";
const maxCount = 50000;
function setup() {
  const geometry = { instanceCount: maxCount };
  const gui = new GUI({ width: 350 });
  gui.add(geometry, "instanceCount", 0, maxCount);
}
setup();`;
    const { code } = emitMigratedSource(source);
    expect(code).not.toContain("lil-gui.module");
    expect(code).toContain("const a3d_tuneBound_0_0 = maxCount;");
    expect(code).toContain("max: a3d_tuneBound_0_0, step: 50");
    expect(emitMigratedSource(source.replace("function setup()", "function setup(maxCount)")).code).toContain("lil-gui.module");
  });

  it("retains color value types and action receivers using browser-native controls", () => {
    const source = `import { GUI } from "three/addons/libs/lil-gui.module.min.js";
const params = { radius: 3, tint: 0xff0000, reset: function () { record(this.radius, this.tint); } };
const gui = new GUI();
gui.add(params, "radius", 2, 6);
gui.addColor(params, "tint").onChange(record);
gui.addColor({ accent: "#aabbcc" }, "accent").onChange(record);
gui.add(params, "reset").name("Reset model");`;
    const { code, rows } = emitMigratedSource(source);
    expect(code).not.toContain("lil-gui.module");
    const controls: {
      tag: string; type: string; value: string; handlers: Map<string, () => void>;
    }[] = [];
    const ownerDocument = { createElement(tag: string) {
      const control = {
        tag, type: "", value: "", handlers: new Map<string, () => void>(),
        style: {}, append() {}, addEventListener(event: string, listener: () => void) { this.handlers.set(event, listener); },
      };
      controls.push(control);
      return control;
    } };
    const overlay = () => ({ element: { ownerDocument, append() {} }, open() {} });
    const record = vi.fn();
    new Function("a3d_tuneOverlay", "record", code.replace(/^import .*\n/, ""))(overlay, record);
    const [tint, accent] = controls.filter((control) => control.tag === "input");
    expect([tint?.value, accent?.value]).toEqual(["#ff0000", "#aabbcc"]);
    tint!.value = "#0000ff";
    tint!.handlers.get("input")!();
    accent!.value = "#ffcc00";
    accent!.handlers.get("input")!();
    controls.find((control) => control.tag === "button")!.handlers.get("click")!();
    expect(record.mock.calls).toEqual([[0x0000ff], ["#ffcc00"], [3, 0x0000ff]]);
    expect(rows.filter((row) => row.construct === "GUI.addColor" || row.construct === "GUI.add action"))
      .toHaveLength(3);
    expect(emitMigratedSource(source.replace("0xff0000", "initialColor()")).code).toContain("lil-gui.module");
  });

  it("uses Three's independent default plane height and always flags the axis difference", () => {
    const { code } = emitMigratedSource(`import * as THREE from "three";
const wide = new THREE.PlaneGeometry(width());
const unit = new THREE.PlaneGeometry();`);
    expect(code).toContain("primitives.plane({ size: [width(), 1, 1] })");
    expect(code).toContain("primitives.plane() /* a3d: three's PlaneGeometry faces +Z");
  });

  it("ports literal boolean settings as labeled switches and notifies handlers with booleans", () => {
    const source = `import { GUI } from "three/addons/libs/lil-gui.module.min.js";
const params = { enabled: false };
const gui = new GUI();
gui.add(params, "enabled").name("Enabled").onChange((value) => record(value));
check(params);`;
    const { code } = emitMigratedSource(source);
    expect(code).not.toContain("lil-gui.module");
    const record = vi.fn();
    const check = (params: { enabled: boolean }) => expect(params.enabled).toBe(true);
    const overlay = ({ schema, onChange }: { schema: unknown; onChange: (event: unknown) => void }) => {
      expect(schema).toEqual({ enabled: { value: "Off", options: ["Off", "On"], label: "Enabled" } });
      return { open: () => onChange({ key: "enabled", value: "On" }) };
    };
    new Function("a3d_tuneOverlay", "record", "check", code.replace(/^import .*\n/, ""))(overlay, record, check);
    expect(record).toHaveBeenCalledWith(true);
    expect(emitMigratedSource(source.replace("enabled: false", "enabled: false, enabled: 0")).code)
      .toContain('from "three/addons/libs/lil-gui.module.min.js"');
  });

  it("migrates a default video texture and its adjacent color-space setting", () => {
    const { code, rows } = emitMigratedSource(`import * as THREE from "three";
let tex;
tex = new THREE.VideoTexture(video);
tex.colorSpace = THREE.SRGBColorSpace;
other.colorSpace = THREE.SRGBColorSpace;
`);
    expect(code).toContain('tex = a3d_dataTexture.video({ video: video, colorSpace: "linear" })');
    expect(code).toContain('tex.colorSpace = "srgb"');
    expect(code).toContain("other.colorSpace = THREE.SRGBColorSpace");
    expect(rows.find(({ construct }) => construct === "VideoTexture")?.mapping).toBe("approximate");
  });

  it("migrates numeric lil-gui sliders with bound values and change handlers", () => {
    const source = `import { GUI } from "three/addons/libs/lil-gui.module.min.js";
const params = { exposure: 1, offset: 0 };
const gui = new GUI();
gui.add(params, "exposure", 0, 4, 0.01).onChange(render);
gui.add(params, "offset", -1, 1, 0.25);
gui.open();`;
    const { code, rows } = emitMigratedSource(source);
    expect(code).toContain('import { createAuraTuneOverlay as a3d_tuneOverlay } from "@aura3d/engine/devtools";');
    expect(code).toContain('["offset"]: { value: a3d_tuneModel_1["offset"], min: -1, max: 1, step: 0.25 }');
    expect(code).toContain('case "exposure": a3d_tuneModel_0["exposure"] = a3d_tuneChange.value; a3d_tuneListener_0(a3d_tuneChange.value);');
    expect(code).not.toContain("gui.add");
    expect(code.match(/gui\.open\(\)/g)).toHaveLength(1);
    expect(rows).toHaveLength(4);
    expect(emitMigratedSource(source.replace("gui.open();", "gui.destroy();")).code)
      .toMatch(/^import .*from "three\/addons\/libs\/lil-gui.module.min.js"/m);
  });

  it("leaves an initially collapsed numeric panel closed and lets the user reopen it", () => {
    const { code } = emitMigratedSource(`import { GUI } from "three/addons/libs/lil-gui.module.min.js";
const params = { focus: 500 };
const gui = new GUI();
gui.add(params, "focus", 10, 3000, 10).onChange(updateFocus);
gui.close();`);
    expect(code).toContain('toggleKey: "Backquote", hideHint: false');
    expect(code).toContain("gui.close()");
    expect(code).not.toContain("gui.open()");
    expect(code).not.toContain("lil-gui.module");
  });

  it("migrates inline EXR loads, preserving the callback's dimensions", () => {
    const source = `import { EXRLoader as Loader } from "three/addons/loaders/EXRLoader.js";
new Loader().load("image.exr", (image, info) => draw(image, info.width, info.height));
const map = await new Loader().loadAsync("map.exr?raw");
`;
    const { code, rows } = emitMigratedSource(source);
    expect(code).toContain('import { texture as a3d_exrTexture } from "@aura3d/engine";');
    expect(code).not.toMatch(/^\s*import .*from "three/m);
    expect(code).toContain('a3d_exrTexture.load("image.exr").then(');
    expect(code).toContain('(a3d_exrHandle, { width: a3d_exrHandle.texture.width, height: a3d_exrHandle.texture.height })');
    expect(code).toContain('await a3d_exrTexture.load("map.exr?raw")');
    expect(rows).toHaveLength(5);
    expect(rows.every(({ mapping }) => mapping === "approximate")).toBe(true);
    expect(emitMigratedSource(source.replace("info.width", "info.data")).code)
      .toMatch(/^import .*from "three\/addons\/loaders\/EXRLoader.js"/m);
  });

  it.each(["HDRLoader", "RGBELoader"])("migrates inline %s loads as Radiance HDR textures", (loader) => {
    const source = `import { ${loader} } from "three/addons/loaders/${loader}.js";
new ${loader}().load("image.hdr", (image, info) => draw(image, info.width));
const map = await new ${loader}().loadAsync("map.HDR#sample");`;
    const { code, rows } = emitMigratedSource(source);
    expect(code).toContain('a3d_hdrTexture.load("image.hdr").then(');
    expect(code).toContain('width: a3d_hdrHandle.texture.width');
    expect(code).toContain('await a3d_hdrTexture.load("map.HDR#sample")');
    expect(code).not.toContain(`new ${loader}`);
    expect(rows.some(({ construct, mapping }) => construct === `${loader}.load` && mapping === "approximate")).toBe(true);
    expect(emitMigratedSource(source.replace("image.hdr", "image.exr")).code)
      .not.toContain("a3d_hdrTexture");
  });

  it("ports translated box grids and their line color, but keeps unsupported material options manual", () => {
    const source = `import * as THREE from "three";
import { BoxLineGeometry as Grid } from "three/addons/geometries/BoxLineGeometry.js";
const room = new THREE.LineSegments(new Grid(6, 4, 2, 10, 8, 6).translate(0, 3, -1), new THREE.LineBasicMaterial({ color: 0xbcbcbc }));
`;
    const { code, rows } = emitMigratedSource(source);
    expect(code).toContain('from "@aura3d/engine/procedural";');
    expect(code).not.toContain("three/addons/geometries/BoxLineGeometry.js");
    expect(code).toContain('a3d_lineGeometry.custom(a3d_lineGeometry.translate(a3d_boxLineGeometry({ width: 6, height: 4, depth: 2, widthSegments: 10, heightSegments: 8, depthSegments: 6 }), [0, 3, -1]), { material: { color: "#bcbcbc", unlit: true } })');
    expect(rows.filter((row) => row.mapping === "approximate").map((row) => row.construct)).toEqual([
      'import "three/addons/geometries/BoxLineGeometry.js"', "LineSegments", "BoxLineGeometry", "LineBasicMaterial",
    ]);
    const manual = emitMigratedSource(source.replace("color: 0xbcbcbc", "color: 0xbcbcbc, opacity: 0.5"));
    expect(manual.code).toMatch(/import \{ BoxLineGeometry as Grid \} from "three\//);
  });

  it("preserves live red-channel data and nearest filtering for default unsigned-byte textures", () => {
    const { code, rows } = emitMigratedSource(`import * as THREE from "three";
const a3d_dataTexture = new Uint8Array(8);
const live = new THREE.DataTexture(a3d_dataTexture, a3d_dataTexture.length, 1, THREE.RedFormat);
live.needsUpdate = true;
const bytes = new THREE.DataTexture(rgba, 1, 1);
const floats = new THREE.DataTexture(data, 2, 2, THREE.RedFormat, THREE.FloatType);
`);
    expect(code).toContain('import { texture as a3d_dataTexture2 } from "@aura3d/engine";');
    expect(code).toContain('a3d_dataTexture2.data({ data: a3d_dataTexture, width: a3d_dataTexture.length, height: 1, format: "r8", expand: false, colorSpace: "linear" }), { minFilter: "nearest", magFilter: "nearest" }');
    expect(code).toContain("live.needsUpdate = true;");
    expect(code).toContain("new THREE.DataTexture(rgba, 1, 1)");
    expect(code).toContain("new THREE.DataTexture(data, 2, 2, THREE.RedFormat, THREE.FloatType)");
    expect(rows.filter((row) => row.construct === "DataTexture").map((row) => row.mapping)).toEqual(["approximate", "none", "none"]);
  });

  it("emits the native afterimage effect with the Three.js default and explicit damping", () => {
    const { code, rows } = emitMigratedSource(`import { AfterimagePass } from "three/addons/postprocessing/AfterimagePass.js";
const defaultTrail = new AfterimagePass();
const trail = new AfterimagePass(0.8);
`);
    expect(code).toContain("const defaultTrail = effects.afterimage({ decay: 0.96 })");
    expect(code).toContain("const trail = effects.afterimage({ decay: 0.8 })");
    expect(code).not.toMatch(/^\s*import .*from "three/m);
    expect(rows.map((row) => row.mapping)).toEqual(["approximate", "approximate", "approximate"]);
  });
  it("emits the native view-space normal preview with supported options", () => {
    const { code, rows } = emitMigratedSource(`import * as THREE from "three";
const preview = new THREE.MeshNormalMaterial();
const twoSided = new THREE.MeshNormalMaterial({ side: THREE.DoubleSide, depthWrite: false, flatShading: true });
`);
    expect(code).toContain('import { material } from "@aura3d/engine";');
    expect(code).toContain("const preview = material.normal()");
    expect(code).toContain('material.normal({ side: "double", depthWrite: false })');
    expect(code).toContain("unmapped material keys — flatShading: true");
    expect(code).not.toContain("new THREE.MeshNormalMaterial");
    expect(rows.map((row) => row.mapping)).toEqual(["approximate", "approximate"]);
  });
  it("maps Timer updates, stable reads, and visibility resets to a manually stepped frame loop", () => {
    const { code, rows } = emitMigratedSource(`import * as THREE from "three";
const timer = new THREE.Timer();
timer.connect(document);
function frame() {
  timer.update();
  return [timer.getDelta(), timer.getDelta(), timer.getElapsed()];
}
check(frame);
`);
    expect(rows.filter((row) => row.construct.startsWith("Timer")).map((row) => row.construct)).toEqual([
      "Timer", "Timer.connect", "Timer.update", "Timer.getDelta", "Timer.getDelta", "Timer.getElapsed",
    ]);
    expect(code).toContain('import { createFrameLoop as a3d_createFrameLoop } from "@aura3d/engine";');
    expect(code).not.toContain("new THREE.Timer");
    const doc = new EventTarget() as EventTarget & { hidden: boolean };
    doc.hidden = false;
    let ms = 1000;
    const check = (frame: () => number[]) => {
      ms += 125;
      expect(frame()).toEqual([0.125, 0.125, 0.125]);
      doc.hidden = true;
      ms += 1000;
      expect(frame()).toEqual([0, 0, 0.125]);
      doc.hidden = false;
      doc.dispatchEvent(new Event("visibilitychange"));
      ms += 250;
      expect(frame()).toEqual([0.25, 0.25, 0.375]);
    };
    const body = code.replace(/^import .*\n/, "");
    new Function("a3d_createFrameLoop", "globalThis", "document", "check", body)(
      createFrameLoop, { performance: { now: () => ms } }, doc, check,
    );
  });

  it("leaves Timer uses with unsupported lifecycle or escaped references unresolved", () => {
    for (const other of ["timer.dispose();", "use(timer);", "timer.update(timestamp);"]) {
      const { code, rows } = emitMigratedSource(`import * as THREE from "three";
const timer = new THREE.Timer();
timer.update();
${other}
`);
      expect(code).toContain("new THREE.Timer()");
      expect(rows.find((row) => row.construct === "Timer")?.mapping).toBe("none");
    }
  });

  it("starts an assignment-initialized timer at init, not at declaration", () => {
    const { code } = emitMigratedSource(`import * as THREE from "three";
let timer, other;
function init() {
  timer = new THREE.Timer();
}
function frame() {
  timer.update();
  return [timer.getDelta(), timer.getElapsed()];
}
check(init, frame);`);
    expect(code).not.toContain("new THREE.Timer");
    let ms = 100;
    const check = (init: () => void, frame: () => number[]) => {
      ms = 1000;
      init();
      ms += 125;
      expect(frame()).toEqual([0.125, 0.125]);
    };
    new Function("a3d_createFrameLoop", "globalThis", "check", code.replace(/^import .*\n/, ""))(
      createFrameLoop, { performance: { now: () => ms } }, check,
    );
  });
  it("uses unshadowed factory bindings in the cube example's scene, camera and material declarations", () => {
    const { code } = emitMigratedSource(`
import * as THREE from "three";
let camera, scene;
let a3d_camera;
function init() {
  camera = new THREE.PerspectiveCamera(70, 1, 0.1, 100);
  scene = new THREE.Scene();
  const material = new THREE.MeshBasicMaterial({ color: 0xff0000 });
  return material;
}
`);
    expect(code).toContain('import { camera as a3d_camera2, material as a3d_material, scene as a3d_scene }');
    expect(code).toContain("camera = a3d_camera2.perspective(");
    expect(code).toContain("scene = a3d_scene()");
    expect(code).toContain("const material = a3d_material.basic(");
    expect(() => transformSync(code, { loader: "js" })).not.toThrow();
  });

  it("keeps Mesh as a composition task and safely migrates its nested geometry", () => {
    const { code } = emitMigratedSource(`
const mesh = new THREE.Mesh(new THREE.PlaneGeometry(8, 8), new THREE.MeshBasicMaterial({ map: texture }));
`);
    expect(code).toContain("new THREE.Mesh(primitives.plane(");
    expect(code).toContain("emit the matching primitives.* or model() node");
    expect(code).not.toContain("primitives()");
    expect(() => transformSync(code, { loader: "js" })).not.toThrow();
  });

  it("does not rewrite nested constructor text inside generated guidance", () => {
    const { code } = emitMigratedSource(`
const lod = new THREE.LOD(new THREE.PlaneGeometry(8, 8));
const plane = new THREE.PlaneGeometry(8, 8);
`);
    expect(code).toContain("map args (new THREE.PlaneGeometry(8, 8))");
    expect(code).toContain("const plane = primitives.plane(");
    expect(() => transformSync(code, { loader: "js" })).not.toThrow();
  });

  it("reports renderer calls without deleting awaited, chained, nested or unrelated calls", () => {
    const { code, rows } = emitMigratedSource(`
objects.normal.renderer = new THREE.WebGLRenderer();
const renderer = new THREE.WebGPURenderer();
await renderer.render(scene, camera);
objects.normal.renderer.setSize(width, height);
renderer.setClearColor(getColor().getHex(), 1);
renderer.setAnimationLoop(animate);
composer.render();
`);
    expect(code).toContain("await renderer.render(scene, camera);");
    expect(code).toContain("objects.normal.renderer.setSize(width, height);");
    expect(code).toContain("renderer.setClearColor(getColor().getHex(), 1);");
    expect(code).toContain("renderer.setAnimationLoop(animate);");
    expect(code).toContain("composer.render();");
    expect(code).not.toContain("createAuraApp({ resize: true })");
    expect(rows.map(({ construct }) => construct)).toEqual([
      "WebGLRenderer", "WebGPURenderer", "renderer.render(scene, camera)",
      "objects.normal.renderer.setSize(width, height)", "renderer.setClearColor(getColor().getHex(), 1)",
      "renderer.setAnimationLoop(animate)",
    ]);
    expect(() => transformSync(code, { loader: "js", format: "esm" })).not.toThrow();
  });

  it("does not emit a bogus root export for the glTF add-on import", () => {
    const { code, rows } = emitMigratedSource(`
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
const gltf = await new GLTFLoader().loadAsync("./model.glb");
`);
    expect(code).toContain("use model(assets.<typedKey>)");
    expect(code).not.toContain('from "@aura3d/engine"');
    expect(rows[0]).toMatchObject({ mapping: "approximate" });
  });

  it("retains box segment counts as public primitive params", () => {
    const { code } = emitMigratedSource("new THREE.BoxGeometry(2, 3, 4, widths, heights, depths);");
    expect(code).toContain("primitives.box({ size: [2, 3, 4], params: { widthSegments: widths, heightSegments: heights, depthSegments: depths } })");
  });

  it("retains basic texture slots, including shorthand, and translates side constants", () => {
    const { code } = emitMigratedSource(
      "new THREE.MeshBasicMaterial({ map, alphaMap: textures.get('mask,a'), side: THREE.DoubleSide, wireframe: true });",
    );
    expect(code).toContain(`material.basic({ map: map, alphaMap: textures.get('mask,a'), side: "double" })`);
    expect(code).toContain("unmapped material keys — wireframe: true");
  });

  it("keeps Lambert emission and normal maps without introducing PBR", () => {
    const { code } = emitMigratedSource("new THREE.MeshLambertMaterial({ emissive: 0x334455, normalMap: normals });");
    expect(code).toContain('material.lambert({ emissive: "#334455", normalMap: normals })');
  });

  it("keeps Phong specular color and shininess", () => {
    const { code } = emitMigratedSource("new THREE.MeshPhongMaterial({ specular: 0xff9900, shininess: 64 });");
    expect(code).toContain('material.phong({ specular: "#ff9900", shininess: 64 })');
  });

  it("preserves HemisphereLight intensity and the Three.js tint defaults", () => {
    const { code } = emitMigratedSource("new THREE.HemisphereLight(0x112233, 0x445566, strength);\nnew THREE.HemisphereLight();");
    expect(code).toContain('lights.hemisphere({ skyColor: "#112233", groundColor: "#445566", intensity: strength })');
    expect(code).toContain('lights.hemisphere({ skyColor: "#ffffff", groundColor: "#ffffff" })');
  });

  it("migrates the WebGPU add-on to one public adapter probe and a fallback element", () => {
    const { code, rows } = emitMigratedSource(`
import GPU from "three/addons/capabilities/WebGPU.js";
const webGPUAvailable = false;
if (GPU.isAvailable()) run();
else document.body.append(GPU.getErrorMessage());
if (GPU.isAvailable()) log();
`);
    expect(code).toContain('from "@aura3d/engine/renderer"');
    expect(code).toContain("const webGPUAvailable2 = await requestWebGPUAvailability()");
    expect(code.match(/if \(webGPUAvailable2\)/g)).toHaveLength(2);
    expect(code).toContain("document.body.append(getWebGPUErrorMessage())");
    expect(code).not.toContain("three/addons");
    expect(rows).toEqual([expect.objectContaining({ line: 2, mapping: "approximate" })]);
    expect(() => transformSync(code, { loader: "js", format: "esm" })).not.toThrow();
  });

  it("does not remove the WebGPU add-on if the binding is shadowed or escapes", () => {
    for (const use of ["mount(GPU);", "function f(GPU) { return GPU.isAvailable(); }"]) {
      const { code, rows } = emitMigratedSource(`import GPU from "three/addons/capabilities/WebGPU.js";\n${use}`);
      expect(code).toContain('from "three/addons/capabilities/WebGPU.js"');
      expect(rows[0]?.mapping).toBe("none");
    }
  });

  it("migrates typeface parsing and simple promise and callback loads", () => {
    const { code, rows } = emitMigratedSource(`
import { FontLoader as Loader } from "three/addons/loaders/FontLoader.js";
const parseTypeface = null;
const font = await new Loader().loadAsync(url);
const loader = new Loader();
loader.load(anotherUrl, (face) => log(face.measure("Hi", 2)));
const other = loader.parse(json);
`);
    expect(code).toContain('import { parseTypeface as parseTypeface2 } from "@aura3d/engine/geometry-tools";');
    expect(code).toContain("await globalThis.fetch(url).then(");
    expect(code).toContain('.then(parseTypeface2).then((face) => log(face.measure("Hi", 2)))');
    expect(code).toContain("const other = parseTypeface2(json)");
    expect(code).not.toContain("three/addons");
    expect(rows.map((row) => row.construct)).toEqual([
      'import "three/addons/loaders/FontLoader.js"', "FontLoader.loadAsync", "FontLoader",
      "FontLoader", "FontLoader.load", "FontLoader.parse",
    ]);
    expect(() => transformSync(code, { loader: "js", format: "esm" })).not.toThrow();
  });

  it("keeps the typeface add-on when Three.js text geometry or custom loader configuration remains", () => {
    const font = 'import { FontLoader } from "three/addons/loaders/FontLoader.js";';
    for (const source of [
      `${font}\nimport { TextGeometry } from "three/addons/geometries/TextGeometry.js";\nconst font = await new FontLoader().loadAsync(url);`,
      `${font}\nconst font = await new FontLoader(manager).loadAsync(url);`,
      `${font}\nconst loader = new FontLoader();\nloader.load(url, () => {}, progress);`,
    ]) {
      const { code } = emitMigratedSource(source);
      expect(code).toContain(font);
      expect(code).not.toContain("globalThis.fetch");
    }
  });
});
