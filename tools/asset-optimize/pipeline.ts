/**
 * Shared optimize pipeline — used by `optimizeAssets` (manifest-driven),
 * the CLI verb, and unit/determinism tests (file-driven).
 */

import { NodeIO } from "@gltf-transform/core";
import { ALL_EXTENSIONS, EXTMeshoptCompression } from "@gltf-transform/extensions";
import { unpartition } from "@gltf-transform/functions";
import { MeshoptDecoder, MeshoptEncoder } from "meshoptimizer";
import { createDecoderModule, createEncoderModule } from "draco3d";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MSFTLod } from "./extensions/msft-lod.js";
import { stepWeld } from "./steps/weld.js";
import { stepDedup } from "./steps/dedup.js";
import { stepJoin } from "./steps/join.js";
import { stepPalette } from "./steps/palette.js";
import { stepResize } from "./steps/resize.js";
import { stepTangents } from "./steps/tangents.js";
import { stepLod } from "./steps/lod.js";
import { stepColliders } from "./steps/colliders.js";
import { stepQuantize } from "./steps/quantize.js";
import { stepCompress } from "./steps/compress.js";
import { stepKtx2 } from "./steps/ktx2.js";
import { generatedPreStage, simplifyWithUvsToTarget, stepSingleSided, stepSliverCheck } from "./steps/remesh.js";
import { measureBudget, type AssetBudgetMeasurement } from "./measure.js";
import type { AssetOptimizeProfile, OptimizeStepContext, OptimizeStepRecord } from "./types.js";

export interface OptimizeGlbOptions {
  readonly profile: AssetOptimizeProfile;
  readonly geometry?: "meshopt" | "draco" | "none";
  readonly ktxBinary?: string;
  readonly requireKtx2?: boolean;
  /** Mobile texture cap — emit a second `.mobile` GLB when > 0. */
  readonly mobileCap?: number;
  /** §6.5: run the generated-asset pre-stage (sliver check + remesh/bake) before §6.3 steps. */
  readonly fromGenerated?: boolean;
  /** True on the remote worker — §6.5 Blender steps only run there. */
  readonly remote?: boolean;
  /** Explicit blender binary override (else A3D_BLENDER_BINARY / PATH). */
  readonly blenderBinary?: string;
  /** §6.5 reduction path for generated input: QuadriFlow remesh+bake (default) or UV-preserving meshopt simplify. */
  readonly reduce?: "quadriflow" | "simplify";
  readonly remeshTargetScale?: number;
  /** Absolute path the `source` bytes came from. When set and the payload
   * references external (non-data:) resources or is a `.gltf` document, the
   * doc is read through `io.read(sourcePath)` so relative URIs resolve
   * against the file's directory — `io.readBinary` on raw bytes cannot. */
  readonly sourcePath?: string;
  readonly log?: (line: string) => void;
}

export interface OptimizeGlbResult {
  readonly glb: Uint8Array;
  readonly mobile?: Uint8Array;
  /** `<id>.<hash8>.collision.glb` sidecar bytes when the profile asks for colliders. */
  readonly collisionGlb?: Uint8Array;
  readonly budget: AssetBudgetMeasurement;
  readonly budgetBefore: AssetBudgetMeasurement;
  readonly steps: readonly OptimizeStepRecord[];
  readonly flags: readonly string[];
  readonly extensionsUsed: readonly string[];
  readonly requiredDecoders: readonly ("meshopt" | "draco" | "ktx2")[];
  readonly ktxFlags: OptimizeStepContext["ktxFlags"];
}

export async function makeOptimizeIo(): Promise<NodeIO> {
  return new NodeIO()
    .registerExtensions([...ALL_EXTENSIONS, MSFTLod])
    .registerDependencies({
      "meshopt.decoder": MeshoptDecoder,
      "meshopt.encoder": MeshoptEncoder,
      "draco3d.decoder": await createDecoderModule(),
      "draco3d.encoder": await createEncoderModule()
    });
}

const STEP_ORDER = [stepWeld, stepDedup, stepJoin, stepPalette, stepResize, stepTangents, stepLod, stepColliders, stepQuantize, stepCompress, stepKtx2] as const;

const GLB_MAGIC = 0x46546c67;
const JSON_CHUNK = 0x4e4f534a;

/** Peek at the payload: does it carry external (non-`data:`) resource URIs or
 * is it a non-binary `.gltf` document? Both need `io.read(path)` —
 * `io.readBinary` on raw bytes throws "Cannot resolve external images" /
 * "Invalid glTF 2.0 binary". */
function needsPathRead(source: Uint8Array): boolean {
  if (source.length < 12) return true; // can't be a GLB — let io.read parse it
  if (new DataView(source.buffer, source.byteOffset, 4).getUint32(0, true) !== GLB_MAGIC) return true;
  try {
    const dv = new DataView(source.buffer, source.byteOffset, source.length);
    const chunkLen = dv.getUint32(12, true);
    if (dv.getUint32(16, true) !== JSON_CHUNK) return false;
    const json = JSON.parse(new TextDecoder().decode(source.subarray(20, 20 + chunkLen))) as {
      images?: { uri?: string }[]; buffers?: { uri?: string }[];
    };
    return [...(json.images ?? []), ...(json.buffers ?? [])].some(
      (r) => typeof r.uri === "string" && !r.uri.startsWith("data:")
    );
  } catch {
    return true; // unreadable chunk — io.read surfaces the real parse error
  }
}

async function runSteps(
  source: Uint8Array,
  profile: AssetOptimizeProfile,
  opts: OptimizeGlbOptions,
  io: NodeIO,
  workDir: string
): Promise<{ glb: Uint8Array; collisionGlb?: Uint8Array; ctx: OptimizeStepContext; budget: AssetBudgetMeasurement; budgetBefore: AssetBudgetMeasurement }> {
  const doc = opts.sourcePath && needsPathRead(source)
    ? await io.read(opts.sourcePath)
    : await io.readBinary(source);
  const budgetBefore = measureBudget(doc);
  const steps = opts.fromGenerated
    ? [stepSliverCheck, stepSingleSided, ...STEP_ORDER]
    : [...STEP_ORDER];
  const ctx: OptimizeStepContext = {
    profile,
    steps: [],
    flags: [],
    geometryOverride: opts.geometry,
    ktxBinary: opts.ktxBinary,
    requireKtx2: opts.requireKtx2 ?? false,
    workDir,
    ktxFlags: [],
    log: opts.log ?? (() => {})
  };
  for (const step of steps) await step(doc, ctx);
  // Do not unpartition meshopt output. EXT_meshopt_compression deliberately
  // carries a second fallback-marked buffer whose uncompressed bytes are
  // declared but not shipped; Aura's GLTFLoader understands that stub and
  // decodes every accessor through buffer 0. Unpartitioning would physically
  // merge the fallback bytes into the GLB and can make the "compressed" asset
  // larger than its source.
  const glb = await io.writeBinary(doc);
  let collisionGlb: Uint8Array | undefined;
  if (ctx.collisionDoc) {
    // §6.3.7 "meshopt-compressed": encode bufferViews through
    // EXT_meshopt_compression WITHOUT the reorder/quantize transforms — the
    // sidecar keeps float positions so any glTF reader (physics-rapier's
    // sidecar parser included) decodes exact vertices.
    await MeshoptEncoder.ready;
    ctx.collisionDoc.createExtension(EXTMeshoptCompression).setRequired(true);
    await ctx.collisionDoc.transform(unpartition());
    collisionGlb = await io.writeBinary(ctx.collisionDoc);
  }
  return { glb, collisionGlb, ctx, budget: measureBudget(doc, ctx, glb.byteLength), budgetBefore };
}

export async function optimizeGLB(source: Uint8Array, opts: OptimizeGlbOptions): Promise<OptimizeGlbResult> {
  const io = await makeOptimizeIo();
  const workDir = mkdtempSync(join(tmpdir(), "asset-optimize-"));
  try {
    // §6.5 pre-stage (remesh/bake) runs at byte level before §6.3 steps so the
    // remeshed document — not the raw generated soup — flows through the
    // pipeline. Its step records are prepended to `derived.steps`.
    let pipelineInput = source;
    const preSteps: OptimizeStepRecord[] = [];
    const preFlags: string[] = [];
    if (opts.fromGenerated) {
      const pre = await generatedPreStage(source, io, workDir, {
        remote: opts.remote,
        blenderBinary: opts.blenderBinary,
        profileTargetTriangles: opts.profile.triangles.target,
        reduce: opts.reduce,
        remeshTargetScale: opts.remeshTargetScale,
        log: opts.log,
      });
      pipelineInput = pre.bytes;
      preSteps.push(...pre.steps);
      preFlags.push(...pre.flags);
    } else if (opts.reduce === "simplify") {
      // Committed-source input (no --from-generated): bring LOD0 under the
      // profile ceiling with UV-preserving, index-only meshopt simplify. The
      // caller (reopt-shepherd) gates the committed source on the sliver
      // check before using this path; the pipeline's G1 still applies.
      const doc = await io.readBinary(source);
      const tris = doc.getRoot().listMeshes().flatMap((m) => m.listPrimitives()).reduce((n, p) => n + (p.getIndices()?.getCount() ?? 0) / 3, 0);
      if (tris > opts.profile.triangles.ceiling) {
        const t0 = Date.now();
        const reduced = simplifyWithUvsToTarget(doc, Math.floor(opts.profile.triangles.ceiling * 0.98));
        pipelineInput = await io.writeBinary(doc);
        preSteps.push({ step: "simplify", ms: Date.now() - t0, bytesBefore: source.byteLength, bytesAfter: pipelineInput.byteLength });
        preFlags.push("remesh:simplify-uv-preserving", `simplify:${reduced.before}->${reduced.after}`);
      }
    }
    const main = await runSteps(pipelineInput, opts.profile, opts, io, workDir);
    main.ctx.steps.unshift(...preSteps);
    main.ctx.flags.unshift(...preFlags);
    const collisionGlb = main.collisionGlb;
    let mobile: Uint8Array | undefined;
    if (opts.mobileCap && opts.profile.textures.maxSize > opts.mobileCap) {
      const mobileProfile = { ...opts.profile, textures: { ...opts.profile.textures, maxSize: opts.mobileCap } };
      // The mobile variant optimizes the SAME (post-pre-stage) geometry.
      mobile = (await runSteps(pipelineInput, mobileProfile, { ...opts, fromGenerated: false }, io, workDir)).glb;
    }
    const extensionsUsed = (await io.readBinary(main.glb)).getRoot().listExtensionsUsed().map((e) => e.extensionName);
    // Rig integrity: output skins and clip names must equal the source's (no
    // dropped skins, no Blender `.001` clip copies) on the main and mobile GLBs.
    const sourceRoot = (await io.readBinary(source)).getRoot();
    const sourceSkins = sourceRoot.listSkins().length;
    const sourceClips = sourceRoot.listAnimations().map((a) => a.getName()).sort();
    for (const [label, glb] of [["main", main.glb], ["mobile", mobile]] as const) {
      if (!glb) continue;
      const outRoot = (await io.readBinary(glb)).getRoot();
      const outSkins = outRoot.listSkins().length;
      const outClips = outRoot.listAnimations().map((a) => a.getName()).sort();
      if (outSkins !== sourceSkins || outClips.join("\n") !== sourceClips.join("\n")) {
        throw new Error(
          `rig integrity failed (${label}): skins ${sourceSkins}->${outSkins}, clips [${sourceClips.join(",")}] -> [${outClips.join(",")}]`
        );
      }
    }
    const hasKtx2 = (await io.readBinary(main.glb)).getRoot().listTextures().some((t) => t.getMimeType() === "image/ktx2");
    const requiredDecoders = [
      extensionsUsed.includes("EXT_meshopt_compression") ? "meshopt" : undefined,
      extensionsUsed.includes("KHR_draco_mesh_compression") ? "draco" : undefined,
      hasKtx2 || extensionsUsed.includes("KHR_texture_basisu") ? "ktx2" : undefined
    ].filter((d): d is "meshopt" | "draco" | "ktx2" => d !== undefined);
    return {
      glb: main.glb,
      collisionGlb,
      mobile,
      budget: main.budget,
      budgetBefore: main.budgetBefore,
      steps: main.ctx.steps,
      flags: main.ctx.flags,
      extensionsUsed,
      requiredDecoders,
      ktxFlags: main.ctx.ktxFlags
    };
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
}
