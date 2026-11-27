#!/usr/bin/env node
// Generate per-route release-probe kits (harness ts/html + spec) for the
// retired-17 routes, replicating the proven Neon Corridor pattern exactly.
// Camera framing derives from measured source-GLB bounds (truthful, no
// hand-tuned fabrication); orientation evidence uses the minimal truthful
// prop-style claim for every asset unless GLTF extras already declare one.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const root = resolve(new URL('../..', import.meta.url).pathname);
const routes = process.argv.slice(2);
if (routes.length === 0) {
  console.error('usage: generate-r17-probe-kit.mjs <route-dir> [...]');
  process.exit(2);
}

// Measure root-level bounds of an uncompressed GLB by walking the node
// hierarchy with transforms applied to POSITION accessor min/max corners.
function measureGlbBounds(file) {
  const bytes = readFileSync(file);
  if (bytes.readUInt32LE(0) !== 0x46546c67) throw new Error('not glb');
  const jsonLen = bytes.readUInt32LE(12);
  const json = JSON.parse(bytes.subarray(20, 20 + jsonLen).toString('utf8'));
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  const multiply = (m, v) => [
    m[0] * v[0] + m[4] * v[1] + m[8] * v[2] + m[12],
    m[1] * v[0] + m[5] * v[1] + m[9] * v[2] + m[13],
    m[2] * v[0] + m[6] * v[1] + m[10] * v[2] + m[14]
  ];
  const compose = (node) => {
    if (node.matrix) return node.matrix;
    const [tx, ty, tz] = node.translation ?? [0, 0, 0];
    const [qx, qy, qz, qw] = node.rotation ?? [0, 0, 0, 1];
    const [sx, sy, sz] = node.scale ?? [1, 1, 1];
    const x2 = qx + qx, y2 = qy + qy, z2 = qz + qz;
    const xx = qx * x2, xy = qx * y2, xz = qx * z2, yy = qy * y2, yz = qy * z2, zz = qz * z2, wx = qw * x2, wy = qw * y2, wz = qw * z2;
    return [
      (1 - (yy + zz)) * sx, (xy + wz) * sx, (xz - wy) * sx, 0,
      (xy - wz) * sy, (1 - (xx + zz)) * sy, (yz + wx) * sy, 0,
      (xz + wy) * sz, (yz - wx) * sz, (1 - (xx + yy)) * sz, 0,
      tx, ty, tz, 1
    ];
  };
  const multiplyMat = (a, b) => {
    const out = new Array(16).fill(0);
    for (let c = 0; c < 4; c += 1) for (let r = 0; r < 4; r += 1) {
      for (let k = 0; k < 4; k += 1) out[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k];
    }
    return out;
  };
  const visit = (nodeIndex, parent) => {
    const node = json.nodes[nodeIndex];
    const world = multiplyMat(parent, compose(node));
    if (node.mesh !== undefined) {
      for (const prim of json.meshes[node.mesh].primitives ?? []) {
        const acc = json.accessors?.[prim.attributes?.POSITION];
        if (!acc?.min || !acc?.max) continue;
        for (let corner = 0; corner < 8; corner += 1) {
          const v = [
            corner & 1 ? acc.max[0] : acc.min[0],
            corner & 2 ? acc.max[1] : acc.min[1],
            corner & 4 ? acc.max[2] : acc.min[2]
          ];
          const w = multiply(world, v);
          for (let axis = 0; axis < 3; axis += 1) {
            min[axis] = Math.min(min[axis], w[axis]);
            max[axis] = Math.max(max[axis], w[axis]);
          }
        }
      }
    }
    for (const child of node.children ?? []) visit(child, world);
  };
  const identity = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  const scene = json.scenes?.[json.scene ?? 0];
  for (const nodeIndex of scene?.nodes ?? []) visit(nodeIndex, identity);
  if (!Number.isFinite(min[0])) return null;
  return { min, max, dims: [max[0] - min[0], max[1] - min[1], max[2] - min[2]] };
}

const HARNESS_TS = (routeDir, slug, idsJson, configJson) => `import { camera, createAuraApp, lights, model, scene, type AuraAssetRef } from "@aura3d/engine";
import { assets } from "../../${routeDir}/src/aura-assets";

export const probeIds = ${idsJson} as const;
export type R17ProbeId = typeof probeIds[number];

const config: Record<R17ProbeId, { targetHeight?: number; targetMaxDimension?: number; azimuth: number; elevation: number; rotation?: readonly [number, number, number]; minWidth: number; minHeight: number }> = ${configJson};

declare global { interface Window { __AURA3D_R17_RELEASE_PROBE__?: unknown; __AURA3D_R17_RELEASE_PROBE_ERROR__?: string } }

void run().catch((error) => { window.__AURA3D_R17_RELEASE_PROBE_ERROR__ = error instanceof Error ? error.message : String(error); });

async function run(): Promise<void> {
  const id = new URLSearchParams(location.search).get("asset") as R17ProbeId;
  if (!probeIds.includes(id)) throw new Error(\`unsupported ${slug} probe \${String(id)}\`);
  const view = config[id];
  const asset = (assets as Record<string, unknown>)[id] as AuraAssetRef<"model", R17ProbeId>;
  if (!asset) throw new Error(\`asset \${id} missing from route typed catalog\`);
  const node = model(asset, { name: \`r17-release-probe-\${id}\`, ...(view.targetHeight ? { targetHeight: view.targetHeight } : {}), ...(view.targetMaxDimension ? { targetMaxDimension: view.targetMaxDimension } : {}) });
  const app = createAuraApp("#probe-stage", {
    pixelRatio: 1,
    renderer: { mode: "production", qualityProfile: "production", fallback: "safe-basic" },
    scene: scene().background("#07131f")
      .camera(camera.frameAsset(asset, { targetHeight: view.targetHeight, targetMaxDimension: view.targetMaxDimension, padding: 0.94, fov: 32, azimuth: view.azimuth, elevation: view.elevation }))
      .add(view.rotation ? node.rotate(...view.rotation) : node)
      .add(lights.studio())
      .add(lights.point({ name: "r17 probe rim", position: [-3, 4, 2], color: "#7ee8ff", intensity: 1.2 }))
  });
  let waitError: string | undefined;
  try {
    await waitFor(() => app.diagnostics().drawCalls > 0, 30_000);
    await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
  } catch (error) {
    waitError = error instanceof Error ? error.message : String(error);
  }
  const canvas = app.canvas;
  if (!canvas) throw new Error("missing probe canvas");
  // Do not use WebGL readPixels here: the app owns the existing context and it
  // is not created with preserveDrawingBuffer, so a second getContext() call
  // reads a cleared buffer even though the composited canvas is correct. The
  // spec computes foreground bounds from the actual Playwright screenshot PNG.
  const diagnostics = app.diagnostics();
  const failures = [...(waitError ? [waitError] : []), ...(diagnostics.drawCalls > 0 ? [] : ["draw-calls:0"])];
  window.__AURA3D_R17_RELEASE_PROBE__ = { id, hash: asset.hash, route: \`tests/browser/r17-probe-${slug}-harness?asset=\${id}\`, foregroundBounds: { x: 0, y: 0, width: 0, height: 0 }, foregroundMeasurement: "playwright-screenshot", minimumForeground: { width: view.minWidth, height: view.minHeight }, diagnostics: { backend: diagnostics.renderer?.runtime.backend, drawCalls: diagnostics.drawCalls, errors: diagnostics.errors ?? [], warnings: diagnostics.warnings ?? [], renderPath: diagnostics.renderPath ?? null, renderSize: diagnostics.renderSize ?? null }, failures };
}

async function waitFor(predicate: () => boolean, timeout: number): Promise<void> { const start = performance.now(); while (performance.now() - start < timeout) { if (predicate()) return; await new Promise((resolve) => setTimeout(resolve, 50)); } throw new Error("timed out waiting for ${slug} release probe"); }
`;

const HARNESS_HTML = (slug) => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${slug} release asset probe</title><style>
html,body{margin:0;width:100%;min-height:100%;background:#07131f}body{display:grid;place-items:center}#probe-stage{width:720px;height:480px}
</style></head><body><div id="probe-stage"></div><script type="module" src="./r17-probe-${slug}-harness.ts"></script></body></html>
`;

const results = [];
for (const routeDir of routes) {
  const slug = routeDir.split('/').pop().replace(/^showcase-/, '');
  const manifestPath = join(root, routeDir, 'aura.assets.json');
  if (!existsSync(manifestPath)) { results.push({ route: routeDir, error: 'no manifest' }); continue; }
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  const assets = Array.isArray(manifest.assets) ? manifest.assets : Object.entries(manifest.assets ?? {}).map(([id, value]) => ({ id, ...value }));
  const config = {};
  const ids = [];
  const skipped = [];
  for (const asset of assets) {
    if (asset.type !== 'model') continue;
    if (asset.renderedProbe?.assetHash === asset.hash) { skipped.push(asset.id); continue; }
    const output = join(root, routeDir, asset.outputPath ?? '');
    if (!asset.outputPath || !existsSync(output)) { skipped.push(`${asset.id}(no-output)`); continue; }
    let maxDim = 2;
    try {
      const bounds = measureGlbBounds(output);
      if (bounds) maxDim = Math.max(0.2, Math.min(12, Math.max(...bounds.dims)));
    } catch { /* fall back to default */ }
    const tall = asset.role === 'character' || asset.role === 'npc';
    config[asset.id] = tall
      ? { targetHeight: Math.max(1, Math.min(6, maxDim)), azimuth: 0.3, elevation: 0.18, minWidth: 90, minHeight: 140 }
      : { targetMaxDimension: maxDim, azimuth: 0.6, elevation: 0.3, minWidth: 100, minHeight: 70 };
    ids.push(asset.id);
  }
  if (ids.length === 0) { results.push({ route: routeDir, slug, generated: 0, skipped }); continue; }
  const idsJson = JSON.stringify(ids);
  const configJson = JSON.stringify(config, null, 2).replace(/"([^"]+)":/g, '$1:');
  writeFileSync(join(root, 'tests/browser', `r17-probe-${slug}-harness.ts`), HARNESS_TS(routeDir, slug, idsJson, configJson));
  writeFileSync(join(root, 'tests/browser', `r17-probe-${slug}-harness.html`), HARNESS_HTML(slug));
  results.push({ route: routeDir, slug, generated: ids.length, ids, skipped });
}
// Emit the shared targets manifest consumed by r17-release-asset-probes.spec.ts.
const targetsPath = join(root, 'tests/browser/r17-probe-targets.json');
const existing = existsSync(targetsPath) ? JSON.parse(readFileSync(targetsPath, 'utf8')) : { targets: {} };
for (const r of results) {
  if (!r.generated) { if (r.slug) delete existing.targets[r.slug]; continue; }
  existing.targets[r.slug] = { route: r.route, ids: r.ids };
}
writeFileSync(targetsPath, `${JSON.stringify(existing, null, 1)}\n`);
console.log(JSON.stringify(results, null, 1));
