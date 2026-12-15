import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import type { SceneHandle } from "../../shared/glue";

// Cesium Milk Truck, CC-BY 4.0. Pin the same bytes in both viewers.
const sha256 = "09371b34608116de5842d23abe260bf11acf3e1554daf334a647eb566eee5c49";

export async function start(canvas: HTMLCanvasElement): Promise<SceneHandle & { dispose(): void }> {
  const renderer = new THREE.WebGLRenderer({ canvas });
  renderer.setPixelRatio(1);
  renderer.setSize(640, 360, false);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  const scene = new THREE.Scene();
  scene.background = new THREE.Color("#1a1d24");
  const camera = new THREE.PerspectiveCamera(40, 640 / 360, 0.14, 100);
  camera.position.set(0, 1, 7);
  const sun = new THREE.DirectionalLight("#fff4e0", 1.1);
  sun.position.set(5, 8, 4);
  scene.add(sun, new THREE.AmbientLight("#ffffff", 0.6));

  const response = await fetch("/model.glb");
  if (!response.ok) throw new Error(`Truck load failed: ${response.status}`);
  const bytes = await response.arrayBuffer();
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  const hex = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
  if (hex !== sha256) throw new Error("Truck integrity check failed");
  const truck = (await new GLTFLoader().parseAsync(bytes, "/")).scene;
  const bounds = new THREE.Box3().setFromObject(truck, true);
  const center = bounds.getCenter(new THREE.Vector3());
  const scale = 2 / (bounds.max.y - bounds.min.y);
  const mount = new THREE.Group();
  mount.scale.setScalar(scale);
  mount.position.set(-center.x, -bounds.min.y, -center.z).multiplyScalar(scale);
  mount.add(truck);
  scene.add(mount);

  const controls = new OrbitControls(camera, canvas);
  controls.target.set(0, 1, 0);
  controls.enablePan = false;
  controls.enableZoom = false;
  controls.minPolarAngle = THREE.MathUtils.degToRad(5);
  controls.maxPolarAngle = THREE.MathUtils.degToRad(175);
  controls.rotateSpeed = canvas.clientHeight / 1440; // 0.25 degrees per pixel
  return {
    frame(dt) { controls.update(dt); renderer.render(scene, camera); },
    dispose() {
      controls.dispose();
      const materials = new Set<THREE.Material>();
      const textures = new Set<THREE.Texture>();
      truck.traverse(node => {
        if (!(node instanceof THREE.Mesh)) return;
        node.geometry.dispose();
        for (const material of [node.material].flat()) materials.add(material);
      });
      for (const material of materials) {
        for (const value of Object.values(material)) {
          if (value instanceof THREE.Texture) textures.add(value);
        }
        material.dispose();
      }
      for (const texture of textures) texture.dispose();
      renderer.dispose();
    }
  };
}
