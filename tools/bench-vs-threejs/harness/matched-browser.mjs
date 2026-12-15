// Adapter for the remote browser worker. startBrowser must create a fresh
// process per job, with the requested device/backend. Each dedicated origin
// serves a blank HTML page and an arm-specific driver module which exports
// createDevice(job) -> {identity, options, dispose}. The options include the
// installed engine, attachment readers, and device-side delayed timer queries.
// Keep the comparator dependency outside every Aura graph.
export function browserLauncher({ startBrowser, origins, readPresentation }) {
  const site = Object.fromEntries(["aura", "three"].map((arm) => [arm, new URL(origins[arm])]));
  if (site.aura.origin === site.three.origin) throw new Error("isolated benchmark origins required");
  return async (job) => {
    const browser = await startBrowser(job);
    let page;
    const dispose = async () => {
      try {
        await page?.evaluate(async () => {
          try { await globalThis.matchedScene?.dispose(); }
          finally { await globalThis.matchedDevice?.dispose?.(); }
        });
      } finally { await browser.close(); }
    };
    try {
      const context = await browser.newContext({
        viewport: { width: job.width / job.dpr, height: job.height / job.dpr },
        deviceScaleFactor: job.dpr, serviceWorkers: "block"
      });
      page = await context.newPage();
      const errors = [];
      page.on("pageerror", (error) => errors.push(error.message));
      page.on("console", (msg) => {
        if (["warning", "error"].includes(msg.type())) errors.push(msg.text());
      });
      const origin = site[job.arm];
      page.on("request", request => {
        const target = new URL(request.url());
        if (["http:", "https:"].includes(target.protocol) && target.origin !== origin.origin) {
          errors.push("unexpected benchmark dependency origin " + target.origin);
        }
      });
      const assertClean = () => {
        if (errors.length) throw new Error(errors.join("\n"));
        if (new URL(page.url()).origin !== origin.origin) throw new Error("unexpected arm origin");
      };
      if (job.mode === "visual" && job.id === "B10" && job.mobilePass === "lit") {
        if (typeof readPresentation !== "function") throw new Error("B10 requires compositor presentation timestamps");
        const read = presentationReader(request => readPresentation({ job, page, ...request }));
        await page.exposeBinding("__auraReadPresentation", ({ frame }, request) => {
          if (frame !== page.mainFrame() || new URL(frame.url()).origin !== origin.origin) {
            throw new Error("unexpected presentation source");
          }
          return read(request);
        });
      }
      const setup = async () => {
        const response = await page.goto(origin.href);
        if (!response?.ok()) throw new Error("failed to load isolated arm");
        assertClean();
        return page.evaluate(async (spec) => {
          const { mountArm } = await import("./matched-arm.mjs");
          const { createDevice } = await import("./device.mjs");
          const device = globalThis.matchedDevice = await createDevice(spec);
          if (spec.mode === "visual" && spec.id === "B10" && spec.mobilePass === "lit") {
            device.options.readMobilePresentation = async ({ frame }) => {
              const event = await globalThis.__auraReadPresentation({
                index: frame.index, timeOrigin: performance.timeOrigin, input: frame.input
              });
              return { ...event, frame };
            };
          }
          globalThis.matchedScene = await mountArm(spec, device.options);
          return device.identity;
        }, job);
      };
      const network = {};
      if (job.cache === "cold") {
        const cdp = await context.newCDPSession(page);
        await cdp.send("Network.enable");
        await cdp.send("Network.clearBrowserCache");
        await cdp.send("Network.emulateNetworkConditions", {
          offline: false, latency: job.network.rttMs, packetLoss: job.network.loss,
          downloadThroughput: job.network.mbit * 1e6 / 8, uploadThroughput: job.network.mbit * 1e6 / 8
        });
        Object.assign(network, job.network, { cleared: true });
      } else if (job.cache === "warm") {
        await setup();
        await page.evaluate(async () => {
          await globalThis.matchedScene.dispose();
          await globalThis.matchedDevice.dispose?.();
          globalThis.matchedScene = globalThis.matchedDevice = undefined;
        });
        network.primed = true;
      }
      const identity = await setup();
      assertClean();
      return {
        identity, dispose,
        async measure() {
          const result = await page.evaluate(() => globalThis.matchedScene.measure());
          assertClean();
          return { ...result, ...network };
        },
        async capture(index) {
          // Preserve each typed array's exact byte window across the browser
          // protocol. Never send float or ID planes as JSON number objects.
          const result = await page.evaluate(async (i) => {
            const encode = (view) => {
              const bytes = new Uint8Array(view.buffer, view.byteOffset, view.byteLength);
              let data = "";
              for (let k = 0; k < bytes.length; k += 32768) {
                data += String.fromCharCode(...bytes.subarray(k, k + 32768));
              }
              return btoa(data);
            };
            const { display, ids, radiance, normals, ...record } = await globalThis.matchedScene.capture(i);
            if (!(display instanceof Uint8Array && ids instanceof Uint32Array && radiance instanceof Float32Array)) {
              throw new Error("expected PNG bytes, Uint32 masks and Float32 radiance");
            }
            if (normals !== undefined && (!(normals instanceof Float32Array) || normals.length !== ids.length * 3)) {
              throw new Error("invalid signed XYZ normal plane");
            }
            return { ...record, ...(normals && { normals: encode(normals) }), display: encode(display), ids: encode(ids), radiance: encode(radiance) };
          }, index);
          assertClean();
          const plane = (base64, Type) => {
            const bytes = Buffer.from(base64, "base64");
            return new Type(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
          };
          const overlays = job.id === "B10" && job.mobilePass === "lit"
            ? await (await import("../visual/fixtures/B10/screenshots.mjs")).captureMobileOverlays(page) : undefined;
          assertClean();
          return { ...result, ...(overlays ? { overlays } : {}), display: Buffer.from(result.display, "base64"),
            ...(result.normals && { normals: plane(result.normals, Float32Array) }),
            ids: plane(result.ids, Uint32Array), radiance: plane(result.radiance, Float32Array) };
        }
      };
    } catch (error) {
      await dispose();
      throw error;
    }
  };
}

// A remote device worker correlates submitted frames with compositor timestamps.
// Never substitute requestAnimationFrame, GPU completion or screenshot latency.
export function presentationReader(read) {
  let next = 0, origin, previous = 0, pending = false;
  return async ({ index, timeOrigin, input }) => {
    if (pending || index !== next || !Number.isFinite(timeOrigin) || timeOrigin <= 0 ||
        (origin !== undefined && origin !== timeOrigin)) throw new Error("out-of-order B10 request");
    pending = true;
    try {
      const event = await read({ index, timeOrigin, input });
      if (event?.index !== index || event.timeOrigin !== timeOrigin ||
          !Number.isFinite(event.presentedMs) || event.presentedMs <= previous) {
        throw new Error("stale B10 compositor timestamp");
      }
      next++;
      previous = event.presentedMs;
      origin = timeOrigin;
      return { timeOrigin, presentedMs: previous, inputMs: event.inputMs };
    } finally { pending = false; }
  };
}
