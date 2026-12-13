# Bunker Zero startup

If a required Idol GLB fails to load during startup, the route shows the model ID and the load error immediately. It logs a `BZ_STARTUP` error and does not wait for the rest of the renderer's model batch to settle before showing the failure.

Startup logs a `BZ_STARTUP progress` line as the first actor for each required model finishes loading. Its cumulative bytes sum the encoded GLB sizes, not GPU memory or bytes transferred for repeated requests. Chromium's JS heap size is included when exposed; it does not measure native image or GPU memory. The engine uploads resources on demand when drawing, so the route logs the first presented draw separately, not as proof that every model has uploaded. If the renderer crashes during startup, the spec reports the latest progress line.

Idol GLBs are public and fetched without credentials. This allows repeated actors to share the same GLB parse and decoded textures while retaining the catalog's integrity checks.

### Embedded GLB texture footprint

These estimates come from the embedded JPEG dimensions in the 27 admitted GLBs (56,022,388 encoded bytes). Each image is charged four bytes per pixel at every mip level down to 1 × 1. This is one RGBA mip chain per image, not measured resident memory: it excludes repeated actor copies, decoded geometry, upload staging, HDRI, and render targets. The 1024 cap column is a comparison, not a setting applied by the route.

| Model | Embedded images | Source MiB | At 1024 max MiB |
| --- | ---: | ---: | ---: |
| bzArmor | 3 × 1024² | 16.00 | 16.00 |
| bzBlastDoor | 3 × 2048² | 64.00 | 16.00 |
| bzBullionGold | 3 × 1024² | 16.00 | 16.00 |
| bzBullionSilver | 3 × 1024² | 16.00 | 16.00 |
| bzConsole | 3 × 1024² | 16.00 | 16.00 |
| bzCrate | 3 × 1024² | 16.00 | 16.00 |
| bzCryo | 3 × 1024² | 16.00 | 16.00 |
| bzDrone | 3 × 1024² | 16.00 | 16.00 |
| bzDroneBody | 3 × 1024² | 16.00 | 16.00 |
| bzDrum | 3 × 1024² | 16.00 | 16.00 |
| bzGuard | 3 × 1024² | 16.00 | 16.00 |
| bzGuardRifle | 3 × 1024² | 16.00 | 16.00 |
| bzGunner | 3 × 1024² | 16.00 | 16.00 |
| bzGunnerMinigun | 3 × 1024² | 16.00 | 16.00 |
| bzHound | 2 × 1024² | 10.67 | 10.67 |
| bzKeycard | 3 × 1024² | 16.00 | 16.00 |
| bzMedkit | 3 × 1024² | 16.00 | 16.00 |
| bzMinigunBody | 3 × 1024² | 16.00 | 16.00 |
| bzMunition | 3 × 1024² | 16.00 | 16.00 |
| bzShutter | 3 × 1024² | 16.00 | 16.00 |
| bzVmCarbine | 3 × 2048² | 64.00 | 16.00 |
| bzVmMachete | 3 × 2048² | 64.00 | 16.00 |
| bzVmPistol | 3 × 2048² | 64.00 | 16.00 |
| bzVmRocket | 3 × 2048² | 64.00 | 16.00 |
| bzWarden | 3 × 1024² | 16.00 | 16.00 |
| bzWardenNoPack | 3 × 1024² | 16.00 | 16.00 |
| bzWardenPack | 3 × 1024² | 16.00 | 16.00 |
| **Total** | **80 images** | **666.67** | **426.67** |

### Shared-engine follow-up

Both engine mount paths start all model actors concurrently, including repeated instances of the same model and actors on inactive floors. Sharing removes duplicate decoding; it does not bound the number of distinct GLBs in flight. A route cannot configure the initial actor scheduler. The minimal shared change would be to add an opt-in `AuraAssetsOption.modelLoadConcurrency` (validate a positive safe integer and preserve it in `snapshotAuraAssetsOption`), then apply the following batching around the existing actor factories in both `compiler/compileScene.ts` and the legacy branch of `compiler/renderer.ts`:

```ts
const limit = assetOptions?.modelLoadConcurrency ?? Math.max(1, modelNodes.length);
const settled: PromiseSettledResult<ProductionRuntimeActorEntry>[] = [];
for (let offset = 0; offset < modelNodes.length; offset += limit) {
  if (signal?.aborted) break;
  settled.push(...await Promise.allSettled(
    modelNodes.slice(offset, offset + limit).map((node, index) => loadActor(node, offset + index))
  ));
  if (settled.some((result) => result.status === "rejected")) break;
}
```

Keep the compiler's existing settled-result cleanup. In the legacy branch, rethrow the first rejection after the current batch settles so its existing outer cleanup retires `createdActors`. Use the mount signal in each branch. Bunker Zero would set `assets: { modelLoadConcurrency: 2, maxTextureSize: 1024 }`. Before setting the size cap, wire `qrAssets: true` into `resourceOptions` in `ProductionGLTFRenderPipeline.ts` when `decoderOptions` is present. The browser bitmap resize checks this flag; passing the cap alone can reject an oversized bitmap at the later budget stage, which cannot downscale a bitmap-backed texture. The browser loader already has a generic image pixel/encoded-byte ceiling; the missing part is a working tighter route cap for these GLBs.

Per-model GPU milestones need a different hook from the loading manager: expose successful native uploads for a texture revision and a geometry resource from both device backends; in the renderer map the actor's deduplicated resources to their owners, emit completion only after all required resources for that actor have successful uploads, and keep unseen models pending. Do not close a bitmap on actor-load completion or the first frame: neither proves all resources uploaded, and the current textures retain their sources for re-upload. Early CPU reclamation would require a refetch/redecode or remount path for context restoration and residency changes. Authoritative animation, geometry query, and shared source data must not be cleared as part of a blind buffer release.

The HDRI and the Idol models are separate loads. A successful HDRI response does not prove that the route mounted or that pixel-backed IBL is ready. A slim ACR run must stage the 27 shared GLBs listed in `src/art/idol-assets.ts` via `PUBLIC_ASSETS`, in addition to `EXTRA_DIRS=apps/showcase-bunker-zero` for the route and its local assets. Stage the GLB bytes, not Git LFS pointers. Use `--grep=@f1-webgl2` for WebGL2 and `--grep=@f1-webgpu @headed-xvfb` for WebGPU in `SPECS`.
