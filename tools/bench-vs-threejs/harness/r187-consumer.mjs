// Only invoked by the benchmark runner. No product entry imports this control
// or resolves its dependencies. Each generated entry has its own esbuild graph.
import { THREE_R187_VERSION } from "../shared/arms.mjs";

const controls = {};
for (const profile of ["cube", "pbr", "gltf", "hdr", "post", "physics", "compute"]) {
  const gpu = profile === "compute";
  const camera = profile === "gltf" ? "0, 0, 4" : "2, 2, 4";
  const setup = {
    pbr: `renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
const sun = new THREE.DirectionalLight(0xffffff, 2);
sun.position.set(5, 8, 4);
sun.shadow.mapSize.set(1024, 1024);
Object.assign(sun.shadow.camera, { left: -6, right: 6, top: 6, bottom: -6, near: 0.1, far: 30 });
sun.castShadow = subject.castShadow = true;
const ground = new THREE.Mesh(new THREE.PlaneGeometry(8, 8), new THREE.MeshStandardMaterial({ color: 0x888888 }));
ground.receiveShadow = true;
ground.rotation.x = -Math.PI / 2;
ground.position.y = -0.5;
scene.add(sun, ground);`,
    gltf: `import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
const { MeshoptDecoder } = await import(new URL("dist/aura-decoders/meshopt/meshopt_decoder.mjs", location.href).href);
const subject = (await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).loadAsync("dist/meshopt-spheres.glb")).scene;
scene.add(subject, new THREE.AmbientLight(0xffffff, 2));`,
    hdr: `import { HDRLoader } from "three/examples/jsm/loaders/HDRLoader.js";
const hdr = await new HDRLoader().loadAsync("dist/studio_small_08_1k.hdr");
scene.environment = new THREE.PMREMGenerator(renderer).fromEquirectangular(hdr).texture;`,
    post: `import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";
const composer = new EffectComposer(renderer);
composer.addPass(new RenderPass(scene, camera));
composer.addPass(new UnrealBloomPass(new THREE.Vector2(400, 300), 0.35, 0.6, 0.2));
composer.addPass(new OutputPass());`,
    physics: `const rapier = await import("@dimforge/rapier3d-compat");
await rapier.init({});
const simulation = new rapier.World({ x: 0, y: -9.81, z: 0 });
simulation.timestep = 1 / 60;
const body = simulation.createRigidBody(rapier.RigidBodyDesc.dynamic().setTranslation(0, 1, 0));
simulation.createCollider(rapier.ColliderDesc.cuboid(0.5, 0.5, 0.5), body);
for (let i = 0; i < 24; i++) simulation.step();
subject.position.copy(body.translation());
if (!(subject.position.y > 0 && subject.position.y < 0.5)) throw Error("Physics integration failed");`,
    compute: `import { Fn, instancedArray, uint } from "three/tsl";
await renderer.init();
if (!renderer.backend.isWebGPUBackend) throw Error("WebGPU fallback");
const output = instancedArray(1, "uint");
const kernel = Fn(() => { output.element(uint(0)).assign(uint(37)); })().compute(1, [1]);
await renderer.computeAsync(kernel);
if (new Uint32Array(await renderer.getArrayBufferAsync(output.value))[0] !== 37) throw Error("Bad compute readback");`
  }[profile] ?? "";
  const material = profile === "pbr" || profile === "hdr"
    ? "MeshStandardMaterial({ color: 0xd86a3a, roughness: 0.45, metalness: 0.3 })"
    : "MeshBasicMaterial({ color: 0xd86a3a })";
  controls[profile] = `import * as THREE from "${gpu ? "three/webgpu" : "three"}";
const renderer = new THREE.${gpu ? "WebGPU" : "WebGL"}Renderer({ antialias: true });
renderer.setPixelRatio(1);
renderer.setSize(400, 300);
document.getElementById("app").appendChild(renderer.domElement);
const scene = new THREE.Scene();
scene.background = new THREE.Color("#000000");
const camera = new THREE.PerspectiveCamera(45, 4/3, 0.1, 100);
camera.position.set(${camera});
camera.lookAt(0, 0, 0);
${profile === "gltf" ? "" : `const subject = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.${material});
scene.add(subject);`}
${setup}
${profile === "post" ? "composer.render();" : "renderer.render(scene, camera);"}
document.documentElement.dataset.r187CubeReady = "${gpu ? "webgpu" : "webgl2"}";
`;
}
process.stdout.write(JSON.stringify({ version: THREE_R187_VERSION, controls }));
