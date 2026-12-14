// Constructor and allocation semantics only. Three defers GPU storage until
// first use. Allocate Aura definitions on its public in-memory device.
function targetCase(name, inputs) {
  return {
    three: async ({ THREE }) => inputs.flatMap(args => {
      const target = new THREE[name](...args);
      const texture = target.texture;
      const slices = texture.isCubeTexture ? texture.image.length : target.depth;
      const image = texture.isCubeTexture ? texture.image[0] : texture.image;
      const values = [target.width, target.height, image.width, image.height, slices,
        +!!texture.isCubeTexture, +!!texture.isData3DTexture, +!!texture.isDataArrayTexture,
        +target.depthBuffer, +target.stencilBuffer, target.samples || 1,
        +(texture.format === THREE.RGBAFormat && texture.type === THREE.UnsignedByteType),
        +texture.generateMipmaps, target.textures.length];
      target.dispose();
      return values;
    }),
    aura: async ({ load, emit }) => {
      const { MockRenderDevice } = await load("@aura3d/engine/renderer");
      const device = new MockRenderDevice();
      try {
        return inputs.flatMap(args => {
          const source = args.map(a => typeof a === "object" ? `{ depthBuffer: ${a.depthBuffer} }` : a).join(", ");
          const definition = emit(name, source);
          const target = definition.allocate({ device });
          const texture = target.colorTexture;
          const values = [target.width, target.height, texture.width, texture.height, target.layerTargets?.length ?? 1,
            +(texture.dimension === "cube"), +(texture.dimension === "3d"), +(texture.dimension === "2d-array"),
            +definition.descriptor.depth, +definition.descriptor.stencil, target.sampleCount,
            +(texture.format === "rgba8"), +(texture.mipLevelCount > 1), target.colorTextures?.length ?? 1];
          target.dispose();
          return values;
        });
      } finally {
        device.dispose();
      }
    }
  };
}

const colorOnly = { depthBuffer: false };
const captures = [[0.125, 48, 32], [2, 900, 128]];
export const portCases = {
  WebGLRenderTarget: targetCase("WebGLRenderTarget", [[31, 17], [7, 15, colorOnly]]),
  WebGLCubeRenderTarget: targetCase("WebGLCubeRenderTarget", [[32], [16, colorOnly]]),
  WebGLArrayRenderTarget: targetCase("WebGLArrayRenderTarget", [[19, 7, 4], [8, 16, 3, colorOnly]]),
  WebGL3DRenderTarget: targetCase("WebGL3DRenderTarget", [[17, 8, 3, colorOnly], [12, 5, 7, colorOnly]]),
  CubeCamera: {
    three: async ({ THREE }) => captures.flatMap(([near, far, size]) => {
      const camera = new THREE.CubeCamera(near, far, new THREE.WebGLCubeRenderTarget(size));
      const face = camera.children[0];
      const values = [face.near, face.far, camera.renderTarget.width, ...camera.position.toArray()];
      camera.renderTarget.dispose();
      return values;
    }),
    aura: async ({ emit }) => captures.flatMap(([near, far, size]) => {
      const camera = emit("CubeCamera", `${near}, ${far}, new THREE.WebGLCubeRenderTarget(${size})`).toJSON();
      return [camera.near, camera.far, camera.resolution, ...camera.position];
    })
  }
};
