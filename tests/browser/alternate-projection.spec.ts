import { expect, test } from "@playwright/test";
import { startExampleDevServer, type ExampleDevServer } from "./example-dev-server";

test.setTimeout(120_000);
let server: ExampleDevServer;
test.beforeAll(async () => { server = await startExampleDevServer(); });
test.afterAll(async () => { await server.close(); });

for (const dpr of [1, 2]) {
  test(`nested DOM corners and hit routing at DPR ${dpr}`, async ({ browser }) => {
    const page = await browser.newPage({ deviceScaleFactor: dpr });
    try {
      await page.goto(`${server.origin}/tests/browser/parity-audio-harness.html`);
      const result = await page.evaluate(async () => {
        const path: string = "/packages/addons/src/renderers/SpatialDOMRenderer.ts";
        const { SpatialDOMRenderer } = await import(path);
        const host = document.createElement("div");
        host.style.cssText = "position:absolute;inset:0";
        document.body.replaceChildren(host);
        const plane = document.createElement("div");
        plane.style.cssText = "width:80px;height:40px;background:red";
        const corners = [[-40,-20],[40,-20],[40,20],[-40,20]];
        const markers = corners.map(([x,y]) => {
          const marker = document.createElement("div");
          marker.style.cssText = `position:absolute;width:0;height:0;left:${40+x}px;top:${20+y}px`;
          plane.append(marker);
          return marker;
        });
        const renderer = new SpatialDOMRenderer({ container: host, width: 200, height: 120 });
        const translate = (x: number) => [1,0,0,0, 0,1,0,0, 0,0,1,0, x,0,0,1];
        let angle = 0;
        const parent = { localMatrix: () => {
          const c = Math.cos(angle), s = Math.sin(angle);
          return [c,s,0,0, -s,c,0,0, 0,0,1,0, 0,0,0,1];
        }};
        const labels = [{ id: "p", element: plane, interactive: true, mode: "perspective",
          parent: { parent, localMatrix: translate(0.15) }, worldMatrix: translate(0.1) }];
        const render = (depth: number) => renderer.render(labels, { viewProjectionMatrix: translate(0), sampleDepth: () => depth });
        const errors: number[] = [];
        for (const [w,h,a] of [[200,120,0],[400,240,Math.PI/2]]) {
          angle = a;
          renderer.setSize(w,h);
          render(1);
          markers.forEach((marker, i) => {
            const [x,y] = corners[i], u = 0.25 + x * 0.01, v = -y * 0.01;
            const rect = marker.getBoundingClientRect();
            errors.push(Math.abs(rect.x - w * (1 + u*Math.cos(a) - v*Math.sin(a)) / 2),
              Math.abs(rect.y - h * (1 - u*Math.sin(a) - v*Math.cos(a)) / 2));
          });
        }
        plane.onclick = () => { plane.dataset.hit = "yes"; render(0.25); };
        host.addEventListener("click", (event) => {
          if (event.target === host) host.dataset.pass = "yes";
        });
        return { dpr: devicePixelRatio, maxError: Math.max(...errors) };
      });
      expect(result.dpr).toBe(dpr);
      expect(result.maxError).toBeLessThanOrEqual(1);
      await page.mouse.click(200,90);
      await expect(page.locator("[data-hit=yes]")).toBeHidden();
      await expect(page.locator("[data-hit=yes]")).toHaveCount(1);
      await page.mouse.click(200,90);
      await expect(page.locator("[data-pass=yes]")).toHaveCount(1);
    } finally { await page.close(); }
  });
}

test("SVG DOM and serialized projection match after clipping and resize", async ({ page }) => {
  await page.goto(`${server.origin}/tests/browser/parity-audio-harness.html`);
  const frames = await page.evaluate(async () => {
    const path: string = "/packages/addons/src/renderers/VectorRenderer.ts";
    const { VectorRenderer } = await import(path);
    const renderer = new VectorRenderer({ width: 100, height: 50 });
    const surface = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    document.body.replaceChildren(surface);
    const item = (topology: string, ...positions: number[][]) => ({ geometry: { topology,
      vertexBuffer: { vertexCount: positions.length, getAttribute: (i: number) => positions[i] } } });
    const items = [item("points", [0,0,0.75], [3,0,0]), item("lines", [-2,0,0.5], [2,0,0.5]),
      item("triangles", [-2,0,0.25], [0,1,0.25], [0,-1,0.25])];
    const inspect = (root: Element) => [...root.querySelectorAll("polygon,polyline,circle")].map(node =>
      [node.localName, node.getAttribute("points") ?? [node.getAttribute("cx"),node.getAttribute("cy")].join(",")]);
    return [100,200].map(width => {
      renderer.setSize(width,width/2);
      const frame = renderer.project(items, { depthOrder: "reversed", depthRange: "zero-to-one",
        viewProjectionMatrix: [1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1] });
      renderer.updateSurface(surface, frame);
      const parsed = new DOMParser().parseFromString(renderer.renderProjected(frame), "image/svg+xml");
      return { dom: inspect(surface), serialized: inspect(parsed.documentElement), width: surface.getBoundingClientRect().width };
    });
  });
  for (const frame of frames) expect(frame.dom).toEqual(frame.serialized);
  expect(frames.map(frame => frame.width)).toEqual([100,200]);
  expect(frames[1].dom).toEqual([["polygon","0,75 0,25 100,0 100,100"],["polyline","0,50 200,50"],["circle","100,50"]]);
});
