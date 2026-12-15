// The isolated comparison runtime injects the addon. Never import it from
// the product graph. Preserve the existing wind hook and the sun sweep.
export function controlSun({ scene, camera, renderer }, { three: T, CSM }) {
  const original = scene.children.filter(n => n.isDirectionalLight);
  if (original.length !== 1 || typeof CSM !== "function") throw new Error("B04 requires one sun and CSM");
  const [sun] = original;
  scene.remove(sun);
  const saved = [T.ShaderChunk.lights_fragment_begin, T.ShaderChunk.lights_pars_begin];
  const system = new CSM({
    camera, parent: scene, cascades: 2, mode: "practical", maxFar: 96,
    shadowMapSize: sun.shadow.mapSize.x, lightIntensity: sun.intensity,
    lightNear: 0.05, lightFar: 400
  });
  system.fade = true;
  const hooks = new Map();
  scene.traverse(mesh => {
    if (!mesh.isMesh) return;
    for (const material of [mesh.material].flat()) {
      if (hooks.has(material)) continue;
      const { onBeforeCompile, customProgramCacheKey } = material;
      const key = material.customProgramCacheKey();
      hooks.set(material, { onBeforeCompile, customProgramCacheKey });
      system.setupMaterial(material);
      const inject = material.onBeforeCompile;
      material.onBeforeCompile = function(...args) {
        onBeforeCompile.apply(this, args);
        inject.apply(this, args);
      };
      material.customProgramCacheKey = () => key + ":B04-CSM";
      material.needsUpdate = true;
    }
  });
  let snapshot;
  return {
    before(state) {
      snapshot = undefined;
      camera.aspect = state.width / state.height;
      camera.position.fromArray(state.camera.position);
      camera.lookAt(...state.camera.target);
      camera.updateProjectionMatrix();
      camera.updateMatrixWorld();
      system.lightDirection.fromArray(state.sun).normalize().negate();
      if (!state.index || state.resize) system.updateFrustums();
      system.update();
    },
    after() {
      if (!system.lights.every(light => light.castShadow && light.shadow.map?.width > 0)) {
        throw new Error("B04 missing submitted control cascade");
      }
      const material = scene.getObjectByName("hillside").material;
      const uniforms = system.shaders.get(material)?.uniforms;
      if (!uniforms || uniforms.CSM_cascades?.value?.length !== 2) throw new Error("B04 missing control splits");
      const range = uniforms.shadowFar.value - uniforms.cameraNear.value;
      // r187 uses viewSpaceZ / (shadowFar-cameraNear) and a quadratic fade.
      const fits = uniforms.CSM_cascades.value.map(({ x, y }, index) => ({
        index, splitNear: index ? x*range : camera.near, splitFar: y*range, blendStart: (y-y*y/8)*range
      }));
      snapshot = {
        submissionFrameId: renderer.info.render.frame,
        camera: { near: camera.near, far: camera.far,
          viewProjectionMatrix: new T.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).toArray() },
        fits
      };
    },
    submitted() {
      if (!snapshot) throw new Error("No B04 control frame");
      return snapshot;
    },
    dispose() {
      system.dispose();
      system.remove();
      for (const light of system.lights) light.shadow.dispose();
      for (const [material, hook] of hooks) Object.assign(material, hook);
      [T.ShaderChunk.lights_fragment_begin, T.ShaderChunk.lights_pars_begin] = saved;
      scene.add(sun);
    }
  };
}
