import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { gzipSync } from "node:zlib";
import { build as esbuild } from "esbuild";
import { build as viteBuild } from "vite";
import { describe, expect, it } from "vitest";
import {
  applySubpathToDir,
  rewriteCss,
  rewriteHtml,
  rewriteJs,
  rewriteWebmanifest
} from "../../marketing/scripts/apply-subpath.mjs";

const REPO_ROOT = resolve(import.meta.dirname, "../..");
const BUILT_PUBLIC_ENTRY = join(REPO_ROOT, "dist/engine/public/index.js");

/**
 * Load a finished bundle with Node itself. `import()` in a test goes through vite-node, which transforms the whole
 * multi-megabyte bundle again in the main vitest process (2.5 GB there, on an ACR agent with 6.8 GB in total).
 */
const loadBundle = createRequire(import.meta.url);

const V64_MATERIAL_NAMES = [
  "neuralPBR",
  "furShells",
  "hairKajiyaKay",
  "realisticEye",
  "subsurface",
  "velvet",
  "hexTile",
  "silhouetteRelief",
  "wearLayer",
  "study",
  "gemstone",
  "soapBubble",
  "iceCrystal",
  "lavaCrust",
  "bioluminescent",
  "slimeGel",
  "forceField",
  "dissolve",
  "blueprintWireframe",
  "parallaxRoom",
  "ledBillboard",
  "chippedPaint"
] as const;

const EXTERNAL_V64_CONSUMER_SOURCE = `
import { createAuraApp, scene, primitives, material, lights, camera, looks } from "@aura3d/engine";

export function verifyV64PublicSurface() {
  const materials = {
    neuralPBR: material.neuralPBR({ asset: { url: "/models/brick.afntc" }, aniso: 4, scale: [1, 1] }),
    furShells: material.furShells({ color: "#a47a52", shells: 8 }),
    hairKajiyaKay: material.hairKajiyaKay({ color: "#3b281c" }),
    realisticEye: material.realisticEye({ irisColor: "#3377aa" }),
    subsurface: material.subsurface({ color: "#e6b89c", preset: "skin" }),
    velvet: material.velvet({ color: "#6a1b4d" }),
    hexTile: material.hexTile(material.pbr({ color: "#777777" }), { scale: 2 }),
    silhouetteRelief: material.silhouetteRelief({ baseColor: "#8b6f4e", depth: 0.08 }),
    wearLayer: material.wearLayer(material.pbr({ color: "#556677" }), { kind: "rust", amount: 0.45 }),
    study: material.study("pcb-traces", { scale: 2 }),
    gemstone: material.gemstone({ preset: "emerald" }),
    soapBubble: material.soapBubble({ filmThicknessNm: [250, 550] }),
    iceCrystal: material.iceCrystal({ color: "#c8ecff" }),
    lavaCrust: material.lavaCrust({ heat: 0.75 }),
    bioluminescent: material.bioluminescent({ color: "#12ffe0" }),
    slimeGel: material.slimeGel({ color: "#44dd66" }),
    forceField: material.forceField({ color: "#33ccff" }),
    dissolve: material.dissolve({ progress: 0.35, mode: "sphere", edgeColor: "#ff5500" }),
    blueprintWireframe: material.blueprintWireframe({ lineColor: "#38d9ff" }),
    parallaxRoom: material.parallaxRoom({ roomsX: 2, roomsY: 2 }),
    ledBillboard: material.ledBillboard({ pixelPitch: 4 }),
    chippedPaint: material.chippedPaint({ baseColor: "#2d5748", chipAmount: 0.5 })
  };

  const areaLight = lights.area({
    shape: "rect",
    position: [0, 3, 2],
    size: [2, 1],
    color: "#fff3e0",
    intensity: 4
  });
  const envLights = lights.fromEnvironment("/hdri/studio.hdr", { maxLights: 2 });

  const ortho = camera.orthographic({ position: [5, 5, 5], target: [0, 0, 0], orthographicSize: 10 });
  const staticRig = camera.rigs.static({ position: [0, 2, 5], target: [0, 0, 0], fov: 50 });
  const director = camera.director({
    shots: [{ id: "hero", position: [0, 2, 6], target: [0, 1, 0] }]
  });
  const takes = camera.takes([{ name: "opening", durationSeconds: 2, shot: "hero" }]);
  const buoyant = camera.buoyant({ water: 0, position: [0, 1.5, 4] });
  const cutaway = camera.isometricCutaway({ target: [0, 1, 0], radius: 2 });

  const lookClassic = looks.preset("product-studio");
  const lookOutdoor = looks.preset("outdoor-day");
  const lookNpr = looks.preset("moebius-ink");
  const lookRain = looks.preset("after-rain-white");
  const lookSunfall = looks.preset("sunfall-cinema");

  const lookNprDirect = looks.npr("moebius-ink");
  const lookEdinburghDirect = looks.edinburgh("after-rain-white");
  const lookPixelArt = looks.pixelArt3D({ pixelScale: 2 });

  const world = scene()
    .camera(ortho)
    .add(areaLight)
    .add(envLights)
    .add(primitives.box({ name: "hero", material: materials.gemstone }));

  return {
    createAuraAppType: typeof createAuraApp,
    sceneNodeCount: world.toJSON().nodes.length,
    materials,
    areaLightKind: areaLight.toJSON().kind,
    envLightsKind: envLights.toJSON().kind,
    orthoMode: ortho.mode,
    staticRigType: typeof staticRig.update,
    directorActiveShot: director.update(1 / 60).activeShotId,
    takeNames: takes.names,
    buoyantType: typeof buoyant.update,
    cutawayWallKind: cutaway.wallMaterial.kind,
    looks: {
      classicOk: Boolean(lookClassic),
      outdoorOk: Boolean(lookOutdoor),
      nprOk: Boolean(lookNpr) && Boolean(lookNprDirect),
      rainOk: Boolean(lookRain) && Boolean(lookEdinburghDirect),
      sunfallOk: Boolean(lookSunfall),
      pixelArtOk: Boolean(lookPixelArt)
    }
  };
}
`;

const MINIMAL_CUBE_CONSUMER_SOURCE = `
import { camera, createAuraApp, environments, material, primitives, scene } from "@aura3d/engine";

const world = scene()
  .background("#000000")
  .camera(camera.perspective({ position: [2, 2, 4], target: [0, 0, 0], fov: 45 }))
  .add(environments.none())
  .add(primitives.box({ name: "subject", castShadow: false, material: material.basic({ color: "#d86a3a" }) }).runtime({ id: "subject" }));

export const boot = () =>
  createAuraApp("#app", {
    scene: world,
    renderer: { backend: "webgl2", allowFallback: false },
    autoStart: false,
    effects: false,
    pixelRatio: 1
  });
`;

function assertV64Result(result: Record<string, unknown>): void {
  expect(result.createAuraAppType).toBe("function");
  expect(result.sceneNodeCount).toBeGreaterThanOrEqual(3);

  const mats = result.materials as Record<
    string,
    { kind?: string; custom?: { glsl?: { fragment?: string }; wgsl?: { fragment?: string } } }
  >;
  expect(Object.keys(mats).sort()).toEqual([...V64_MATERIAL_NAMES].sort());
  for (const name of V64_MATERIAL_NAMES) {
    const spec = mats[name];
    expect(spec, `material.${name} should return a spec`).toBeTruthy();
    expect(spec?.kind, `material.${name}.kind`).toBe("custom");
    expect(spec?.custom?.glsl?.fragment?.length ?? 0, `material.${name} GLSL fragment`).toBeGreaterThan(20);
    expect(spec?.custom?.wgsl?.fragment?.length ?? 0, `material.${name} WGSL fragment`).toBeGreaterThan(20);
  }

  expect(result.areaLightKind).toBe("light");
  expect(result.envLightsKind).toBe("group");
  expect(result.orthoMode).toBe("orthographic");
  expect(result.staticRigType).toBe("function");
  expect(result.directorActiveShot).toBe("hero");
  expect(result.takeNames).toEqual(["opening"]);
  expect(result.buoyantType).toBe("function");
  expect(result.cutawayWallKind).toBe("custom");
  expect(result.looks).toEqual({
    classicOk: true,
    outdoorOk: true,
    nprOk: true,
    rainOk: true,
    sunfallOk: true,
    pixelArtOk: true
  });
}

describe("External @aura3d/engine tree-shaking & v6.4 public surface", () => {
  it("bundles and executes all 22 v6.4 materials, lights, camera, and looks in a standalone Rollup/Vite build against dist/engine/public/index.js", async () => {
    expect(existsSync(BUILT_PUBLIC_ENTRY), `Missing built entry ${BUILT_PUBLIC_ENTRY}; run pnpm build first`).toBe(true);

    const workDir = mkdtempSync(join(tmpdir(), "aura3d-ext-vite-v64-"));
    try {
      const entryFile = join(workDir, "consumer.mjs");
      const outDir = join(workDir, "out");
      writeFileSync(entryFile, EXTERNAL_V64_CONSUMER_SOURCE, "utf8");

      await viteBuild({
        root: workDir,
        logLevel: "silent",
        resolve: {
          alias: [{ find: /^@aura3d\/engine$/, replacement: BUILT_PUBLIC_ENTRY }]
        },
        build: {
          outDir,
          emptyOutDir: true,
          minify: "esbuild",
          lib: {
            entry: entryFile,
            formats: ["es"],
            fileName: () => "bundle.mjs"
          },
          rollupOptions: {
            treeshake: true,
            external: ["@dimforge/rapier3d-compat", "recast-navigation", "recast-navigation/generators"]
          }
        }
      });

      const bundlePath = join(outDir, "bundle.mjs");
      expect(existsSync(bundlePath)).toBe(true);

      const mod = loadBundle(bundlePath) as {
        verifyV64PublicSurface: () => Record<string, unknown>;
      };
      const result = mod.verifyV64PublicSurface();
      assertV64Result(result);
    } finally {
      rmSync(workDir, { recursive: true, force: true });
    }
  }, 120_000);

  it("bundles and executes all 22 v6.4 materials, lights, camera, and looks in a standalone esbuild production build against dist/engine/public/index.js", async () => {
    expect(existsSync(BUILT_PUBLIC_ENTRY), `Missing built entry ${BUILT_PUBLIC_ENTRY}; run pnpm build first`).toBe(true);

    const workDir = mkdtempSync(join(tmpdir(), "aura3d-ext-esbuild-v64-"));
    try {
      const entryFile = join(workDir, "consumer.mjs");
      const outFile = join(workDir, "bundle.mjs");
      writeFileSync(entryFile, EXTERNAL_V64_CONSUMER_SOURCE, "utf8");

      await esbuild({
        entryPoints: [entryFile],
        outfile: outFile,
        bundle: true,
        format: "esm",
        platform: "browser",
        target: "es2022",
        minify: true,
        treeShaking: true,
        alias: { "@aura3d/engine": BUILT_PUBLIC_ENTRY },
        external: ["@dimforge/rapier3d-compat", "recast-navigation", "recast-navigation/*"],
        logLevel: "silent"
      });

      const mod = loadBundle(outFile) as {
        verifyV64PublicSurface: () => Record<string, unknown>;
      };
      const result = mod.verifyV64PublicSurface();
      assertV64Result(result);
    } finally {
      rmSync(workDir, { recursive: true, force: true });
    }
  }, 120_000);

  it("keeps the minimal one-cube Rollup/Vite production startup bundle <= 34.87 KB gz with 0 B WASM and 0 leaked v6.4/Three runtime bytes", async () => {
    expect(existsSync(BUILT_PUBLIC_ENTRY), `Missing built entry ${BUILT_PUBLIC_ENTRY}; run pnpm build first`).toBe(true);

    const workDir = mkdtempSync(join(tmpdir(), "aura3d-ext-vite-cube-"));
    try {
      const entryFile = join(workDir, "cube.mjs");
      const outDir = join(workDir, "out");
      writeFileSync(entryFile, MINIMAL_CUBE_CONSUMER_SOURCE, "utf8");

      await viteBuild({
        root: workDir,
        logLevel: "silent",
        resolve: {
          alias: [{ find: /^@aura3d\/engine$/, replacement: BUILT_PUBLIC_ENTRY }]
        },
        build: {
          outDir,
          emptyOutDir: true,
          minify: "esbuild",
          rollupOptions: {
            input: entryFile,
            treeshake: true,
            external: ["@dimforge/rapier3d-compat", "recast-navigation", "recast-navigation/generators"],
            output: {
              entryFileNames: "cube.mjs",
              chunkFileNames: "chunk-[name]-[hash].mjs"
            }
          }
        }
      });

      const files = readdirSync(outDir);
      const entryJs = readFileSync(join(outDir, "cube.mjs"));
      const entryText = entryJs.toString("utf8");
      const startupGzipBytes = gzipSync(entryJs, { level: 9 }).length;
      const wasmFiles = files.filter((file) => file.endsWith(".wasm"));

      expect(wasmFiles).toEqual([]);
      expect(startupGzipBytes).toBeLessThanOrEqual(Math.round(34.87 * 1024));
      expect(entryText).not.toMatch(/u_afntcParams|createNeuralPbrShaderSpec|KajiyaKay|THREE\.WebGLRenderer/);
    } finally {
      rmSync(workDir, { recursive: true, force: true });
    }
  }, 120_000);
});

describe("marketing/scripts/apply-subpath.mjs font & asset 404 hygiene", () => {
  it("rewrites all root-relative font, audio, texture, model, HDRI, and route URLs across CSS, JS, HTML, and manifests idempotently", () => {
    const css = [
      `@import "/fonts/display.css";`,
      `@font-face { src: url("/pbl-fonts/hero.woff2") format("woff2"), url('/rr-fonts/ui.woff2'); }`,
      `.bg { background: url(/textures/asphalt.webp); }`,
      `.icon { background: url("/aura3d/fonts/already-prefixed.woff2"); }`
    ].join("\n");
    const rewrittenCss = rewriteCss(css, "/aura3d");
    expect(rewrittenCss).toContain(`@import "/aura3d/fonts/display.css";`);
    expect(rewrittenCss).toContain(`url("/aura3d/pbl-fonts/hero.woff2")`);
    expect(rewrittenCss).toContain(`url('/aura3d/rr-fonts/ui.woff2')`);
    expect(rewrittenCss).toContain(`url(/aura3d/textures/asphalt.webp)`);
    expect(rewrittenCss).not.toContain("/aura3d/aura3d/");
    expect(rewriteCss(rewrittenCss, "/aura3d")).toBe(rewrittenCss);

    const js = [
      `const urls = ["/fonts/a.woff2", '/td-fonts/b.woff2', "/fc-fonts/c.woff2", "/dd-fonts/d.woff2", "/gd-fonts/e.woff2"];`,
      `const media = ["/audio/hit.ogg", "/textures/albedo.ktx2", "/models/car.glb", "/hdri/sky.hdr", "/aura-assets/hero.glb", "/ramayan-media/bow.png", "/roadster-rush/track.json", "/toptennis/court.png"];`,
      `const style = \`@import "/fonts/inline.css"; @font-face { src: url('/pbl-fonts/inline.woff2'); }\`;`,
      `const base = e => { return"/" + e; };`
    ].join("\n");
    const rewrittenJs = rewriteJs(js, "/aura3d");
    for (const expected of [
      `"/aura3d/fonts/a.woff2"`,
      `'/aura3d/td-fonts/b.woff2'`,
      `"/aura3d/fc-fonts/c.woff2"`,
      `"/aura3d/dd-fonts/d.woff2"`,
      `"/aura3d/gd-fonts/e.woff2"`,
      `"/aura3d/audio/hit.ogg"`,
      `"/aura3d/textures/albedo.ktx2"`,
      `"/aura3d/models/car.glb"`,
      `"/aura3d/hdri/sky.hdr"`,
      `"/aura3d/aura-assets/hero.glb"`,
      `"/aura3d/ramayan-media/bow.png"`,
      `"/aura3d/roadster-rush/track.json"`,
      `"/aura3d/toptennis/court.png"`,
      `@import "/aura3d/fonts/inline.css"`,
      `url('/aura3d/pbl-fonts/inline.woff2')`,
      `return "/aura3d/"+e`
    ]) {
      expect(rewrittenJs).toContain(expected);
    }
    expect(rewrittenJs).not.toContain("/aura3d/aura3d/");
    expect(rewriteJs(rewrittenJs, "/aura3d")).toBe(rewrittenJs);

    const html = [
      `<!doctype html><html><head>`,
      `<link rel="stylesheet" href="/fonts/site.css">`,
      `<style>@import "/rr-fonts/hud.css"; body { background: url("/textures/grid.png"); }</style>`,
      `<script type="application/ld+json">{"url":"https://auraone.ai/aura3d/"}</script>`,
      `<script>const bgm = "/audio/theme.mp3"; window.location.replace("/apps/showcase-index/");</script>`,
      `</head><body><video poster="/previews/demo.png" data-audio="/audio/click.wav"></video></body></html>`
    ].join("\n");
    const rewrittenHtml = rewriteHtml(html, "/aura3d");
    expect(rewrittenHtml).toContain(`href="/aura3d/fonts/site.css"`);
    expect(rewrittenHtml).toContain(`@import "/aura3d/rr-fonts/hud.css"`);
    expect(rewrittenHtml).toContain(`url("/aura3d/textures/grid.png")`);
    expect(rewrittenHtml).toContain(`"https://auraone.ai/aura3d/"`);
    expect(rewrittenHtml).toContain(`const bgm = "/aura3d/audio/theme.mp3"`);
    expect(rewrittenHtml).toContain(`window.location.replace("/aura3d/apps/showcase-index/")`);
    expect(rewrittenHtml).toContain(`poster="/aura3d/previews/demo.png"`);
    expect(rewrittenHtml).toContain(`data-audio="/aura3d/audio/click.wav"`);
    expect(rewrittenHtml).not.toContain("/aura3d/aura3d/");
    expect(rewriteHtml(rewrittenHtml, "/aura3d")).toBe(rewrittenHtml);

    const manifest = rewriteWebmanifest(
      JSON.stringify({ start_url: "/", scope: "/", icons: [{ src: "/favicon.svg" }] }),
      "/aura3d"
    );
    expect(JSON.parse(manifest)).toEqual({
      start_url: "/aura3d/",
      scope: "/aura3d/",
      icons: [{ src: "/aura3d/favicon.svg" }]
    });

    // Dynamic discovery of any future `*-fonts/` directory on disk.
    const distDir = mkdtempSync(join(tmpdir(), "aura3d-subpath-dist-"));
    try {
      mkdirSync(join(distDir, "custom-fonts"), { recursive: true });
      writeFileSync(join(distDir, "index.css"), `@font-face { src: url("/custom-fonts/new.woff2"); }\n`, "utf8");
      const first = applySubpathToDir(distDir, "/aura3d");
      expect(first.changed).toBe(1);
      expect(readFileSync(join(distDir, "index.css"), "utf8")).toContain(`url("/aura3d/custom-fonts/new.woff2")`);
      const second = applySubpathToDir(distDir, "/aura3d");
      expect(second.changed).toBe(0);
    } finally {
      rmSync(distDir, { recursive: true, force: true });
    }
  });
});
