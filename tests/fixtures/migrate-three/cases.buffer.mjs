// Three vertices per probe so the emitted source can be attached to a real triangle.
const samples = {
  BufferAttribute: [
    [new Int8Array([-128, -32, 0, 32, 64, 127]), 2, true],
    [new Uint8Array([5, 128, 255]), 1, false]
  ],
  Float32BufferAttribute: [[[1 / 3, -1, 4, 0.1, 0, 7, -3, 5, 9], 3], [[0.2, 2, -3], 1]],
  Uint16BufferAttribute: [[[0, 32768, 65535], 1, true], [[65537, -1, 8, 512, 256, 0], 2]],
  Uint32BufferAttribute: [[[0, 2147483648, 4294967295], 1, true], [[65536, 65537, 1000000], 1]]
};
function read(view, array) {
  return [view.count, view.itemSize, Number(view.normalized), array.BYTES_PER_ELEMENT, ...array,
    ...Array.from(array, (_, i) => view.getComponent(Math.floor(i / view.itemSize), i % view.itemSize))];
}
const canvases = [{ width: 17, height: 31 }, { width: 128, height: 64 }];
export const portCases = Object.fromEntries(Object.entries(samples).map(([name, probes]) => [name, {
  three: async ({ THREE }) => probes.flatMap(args => {
    const attribute = new THREE[name](...args);
    return read(attribute, attribute.array);
  }),
  aura: async ({ emit, load }) => {
    const { Geometry } = await load("@aura3d/engine/renderer");
    return probes.flatMap(([values, size, normalized]) => {
      const data = Array.isArray(values) ? JSON.stringify(values) : `new ${values.constructor.name}(${JSON.stringify([...values])})`;
      const source = emit(name, [data, size, normalized].filter(v => v !== undefined).join(", "));
      const geometry = Geometry.triangle();
      try {
        geometry.setAttribute("signal", source);
        return read(geometry.getAttribute("signal"), source.data);
      } finally {
        geometry.dispose();
      }
    });
  }
}]));
portCases.CanvasTexture = {
  three: async ({ THREE }) => canvases.flatMap(canvas => {
    const t = new THREE.CanvasTexture(canvas);
    const before = t.version;
    t.needsUpdate = true;
    const values = [t.image.width, t.image.height, t.image === canvas, t.colorSpace === THREE.NoColorSpace, t.flipY, t.generateMipmaps,
      t.wrapS === THREE.ClampToEdgeWrapping, t.wrapT === THREE.ClampToEdgeWrapping, t.minFilter === THREE.LinearMipmapLinearFilter,
      t.magFilter === THREE.LinearFilter, t.anisotropy, t.version - before];
    t.dispose();
    return values.map(Number);
  }),
  aura: async ({ emit }) => canvases.flatMap(canvas => {
    const t = emit("CanvasTexture", "canvas", { canvas });
    const before = t.texture.revision;
    t.needsUpdate = true;
    const values = [t.texture.width, t.texture.height, t.texture.source === canvas, t.colorSpace === "linear", t.flipY, t.generateMipmaps,
      t.wrapS === "clamp", t.wrapT === "clamp", t.minFilter === "linear-mipmap-linear",
      t.magFilter === "linear", t.anisotropy, t.texture.revision - before];
    t.dispose();
    return values.map(Number);
  })
};
