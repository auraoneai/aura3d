// The same observable loader actions run against r187 and the emitted Aura constructor.
// Substitute only I/O and browser decoders to keep callbacks deterministic under Node.
const managerProbe = async (make) => {
  const events = [];
  const manager = make("LoadingManager", {
    complete: () => events.push(4),
    progress: (url, done, total) => events.push(2, url.length, done, total),
    failure: (url) => events.push(3, url.length)
  });
  manager.onStart = (url, done, total) => events.push(1, url.length, done, total);
  manager.itemStart("model");
  manager.itemStart("texture");
  manager.itemEnd("texture");
  manager.itemError("model");
  manager.itemEnd("model");
  manager.itemStart("retry");
  manager.itemEnd("retry");
  const pattern = /\.png$/g;
  const handler = {};
  manager.addHandler(pattern, handler).setURLModifier((path) => "v/" + path);
  const signal = manager.abortController.signal;
  events.push(+(manager.getHandler("a.png") === handler), +(manager.getHandler("a.png") === handler),
    +(manager.removeHandler(pattern).getHandler("a.png") === null), +(manager.resolveURL("cafe\u0301") === "v/café"),
    +(manager.abort() === manager), +signal.aborted, +manager.abortController.signal.aborted);
  return events;
};

const loaderProbe = (name) => async (make) => {
  const manager = make("LoadingManager");
  const loader = make(name, { manager });
  const headers = { Accept: "application/octet-stream" };
  const result = [+(loader.manager === manager), +loader.withCredentials, +(loader.crossOrigin === "anonymous"),
    +(loader.setRequestHeader(headers).setWithCredentials(true).setPath("folder/").setResourcePath("./")
      .setPriority("low").setCache("no-store").setCrossOrigin("use-credentials") === loader),
    loader.path.length, loader.resourcePath.length, +loader.withCredentials, loader.requestHeader.Accept.length,
    +(loader.priority === "low"), +(loader.cache === "no-store"), +(loader.crossOrigin === "use-credentials")];
  if (name === "ImageBitmapLoader") {
    result.push(+loader.isImageBitmapLoader, +(loader.options.premultiplyAlpha === "none"),
      +(loader.setOptions({ imageOrientation: "flipY" }) === loader), +(loader.options.imageOrientation === "flipY"),
      +("premultiplyAlpha" in loader.options));
  }
  if (name === "FileLoader") {
    result.push(+(loader.responseType === ""), +(loader.mimeType === ""),
      +(loader.setResponseType("json").setMimeType("application/json") === loader), +(loader.responseType === "json"),
      +(loader.mimeType === "application/json"));
  }
  return result;
};

const callProbe = (name) => async (make, THREE) => {
  const restore = [];
  function replace(key, value) {
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
    restore.push(() => descriptor ? Object.defineProperty(globalThis, key, descriptor) : Reflect.deleteProperty(globalThis, key));
  }
  const audio = {
    async decodeAudioData(bytes, success) {
      const buffer = { length: bytes.byteLength, sampleRate: new Uint8Array(bytes)[2] };
      success?.(buffer);
      return buffer;
    }
  };
  if (THREE && name === "AudioLoader") THREE.AudioContext.setContext(audio);
  const observed = [];
  try {
    if (!globalThis.ProgressEvent) replace("ProgressEvent", class extends Event {
      constructor(type, props) { super(type); Object.assign(this, props); }
    });
    replace("createImageBitmap", async (blob, options) => ({
      width: blob.size, height: +(options.imageOrientation === "flipY"), close() {},
      conversion: +(options.colorSpaceConversion === "none")
    }));
    replace("fetch", async (input, init) => {
      const url = typeof input === "string" ? input : input.url;
      const signal = init?.signal ?? input.signal;
      if (url.endsWith("/fail")) throw new Error("transport failed");
      if (url.endsWith("/abort")) return new Promise((_, reject) => {
        if (signal.aborted) reject(signal.reason);
        else signal.addEventListener("abort", () => reject(signal.reason), { once: true });
      });
      observed.push(+(url === "https://fixture.invalid/files/ok"));
      return new Response("[17,29]", { headers: { "Content-Length": "7" } });
    });

    const manager = make("LoadingManager");
    manager.setURLModifier((url) => "https://fixture.invalid/" + url);
    const loader = make(name, { manager }).setPath("files/");
    if (name === "AudioLoader" && !THREE) loader.context = audio;
    if (name === "ImageBitmapLoader") loader.setOptions({ imageOrientation: "flipY" });
    const counts = [];
    manager.onProgress = (_url, done, total) => counts.push(done, total);
    let failures = 0;
    manager.onError = () => failures++;
    for (const url of ["ok", "fail", "abort"]) {
      const settled = new Promise((resolve) => { manager.onLoad = resolve; });
      const output = [];
      const result = loader.load(url, (value) => {
        if (name === "FileLoader") output.push(value.length, value.charCodeAt(1));
        if (name === "AudioLoader") output.push(value.length, value.sampleRate);
        if (name === "ImageBitmapLoader") output.push(value.width, value.height, value.conversion);
      }, (event) => output.push(event.loaded, event.total, +event.lengthComputable), (error) => output.push(+(error.name === "AbortError")));
      if (url === "abort") manager.abort();
      await settled;
      observed.push(+(result === undefined), ...output, failures);
    }
    if (name === "FileLoader") {
      const settled = new Promise((resolve) => { manager.onLoad = resolve; });
      const [first, second] = await Promise.all([loader.setResponseType("json").loadAsync("ok"), loader.loadAsync("ok")]);
      await settled;
      observed.push(...first, +(first === second));
    }
    return [...observed, ...counts];
  } finally {
    if (THREE && name === "AudioLoader") THREE.AudioContext.setContext(undefined);
    for (const reset of restore.reverse()) reset();
  }
};

function paired(probe) {
  return {
    three: ({ THREE }) => probe((name, bindings = {}) => new THREE[name](...Object.values(bindings)), THREE),
    aura: ({ emit }) => probe((name, bindings = {}) => emit(name, Object.keys(bindings).join(", "), bindings))
  };
}

export const portCases = {
  LoadingManager: paired(managerProbe),
  FileLoader: paired(loaderProbe("FileLoader")),
  "FileLoader.load": paired(callProbe("FileLoader")),
  ImageBitmapLoader: paired(loaderProbe("ImageBitmapLoader")),
  "ImageBitmapLoader.load": paired(callProbe("ImageBitmapLoader")),
  AudioLoader: paired(loaderProbe("AudioLoader")),
  "AudioLoader.load": paired(callProbe("AudioLoader"))
};
