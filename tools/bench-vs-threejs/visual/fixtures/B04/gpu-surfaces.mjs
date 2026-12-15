// RGBA32F stores the exact two filtered sun samples and the five fog
// samples on the receiver, plus floating point instance pivots on trees.
export function surfaces(device,width,height) {
  const targets = {};
  function dispose() {
    for (const t of Object.values(targets)) t.destroy();
  }
  function texture(label,w,h,format = "rgba32float") {
    targets[label] = device.createTexture({ label:"B04-"+label, size:[w,h], format,
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC });
  }
  try {
    texture("color",width,height);
    texture("depth",width,height,"depth32float");
    texture("roots",512,256);
    texture("origins",512,256);
  } catch (err) { dispose(); throw err; }
  const color = (name, clear) => ({
    view:targets[name].createView(), clearValue:[0,0,0,0], loadOp:clear?"clear":"load", storeOp:"store"
  });
  return {
    width, height, dispose,
    descriptor(roots, clear, reversed) {
      return roots ? {
        label:"B04-root-positions", colorAttachments:[color("roots",clear),color("origins",clear)]
      } : {
        label:"B04-receiver", colorAttachments:[color("color",clear)],
        depthStencilAttachment: { view:targets.depth.createView(), depthClearValue:reversed?0:1,
          depthLoadOp:clear?"clear":"load", depthStoreOp:"store" }
      };
    },
    async read() {
      const encoder = device.createCommandEncoder({label:"B04-transfer"});
      const copies = [];
      try {
        for (const name of ["color","roots","origins"]) {
          const texture = targets[name];
          const bytesPerRow = Math.ceil(texture.width*16/256)*256;
          const buffer = device.createBuffer({ label:"B04-read-"+name,
            size:texture.height*bytesPerRow, usage:GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
          copies.push({name,texture,buffer,stride:bytesPerRow/4});
          encoder.copyTextureToBuffer({ texture },{ buffer,bytesPerRow },[texture.width,texture.height]);
        }
        device.queue.submit([encoder.finish()]);
        await Promise.all(copies.map(({buffer}) => buffer.mapAsync(GPUMapMode.READ)));
        const result = {};
        for (const {name,texture,buffer,stride} of copies) {
          const source = new Float32Array(buffer.getMappedRange());
          const row = texture.width*4;
          const data = result[name] = new Float32Array(row*texture.height);
          // decodeProbes consumes lower-left receiver data like readPixels.
          // Pivot and root rows need only be in the same relative order.
          for (let y=0; y<texture.height; y++) {
            const dest = name === "color" ? texture.height-1-y : y;
            data.set(source.subarray(y*stride,y*stride+row),dest*row);
          }
        }
        return result;
      } finally { for (const {buffer} of copies) buffer.destroy(); }
    }
  };
}
