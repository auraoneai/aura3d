// Browser driver for the start check: headless Chrome over loopback CDP, a new profile per page so every shader compiles
// cold (some start failures only happen while shaders are still compiling).
import { connectCdp, launchHeadlessChrome, openPage, pageDiagnostics, sleep } from "./cdp-browser.mjs";

/** What the page reports about itself. The root app publishes its state on `<body>` and `window.__AURA3D_ROUTE_READY__`. */
const STATE = `(() => { const el = document.querySelector("[data-aura3d-ready]") ?? document.body; const route = window.__AURA3D_ROUTE_READY__;
  return { ready: el?.dataset.aura3dReady ?? null, backend: route?.diagnostics?.backend ?? null, drawCalls: Number(el?.dataset.aura3dDrawCalls ?? 0) }; })()`;

export function createCdpDriver({ chrome, settleMs = 1500, timeoutMs = 45000 } = {}) {
  return {
    name: "cdp-start",
    async capture(target) {
      const browser = await launchHeadlessChrome({ ...(chrome ? { chrome } : {}), gpuFlags: "angle", extraArgs: ["--enable-unsafe-webgpu", "--mute-audio"] });
      const stop = () => { browser.kill(); process.exit(143); };
      process.once("SIGTERM", stop); process.once("SIGINT", stop);
      let cdp;
      try {
        cdp = await connectCdp(browser.wsUrl);
        const page = await openPage(cdp, { width: 1280, height: 720 });
        await page.cmd("Page.navigate", { url: target.url });
        const deadline = Date.now() + timeoutMs;
        let state = null;
        while (Date.now() < deadline) {
          await sleep(250);
          state = await page.evalJs(STATE).catch(() => state);
          if (state?.ready === "true" || state?.ready === "error") break;
        }
        // An app can also stop just after its first frame: read the state again before judging it.
        await sleep(settleMs);
        state = await page.evalJs(STATE);
        const found = pageDiagnostics(cdp, page.sessionId);
        const events = [
          ...found.consoleAll.map((e) => ({ kind: "console", level: e.type, text: e.text })),
          ...found.logAll.map((e) => ({ kind: "log", level: e.level, text: `${e.text} ${e.url ?? ""}` })),
          ...found.exceptions.map((text) => ({ kind: "page-error", level: "error", text }))
        ];
        return { url: target.url, finalUrl: await page.evalJs("location.href"), events, png: await page.shot("png"), ...state };
      } finally {
        process.off("SIGTERM", stop); process.off("SIGINT", stop);
        cdp?.close(); browser.kill();
      }
    }
  };
}
