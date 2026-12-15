// Only the isolated control graph supplies this runtime. The display draw has
// already finished and its timer is closed when the visual reader calls us.
export function createControlTargets({ renderer, scene, camera, canvas, three: T, composer, output,
  backgroundMaskId = 0, unsupportedMasks = [] }) {
  if (!Array.isArray(unsupportedMasks) || unsupportedMasks.length) {
    throw new Error("unsupported control masks: " + unsupportedMasks);
  }
  if (!Number.isInteger(backgroundMaskId) || backgroundMaskId < 0 || backgroundMaskId > 0xffffffff) {
    throw new Error("invalid background maskId");
  }
  const backgroundValue = new Uint32Array([backgroundMaskId, 0, 0, 0]);
  const gpu = renderer.getContext();
  if (String(T?.REVISION) !== "187" || renderer.domElement !== canvas || !gpu ||
      gpu !== canvas.getContext("webgl2") || !gpu.getExtension("EXT_color_buffer_float")) {
    throw new Error("control requires the mounted r187 float-capable WebGL2 context");
  }
  const target = (format, type, internalFormat, colorSpace) => new T.WebGLRenderTarget(1, 1, {
    format, type, internalFormat, colorSpace, samples: 0, depthBuffer: true,
    minFilter: T.NearestFilter, magFilter: T.NearestFilter, generateMipmaps: false
  });
  const linear = target(T.RGBAFormat, T.FloatType, "RGBA32F", T.LinearSRGBColorSpace);
  const mask = target(T.RedIntegerFormat, T.UnsignedIntType, "R32UI", T.NoColorSpace);
  const materials = new Map();
  let disposed = false;

  function projected(node, source) {
    const id = source.userData?.maskId ?? node.userData?.maskId;
    if (!Number.isInteger(id) || id < 0 || id > 0xffffffff) throw new Error("missing or invalid projected maskId");
    // Project the nearest surface, including zero-ID occluders and glass.
    // B06 hair cards use the base-color texture's alpha on UV0. Reject
    // additional coverage sources that this replay cannot reproduce.
    const cutoff = source.alphaTest ?? 0;
    const map = cutoff > 0 ? source.map : null;
    if (!Number.isFinite(cutoff) || cutoff < 0 || cutoff > 1 ||
        cutoff > 0 && (!map?.isTexture || map.channel !== 0 || !map.matrix ||
          !node.geometry?.attributes?.uv || source.alphaMap || source.vertexColors || source.transparent ||
          !Number.isFinite(source.opacity) || source.opacity < 0 || source.opacity > 1) ||
        source.isShaderMaterial || source.alphaHash || source.alphaToCoverage ||
        source.displacementMap || source.clippingPlanes?.length || source.stencilWrite ||
        source.wireframe || source.transparent && (source.alphaMap || source.map || !source.opacity)) {
      throw new Error("unsupported control mask coverage");
    }
    let variants = materials.get(source);
    if (!variants) materials.set(source, variants = new Map());
    const key = map ? "cutout:" + id : id;
    let material = variants.get(key);
    if (!material) {
      // The depth vertex path includes skinning, morphs and instancing. Keep
      // fixture vertex edits (e.g. B04 wind) on that same projected geometry.
      material = new T.ShaderMaterial({
        glslVersion: T.GLSL3, toneMapped: false, blending: T.NoBlending,
        uniforms: { projectedId: { value: id }, ...(map && {
          map: { value: map }, mapTransform: { value: map.matrix },
          opacity: { value: source.opacity }, alphaTest: { value: cutoff }
        }) },
        vertexShader: T.ShaderLib.depth.vertexShader,
        fragmentShader: `uniform highp uint projectedId;
          layout(location = 0) out highp uint maskId;
          #include <uv_pars_fragment>
          #include <map_pars_fragment>
          #include <alphatest_pars_fragment>
          uniform float opacity;
          void main() {
            #ifdef USE_MAP
              vec4 diffuseColor = vec4(1.0, 1.0, 1.0, opacity);
              #include <map_fragment>
              #include <alphatest_fragment>
            #endif
            maskId = projectedId;
          }`
      });
      material.onBeforeCompile = (shader, owner) => {
        const original = shader.fragmentShader;
        source.onBeforeCompile(shader, owner);
        if (shader.fragmentShader !== original) throw new Error("custom fragment coverage in control mask");
      };
      material.customProgramCacheKey = () => source.customProgramCacheKey();
      variants.set(key, material);
    }
    if (map) {
      // ShaderMaterial needs both the renderer flags and live uniform values.
      if (map.matrixAutoUpdate) map.updateMatrix();
      material.map = material.uniforms.map.value = map;
      material.uniforms.mapTransform.value = map.matrix;
      material.alphaTest = material.uniforms.alphaTest.value = cutoff;
      material.uniforms.opacity.value = source.opacity;
    }
    material.side = source.side;
    material.visible = source.visible;
    material.polygonOffset = source.polygonOffset;
    material.polygonOffsetFactor = source.polygonOffsetFactor;
    material.polygonOffsetUnits = source.polygonOffsetUnits;
    return material;
  }

  function bind(buffer) {
    renderer.setRenderTarget(buffer);
    const framebuffer = gpu.getParameter(gpu.DRAW_FRAMEBUFFER_BINDING);
    if (!gpu.isFramebuffer(framebuffer) ||
        gpu.checkFramebufferStatus(gpu.DRAW_FRAMEBUFFER) !== gpu.FRAMEBUFFER_COMPLETE) {
      throw new Error("incomplete control capture framebuffer");
    }
    return { framebuffer, attachment: gpu.COLOR_ATTACHMENT0 };
  }

  function captureLinear({ width, height, dof }) {
    if (!composer && !dof) {
      renderer.toneMapping = T.NoToneMapping;
      const descriptor = bind(linear);
      renderer.render(scene, camera);
      return descriptor;
    }
    // B02 has already executed the full chain. OutputPass draws to screen,
    // then EffectComposer swaps buffers iff needsSwap. Copy the actual input
    // to that pass, retaining depth of field without a second transfer curve.
    if (!composer || !output || composer.passes.at(-1) !== output ||
        !output.enabled || !output.renderToScreen || !composer.renderToScreen) {
      throw new Error("missing linear control postprocessing source");
    }
    const input = output.needsSwap ? composer.writeBuffer : composer.readBuffer;
    if (input?.width !== width || input.height !== height || input.samples ||
        ![T.FloatType, T.HalfFloatType].includes(input.texture.type) ||
        ![T.NoColorSpace, T.LinearSRGBColorSpace].includes(input.texture.colorSpace)) {
      throw new Error("invalid linear control postprocessing source");
    }
    const source = bind(input);
    const descriptor = bind(linear);
    const previous = gpu.getParameter(gpu.READ_FRAMEBUFFER_BINDING);
    try {
      gpu.bindFramebuffer(gpu.READ_FRAMEBUFFER, source.framebuffer);
      gpu.blitFramebuffer(0, 0, width, height, 0, 0, width, height, gpu.COLOR_BUFFER_BIT, gpu.NEAREST);
    } finally { gpu.bindFramebuffer(gpu.READ_FRAMEBUFFER, previous); }
    return descriptor;
  }

  return {
    capture(frame) {
      if (disposed || gpu.isContextLost() || !frame || frame.width !== canvas.width || frame.height !== canvas.height ||
          !canvas.width || !canvas.height || scene.overrideMaterial || renderer.getRenderTarget() ||
          !renderer.autoClear || renderer.getScissorTest() || renderer.clippingPlanes?.length ||
          gpu.getContextAttributes()?.antialias) throw new Error("unsupported control capture state");
      const replacements = [];
      scene.traverseVisible(node => {
        if (!node.material) return;
        if (!node.isMesh) throw new Error("unsupported control mask primitive");
        const source = node.material;
        const ids = Array.isArray(source) ? source.map(m => projected(node, m)) : projected(node, source);
        replacements.push({ node, source, ids });
      });
      if (!replacements.length) throw new Error("empty control capture");
      linear.setSize(frame.width, frame.height);
      mask.setSize(frame.width, frame.height);
      const { background } = scene;
      const { toneMapping, autoClear } = renderer;
      const shadows = renderer.shadowMap.enabled;
      try {
        const radiance = captureLinear(frame);
        scene.background = null;
        renderer.shadowMap.enabled = false;
        renderer.autoClear = false;
        for (const entry of replacements) entry.node.material = entry.ids;
        const ids = bind(mask);
        gpu.clearBufferuiv(gpu.COLOR, 0, backgroundValue);
        renderer.clear(false, true, false);
        renderer.render(scene, camera);
        if (ids.framebuffer === radiance.framebuffer || gpu.getError() !== gpu.NO_ERROR || gpu.isContextLost()) {
          throw new Error("invalid control attachments");
        }
        return { gpu, frame, radiance, ids };
      } finally {
        for (const entry of replacements) entry.node.material = entry.source;
        scene.background = background;
        renderer.autoClear = autoClear;
        renderer.shadowMap.enabled = shadows;
        renderer.toneMapping = toneMapping;
        renderer.setRenderTarget(null);
      }
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      linear.dispose();
      mask.dispose();
      for (const variants of materials.values()) for (const material of variants.values()) material.dispose();
      materials.clear();
    }
  };
}
