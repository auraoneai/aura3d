// Exercise the two real loader implementations with a deterministic browser transport.
// The synthetic decoder exposes the face index as a dimension to detect reordering.
async function exercise(cube, direct, make) {
  const keys = ["document", "fetch", "createImageBitmap"];
  const saved = keys.map(key => Object.getOwnPropertyDescriptor(globalThis, key));
  const pending = [];
  const output = [];
  const dimension = url => Number(url.match(/(\d+)\.png$/)[1]) + (url.includes("/sky/") ? 32 : 8);
  class Picture extends EventTarget {
    set src(url) {
      this.width = this.height = dimension(url);
      pending.push(() => this.dispatchEvent(new Event("load")));
    }
  }
  try {
    globalThis.document = { createElementNS: () => new Picture() };
    globalThis.fetch = url => new Promise(resolve => {
      pending.push(() => resolve(new Response(Uint8Array.of(dimension(String(url))))));
    });
    globalThis.createImageBitmap = async blob => {
      const width = new Uint8Array(await blob.arrayBuffer())[0];
      return { width, height: width, close() {} };
    };
    const loader = direct ? null : make({}).setPath("/sky/").setPriority("high");
    for (const base of [3, 17]) {
      const url = cube ? Array.from({ length: 6 }, (_, i) => (base + i) + ".png") : base + ".png";
      let initial;
      const completed = direct ? new Promise((done, fail) => {
        initial = make({ url, done, progress: () => output.push(-9), fail });
      }) : loader.loadAsync(url);
      if (initial) output.push(initial.version, cube ? initial.images.length : +(initial.image === null));
      while (pending.length) pending.pop()();
      const value = await completed;
      output.push(+(initial === value), value.version, +value.flipY, +(value.colorSpace === "srgb"),
        value.width, value.height, +value.generateMipmaps, +value.isTexture);
      if (cube) output.push(+value.isCubeTexture, +(value.images === value.image), ...value.images.map(image => image.width));
      else output.push(value.image.width, value.image.height);
      value.needsUpdate = true;
      output.push(value.version);
      value.dispose();
    }
    return output;
  } finally {
    keys.forEach((key, index) => {
      if (saved[index]) Object.defineProperty(globalThis, key, saved[index]);
      else delete globalThis[key];
    });
  }
}

export const portCases = {};
for (const cube of [false, true]) {
  const name = cube ? "CubeTextureLoader" : "TextureLoader";
  for (const direct of [false, true]) {
    const key = name + (direct ? ".load" : "");
    portCases[key] = {
      three: ({ THREE }) => exercise(cube, direct, bindings =>
        direct ? new THREE[name]().load(...Object.values(bindings)) : new THREE[name]()),
      aura: ({ emit }) => exercise(cube, direct, bindings => emit(key, Object.keys(bindings).join(", "), bindings))
    };
  }
}
