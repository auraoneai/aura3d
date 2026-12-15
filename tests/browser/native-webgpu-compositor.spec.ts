import { expect, test } from "@playwright/test";
import { decodePng } from "./showcase-visual-quality";

interface ControlDevice {
  createCommandEncoder(): {
    beginRenderPass(descriptor: object): { end(): void };
    finish(): unknown;
  };
  queue: { submit(commands: unknown[]): void; onSubmittedWorkDone(): Promise<void> };
  destroy(): void;
}

interface ControlGPU {
  requestAdapter(): Promise<{
    info: { vendor: string; architecture: string; isFallbackAdapter?: boolean };
    requestDevice(): Promise<ControlDevice>;
  } | null>;
  getPreferredCanvasFormat(): string;
}

// This diagnostic uses the runner's actual launch options and browser compositor.
// An engine readback alone cannot detect a blank canvas under an otherwise intact HUD.
test("WebGPU compositor presents an opaque native clear over a contrasting DOM background", async ({ page }, info) => {
  const vendor = process.env.AURA3D_WEBGPU_VENDOR?.trim().toLowerCase();
  test.skip(!vendor, "Run with the physical adapter vendor from the WebGPU job");
  await page.setViewportSize({ width: 240, height: 160 });
  const url = "http://127.0.0.1/__webgpu_compositor_control";
  await page.route(url, route => route.fulfill({
    contentType: "text/html",
    body: '<!doctype html><style>body{margin:0;background:blue}canvas{display:block}</style><canvas width="240" height="160"></canvas>'
  }));
  await page.goto(url);
  const control = await page.evaluateHandle(async () => {
    const gpu = (navigator as unknown as { gpu?: ControlGPU }).gpu;
    const adapter = await gpu?.requestAdapter();
    if (!gpu || !adapter) throw new Error("No WebGPU adapter for the compositor control");
    const device = await adapter.requestDevice();
    const canvas = document.querySelector("canvas")!;
    const context = canvas.getContext("webgpu") as unknown as {
      configure(descriptor: object): void;
      getCurrentTexture(): { createView(): unknown };
      unconfigure(): void;
    };
    const format = gpu.getPreferredCanvasFormat();
    context.configure({ device, format, alphaMode: "opaque" });
    const encoder = device.createCommandEncoder();
    const pass = encoder.beginRenderPass({ colorAttachments: [{
      view: context.getCurrentTexture().createView(), loadOp: "clear", storeOp: "store",
      clearValue: { r: 1, g: 0, b: 0, a: 1 }
    }] });
    pass.end();
    device.queue.submit([encoder.finish()]);
    await device.queue.onSubmittedWorkDone();
    await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    const { vendor, architecture, isFallbackAdapter } = adapter.info;
    return { metadata: { vendor, architecture, isFallbackAdapter, format }, dispose() { context.unconfigure(); device.destroy(); } };
  });
  try {
    const metadata = await control.evaluate(result => result.metadata);
    const png = await page.screenshot({ type: "png", scale: "css" });
    await info.attach("compositor-control", { body: png, contentType: "image/png" });
    const { width, height, channels, data } = decodePng(png);
    let red = 0;
    for (let i = 0; i < data.length; i += channels) {
      if (data[i] === 255 && data[i + 1] === 0 && data[i + 2] === 0 && (channels === 3 || data[i + 3] === 255)) red++;
    }
    console.log("WEBGPU_COMPOSITOR_CONTROL", JSON.stringify({ ...metadata, width, height, red }));
    expect(metadata.vendor.toLowerCase()).toBe(vendor);
    expect(metadata.isFallbackAdapter).not.toBe(true);
    expect({ width, height, red }).toEqual({ width: 240, height: 160, red: 38400 });
  } finally {
    await control.evaluate(result => result.dispose());
    await control.dispose();
  }
});
