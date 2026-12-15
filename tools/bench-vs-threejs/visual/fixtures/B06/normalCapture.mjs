// This replay uses only the isolated comparator's mounted meshes. The stock
// vertex path applies the pose, morphs, joint weights and normal matrix. Keep
// its alpha test and face orientation, then output world XYZ before any map,
// lighting, tone curve or transfer function. No pixels come from the reference.
export function comparatorNormals(T, renderer, world, camera) {
  const target = new T.WebGLRenderTarget(1, 1, {
    type:T.FloatType, format:T.RGBAFormat, internalFormat:"RGBA32F", colorSpace:T.NoColorSpace,
    minFilter:T.NearestFilter, magFilter:T.NearestFilter, samples:0, depthBuffer:true, generateMipmaps:false
  });
  const shaders = new Map();
  function normalMaterial(source) {
    if (shaders.has(source)) return shaders.get(source);
    if (source.displacementMap || source.alphaHash || source.clippingPlanes?.length ||
        source.wireframe || source.stencilWrite || source.alphaToCoverage) {
      throw new Error("Unsupported B06 normal coverage");
    }
    const material = new T.MeshStandardMaterial({
      map: source.map ?? null, alphaMap:source.alphaMap ?? null, alphaTest:source.alphaTest,
      side:source.side, opacity:source.opacity, visible:source.visible, flatShading:!!source.flatShading,
      vertexColors:source.vertexColors, blending:T.NoBlending, toneMapped:false
    });
    material.onBeforeCompile = shader => {
      const marker = "#include <normal_fragment_begin>";
      if (!shader.fragmentShader.includes(marker) || !shader.fragmentShader.includes("#include <alphatest_fragment>"))
        throw new Error("B06 normal shader lacks surface or coverage data");
      shader.fragmentShader = shader.fragmentShader.replace(marker, marker + `
        gl_FragColor = vec4(normalize(normal * mat3(viewMatrix)), 1.0);
        return;
      `);
    };
    shaders.set(source,material);
    return material;
  }
  return {
    read(width,height) {
      const previous = renderer.getRenderTarget(), background = world.background;
      const clear = renderer.getClearColor(new T.Color()).clone(), alpha = renderer.getClearAlpha();
      const shadows = renderer.shadowMap.enabled, autoClear = renderer.autoClear;
      const replacements = [];
      try {
        world.traverse(node=>{
          if (!node.isMesh) return;
          const source=node.material;
          replacements.push([node,source]);
          node.material=Array.isArray(source)?source.map(normalMaterial):normalMaterial(source);
        });
        target.setSize(width,height);
        world.background=null;
        renderer.shadowMap.enabled=false;
        renderer.autoClear=false;
        renderer.setRenderTarget(target);
        renderer.setClearColor(0,0);
        renderer.clear(true,true,false);
        renderer.render(world,camera);
        const rgba=new Float32Array(4*width*height);
        renderer.readRenderTargetPixels(target,0,0,width,height,rgba);
        const gl=renderer.getContext();
        if (gl.isContextLost() || gl.getError()!==gl.NO_ERROR) throw new Error("B06 normal readback failed");
        const normals=new Float32Array(3*width*height);
        for (let y=0, out=0; y<height; y++) {
          let i=(height-y-1)*width*4;
          for(let x=0;x<width;x++,i+=4) {
            normals[out++]=rgba[i];
            normals[out++]=rgba[i+1];
            normals[out++]=rgba[i+2];
          }
        }
        return normals;
      } finally {
        for(const [node,source] of replacements) node.material=source;
        world.background=background;
        renderer.shadowMap.enabled=shadows;
        renderer.autoClear=autoClear;
        renderer.setRenderTarget(previous);
        renderer.setClearColor(clear,alpha);
      }
    },
    dispose() {
      target.dispose();
      for (const material of shaders.values()) material.dispose();
      shaders.clear();
    }
  };
}
