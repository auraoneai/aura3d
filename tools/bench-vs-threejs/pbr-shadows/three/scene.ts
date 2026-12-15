import * as THREE from "three";
import type { SceneHandle } from "../../shared/glue";

export async function start(canvas: HTMLCanvasElement): Promise<SceneHandle> {
  const renderer = new THREE.WebGLRenderer({ canvas });
  renderer.setPixelRatio(1);
  renderer.setSize(640, 360, false);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color("#182230");
  const camera = new THREE.PerspectiveCamera(45, 640 / 360, 0.05, 100);
  camera.position.set(0, 1.4, 4);
  camera.lookAt(0, 0.8, 0);

  const sun = new THREE.DirectionalLight("#ffffff", 3);
  sun.position.set(3, 4, 0);
  sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024);
  sun.shadow.bias = -0.001;
  // The sun is five units from the origin, so this box spans eight units about the origin.
  Object.assign(sun.shadow.camera, { left: -4, right: 4, top: 4, bottom: -4, near: 1, far: 9 });
  sun.shadow.camera.updateProjectionMatrix();
  scene.add(sun, new THREE.AmbientLight("#ffffff", 0.5));

  const floor = new THREE.Mesh(
    new THREE.PlaneGeometry(6, 6),
    new THREE.MeshStandardMaterial({ color: "#8593a3", roughness: 0.55 })
  );
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;

  const cube = new THREE.Mesh(
    new THREE.BoxGeometry(),
    new THREE.MeshStandardMaterial({ color: "#d58450", metalness: 0.6, roughness: 0.35 })
  );
  cube.position.y = 0.5;
  cube.castShadow = true;
  cube.receiveShadow = true;
  scene.add(floor, cube);

  return {
    frame(dt) {
      cube.rotation.y += dt;
      renderer.render(scene, camera);
    }
  };
}
