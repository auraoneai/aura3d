// Loaded before the page on iOS when the address ends in "#a3d-memory". iOS ends a page that passes about 2 GB and gives no
// breakdown, so this counts the big allocations a page makes and streams the totals to the test app, which keeps the last one.
// "Live" means not yet garbage collected. It slows the page and cannot see inside workers, so use it for memory only, not speed.
(() => {
  const app = window.webkit && webkit.messageHandlers && webkit.messageHandlers.a3dMemory;
  if (!app || !location.hash.startsWith("#a3d-memory")) return;
  // Two experiments that change one cause at a time: does the page survive with tiny images, or with one model file loading at a time?
  if (location.hash.includes("tiny-images")) {
    const decode = window.createImageBitmap;
    window.createImageBitmap = async function (source, ...rest) {
      const full = await decode.call(window, source, ...rest), w = Math.max(1, full.width >> 3), h = Math.max(1, full.height >> 3);
      const small = await decode.call(window, full, { resizeWidth: w, resizeHeight: h, premultiplyAlpha: "none", colorSpaceConversion: "none" });
      full.close();
      return small;
    };
  }
  if (location.hash.includes("one-by-one")) {
    const get = window.fetch; let line = Promise.resolve();
    window.fetch = function (input, init) {
      if (!/\.glb(\?|$)/.test(String(input && input.url || input))) return get.call(window, input, init);
      const turn = line; let release; line = new Promise((r) => { release = r; });
      return turn.then(() => get.call(window, input, init)).finally(() => setTimeout(release, 250));
    };
  }
  const MIN = 64 * 1024, live = new Map(), made = {}, buffers = new WeakSet(), wasm = [], canvases = [], workers = {}, uploads = {};
  const gone = new FinalizationRegistry(({ key, bytes }) => { const e = live.get(key); if (e) { e.bytes -= bytes; e.count--; if (e.count <= 0) live.delete(key); } });
  const short = (u) => String(u).replace(/^https?:\/\/[^/]+\/(aura3d\/)?/, "").replace(/\?.*$/, "");
  const where = () => (new Error().stack || "").split("\n").filter((l) => /https?:/.test(l)).slice(0, 3).map((l) => l.replace(/https?:\/\/\S*\//, "")).join(" < ");
  const add = (kind, label, bytes, object) => {
    if (!(bytes >= MIN)) return;
    const key = kind + " | " + label, e = live.get(key) || { bytes: 0, count: 0 };
    e.bytes += bytes; e.count++; live.set(key, e);
    made[kind] = (made[kind] || 0) + bytes;
    gone.register(object, { key, bytes });
  };
  const buffer = (kind, label, b) => { if (b instanceof RawBuffer && !buffers.has(b) && b.byteLength >= MIN) { buffers.add(b); add(kind, label, b.byteLength, b); } };

  const RawBuffer = window.ArrayBuffer;
  const wrap = (name, done) => {
    const Raw = window[name];
    if (!Raw) return;
    const P = new Proxy(Raw, { construct(t, args, self) { const o = Reflect.construct(t, args, self === P ? t : self); done(o, args); return o; } });
    Raw.prototype.constructor = P;
    window[name] = P;
  };
  wrap("ArrayBuffer", (o) => { if (o.byteLength >= MIN) buffer("js array", where(), o); });
  const Typed = Object.getPrototypeOf(Uint8Array);
  for (const n of ["Uint8Array", "Uint8ClampedArray", "Int8Array", "Uint16Array", "Int16Array", "Uint32Array", "Int32Array", "Float32Array", "Float64Array"]) wrap(n, (o) => { if (o.byteLength >= MIN) buffer("js array", where(), o.buffer); });
  const after = (proto, name, done) => {
    const f = proto && proto[name];
    if (typeof f !== "function") return;
    proto[name] = function (...a) { const r = f.apply(this, a); try { done.call(this, r, a); } catch {} return r; };
  };
  after(RawBuffer.prototype, "slice", (r) => { if (r.byteLength >= MIN) buffer("js array", "slice " + where(), r); });
  after(Typed.prototype, "slice", (r) => { if (r.byteLength >= MIN) buffer("js array", "slice " + where(), r.buffer); });
  after(Response.prototype, "arrayBuffer", function (p) { const u = short(this.url); p.then((b) => buffer("file bytes", u, b), () => {}); });
  after(Response.prototype, "blob", function (p) { const u = short(this.url); p.then((b) => add("file blob", u, b.size, b), () => {}); });
  after(Response.prototype, "text", function (p) { const u = short(this.url); p.then((s) => { made["text files"] = (made["text files"] || 0) + s.length; }, () => {}); });
  after(Blob.prototype, "arrayBuffer", (p) => p.then((b) => buffer("file bytes", "from blob " + where(), b), () => {}));
  after(window, "createImageBitmap", (p) => { const w = where(); p.then((b) => add("decoded image", b.width + "x" + b.height + " " + w, b.width * b.height * 4, b), () => {}); });
  after(CanvasRenderingContext2D.prototype, "getImageData", (d) => { buffers.add(d.data.buffer); add("canvas pixels read", d.width + "x" + d.height + " " + where(), d.data.byteLength, d.data.buffer); });
  if (window.OffscreenCanvasRenderingContext2D) after(OffscreenCanvasRenderingContext2D.prototype, "getImageData", (d) => { buffers.add(d.data.buffer); add("canvas pixels read", d.width + "x" + d.height + " " + where(), d.data.byteLength, d.data.buffer); });
  const audio = (b) => add("decoded audio", b.duration.toFixed(1) + " s x" + b.numberOfChannels + " " + where(), b.length * b.numberOfChannels * 4, b);
  if (window.BaseAudioContext) { after(BaseAudioContext.prototype, "decodeAudioData", (p) => p && p.then(audio, () => {})); after(BaseAudioContext.prototype, "createBuffer", audio); }
  const canvas = (c) => { if (c && canvases.length < 4000) canvases.push(new WeakRef(c)); };
  after(Document.prototype, "createElement", (e) => { if (e.tagName === "CANVAS") canvas(e); });
  wrap("OffscreenCanvas", canvas);
  wrap("Worker", (_, a) => { const u = short(a[0]); workers[u] = (workers[u] || 0) + 1; });
  for (const n of ["instantiate", "instantiateStreaming"]) after(WebAssembly, n, (p) => { const w = where(); p.then((r) => { for (const [k, v] of Object.entries((r.instance || r).exports)) if (v instanceof WebAssembly.Memory) wasm.push({ label: k + " " + w, memory: v }); }, () => {}); });

  // Bytes handed to the GPU process. They cross in shared memory, so a burst can sit in the page process for a while.
  const up = (kind, bytes) => { if (bytes > 0) uploads[kind] = (uploads[kind] || 0) + bytes; };
  if (window.GPUQueue) {
    after(GPUQueue.prototype, "writeBuffer", (_, a) => up("writeBuffer", a[4] !== undefined ? a[4] * (a[2].BYTES_PER_ELEMENT || 1) : a[2].byteLength));
    after(GPUQueue.prototype, "writeTexture", (_, a) => up("writeTexture", a[1].byteLength));
    after(GPUDevice.prototype, "createBuffer", (_, a) => { up("createBuffer", a[0].size); if (a[0].mappedAtCreation) up("mapped at creation", a[0].size); });
    after(GPUDevice.prototype, "createTexture", (_, a) => { const s = a[0].size, [w, h = 1, d = 1] = Array.isArray(s) ? s : [s.width, s.height, s.depthOrArrayLayers]; up("createTexture (4 bytes a pixel assumed)", w * h * d * 4 * (a[0].mipLevelCount > 1 ? 4 / 3 : 1)); });
  }
  for (const GL of [window.WebGL2RenderingContext]) if (GL) for (const n of ["bufferData", "texImage2D", "texSubImage2D", "texImage3D", "compressedTexImage2D"]) after(GL.prototype, n, (_, a) => { const d = a.find((x) => x && typeof x === "object"); up(n, d ? d.byteLength || (d.width || 0) * (d.height || 0) * 4 : 0); });

  const mb = (n) => Math.round(n / 1048576 * 10) / 10;
  setInterval(() => {
    const kinds = {};
    for (const [k, e] of live) { const kind = k.split(" | ")[0]; kinds[kind] = (kinds[kind] || 0) + e.bytes; }
    const seen = canvases.map((r) => r.deref()).filter(Boolean);
    kinds["canvas backing (4 bytes a pixel)"] = seen.reduce((n, c) => n + c.width * c.height * 4, 0);
    kinds["images in the page"] = [...document.images].reduce((n, i) => n + i.naturalWidth * i.naturalHeight * 4, 0);
    kinds["wasm memory"] = wasm.reduce((n, w) => n + w.memory.buffer.byteLength, 0);
    app.postMessage(JSON.stringify({
      ms: Math.round(performance.now()), ready: document.body && document.body.dataset.aura3dReady || null,
      totalMB: mb(Object.values(kinds).reduce((a, b) => a + b, 0)), liveMB: Object.fromEntries(Object.entries(kinds).map(([k, v]) => [k, mb(v)])),
      everMB: Object.fromEntries(Object.entries(made).map(([k, v]) => [k, mb(v)])), uploadsMB: Object.fromEntries(Object.entries(uploads).map(([k, v]) => [k, mb(v)])),
      top: [...live].sort((a, b) => b[1].bytes - a[1].bytes).slice(0, 40).map(([k, e]) => [mb(e.bytes), e.count, k.slice(0, 260)]),
      wasm: wasm.map((w) => [mb(w.memory.buffer.byteLength), w.label.slice(0, 200)]), canvases: seen.length, workers,
      files: performance.getEntriesByType("resource").filter((r) => r.decodedBodySize > 100000).map((r) => [r.decodedBodySize, short(r.name)])
    }));
  }, 250);
})();
