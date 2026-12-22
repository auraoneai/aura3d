import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { accessSync, constants, existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  buildSceneSpec,
  computeGeneratorSha256,
  generateCyclesReference,
  parseSampleSchedule,
  resolveBlenderBinary
} from "../../../tools/bench-vs-threejs/visual/cycles-reference.mjs";
import { sampleFrame as sampleB01 } from "../../../tools/bench-vs-threejs/visual/fixtures/B01/fixture.mjs";
import { sampleFrame as sampleB09 } from "../../../tools/bench-vs-threejs/visual/fixtures/B09/fixture.mjs";
import manifest from "../../../tools/bench-vs-threejs/visual/manifest.json";
import { scoreFrame, scoreTemporal } from "../../../tools/bench-vs-threejs/visual/score.mjs";
import { decodeFrame, validateReference } from "../../../tools/bench-vs-threejs/visual/validate.mjs";

const CYCLES_REF_EXE = fileURLToPath(
  new URL("../../../tools/bench-vs-threejs/visual/cycles-reference.mjs", import.meta.url)
);
const RUN_CYCLES_GCP = fileURLToPath(
  new URL("../../../tools/bench-vs-threejs/harness/run-cycles-gcp.sh", import.meta.url)
);

// The Cycles cases need a local Blender, and the GCP dry run reads the commit from Git; release containers have neither.
const HAS_BLENDER = (() => { try { resolveBlenderBinary(); return true; } catch { return false; } })();
const IN_GIT = spawnSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).status === 0;

const sha256Json = (v: unknown) => createHash("sha256").update(JSON.stringify(v)).digest("hex");

describe("WP-8 independent Blender Cycles offline reference generator", () => {
  it.skipIf(!HAS_BLENDER)("resolves headless Blender, computes independent generatorSha256, and enforces sample-count guards", () => {
    accessSync(CYCLES_REF_EXE, constants.X_OK);
    const blender = resolveBlenderBinary();
    expect(blender.versionLine).toMatch(/^Blender\s+\d+\.\d+/);

    const genSha = computeGeneratorSha256(blender);
    expect(genSha).toMatch(/^[0-9a-f]{64}$/);
    expect(genSha).toBe(computeGeneratorSha256(blender));

    expect(parseSampleSchedule("512,1024,2048")).toEqual({ samples: [512, 1024, 2048], lowRequested: false });
    expect(() => parseSampleSchedule("8,16,32")).toThrow(/requires explicit/);
    expect(() => parseSampleSchedule("512,768,2048")).toThrow(/must double/);
    expect(parseSampleSchedule("8,16,32", { allowLowSamples: true })).toEqual({
      samples: [8, 16, 32],
      lowRequested: true
    });

    const prevCand = process.env.AURA3D_CANDIDATE_RUN;
    try {
      process.env.AURA3D_CANDIDATE_RUN = "1";
      expect(() => parseSampleSchedule("8,16,32", { allowLowSamples: true })).toThrow(/forbidden during candidate runs/);
    } finally {
      if (prevCand === undefined) delete process.env.AURA3D_CANDIDATE_RUN;
      else process.env.AURA3D_CANDIDATE_RUN = prevCand;
    }
  });

  it("translates all 10 WP24 fixtures (B01-B10) with exact camera hashes, masks, assets, and B09 10km rebasing", async () => {
    const dir = mkdtempSync(join(tmpdir(), "aura-cycles-specs-"));
    try {
      for (const scene of manifest.scenes) {
        const sub = mkdtempSync(join(dir, `${scene.id}-`));
        const viewport = scene.id === "B10" ? "mobile" : "low";
        const recipe = scene.id === "B03" ? "isolation" : "matched";
        const seq = {
          id: scene.id,
          viewport,
          recipe,
          loop: "continuous",
          seed: 1414,
          ...(scene.id === "B09" ? { origin: 10_000 } : {})
        };
        const spec = await buildSceneSpec({
          seq,
          root: sub,
          manifest,
          binDir: sub,
          frameIndices: [0],
          overrideSize: scene.id === "B10" ? [78, 168] : [128, 72]
        });

        expect(spec.id).toBe(scene.id);
        expect(spec.masks).toEqual(scene.masks);
        expect(spec.frames).toHaveLength(1);
        expect(spec.frames[0].cameraSha256).toMatch(/^[0-9a-f]{64}$/);

        if (scene.id === "B01") {
          expect(existsSync(spec.scene.glbPath)).toBe(true);
          expect(Object.values(spec.scene.maskByMaterial)).toContain(1);
        } else if (scene.id === "B02") {
          expect(spec.scene.objects.some((o: { name: string }) => o.name === "vessel")).toBe(true);
          expect(spec.scene.objects.some((o: { name: string }) => o.name === "inner")).toBe(true);
        } else if (scene.id === "B03") {
          expect(spec.backgroundMaskId).toBe(5);
          expect(spec.scene.variant).toBe("direct");
        } else if (scene.id === "B04") {
          expect(spec.backgroundMaskId).toBe(5);
          expect(spec.scene.nearTreesIds.length + spec.scene.farTreesIds.length).toBe(2048);
        } else if (scene.id === "B05") {
          expect(spec.scene.water.length).toBe(3);
        } else if (scene.id === "B06") {
          expect(spec.scene.actors.map((a: { key: string }) => a.key)).toEqual(["angler", "bust"]);
          expect(existsSync(spec.scene.actors[0].glbPath)).toBe(true);
          expect(existsSync(spec.scene.actors[1].glbPath)).toBe(true);
        } else if (scene.id === "B07") {
          expect(spec.scene.particleBatches.map((b: { name: string }) => b.name)).toEqual(["sparks", "smoke", "ribbons"]);
        } else if (scene.id === "B08") {
          expect(spec.scene.hudRects).toHaveLength(2);
        } else if (scene.id === "B09") {
          // Camera in Blender is rebased near origin for float32 precision while preserving unmodified cameraSha256
          const exactState = sampleB09(0, { loop: "continuous", recipe: "matched", width: 128, height: 72, origin: 10_000 });
          expect(spec.frames[0].cameraSha256).toBe(sha256Json(exactState.camera));
          expect(Math.abs(spec.frames[0].camera.position[0])).toBeLessThan(1);
        } else if (scene.id === "B10") {
          expect(existsSync(spec.scene.glbPath)).toBe(true);
        }
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it.skipIf(!HAS_BLENDER)("executes real headless Blender Cycles via run-b-visuals stdin/stdout protocol and passes validateReference() + decodeFrame() + scoreFrame()", async () => {
    const root = mkdtempSync(join(tmpdir(), "aura-cycles-b01-"));
    try {
      const seq = { id: "B01", viewport: "low", recipe: "matched", loop: "continuous", seed: 1414 };
      const req = JSON.stringify({ seq, root, manifest });
      const res = spawnSync(CYCLES_REF_EXE, [], {
        input: req,
        encoding: "utf8",
        maxBuffer: 64 << 20,
        env: {
          ...process.env,
          AURA3D_CYCLES_SAMPLES: "512,1024,2048",
          AURA3D_CYCLES_FRAMES: "60",
          AURA3D_CYCLES_SIZE: "256x144"
        }
      });
      expect(res.error).toBeUndefined();
      expect(res.status, `stderr: ${res.stderr}`).toBe(0);

      const ref = JSON.parse(res.stdout);
      const b01Masks = manifest.scenes.find((s) => s.id === "B01")!.masks;

      expect(ref.kind).toBe("converged");
      expect(ref.generatorSha256).toMatch(/^[0-9a-f]{64}$/);
      expect(ref.convergence.length).toBeGreaterThanOrEqual(3);
      expect(ref.convergence[0].samples).toBe(512);
      expect(ref.convergence[1].samples).toBe(1024);
      expect(ref.convergence[2].samples).toBe(2048);

      // Must pass validateReference() with distinct graph hashes and reject self-generated hash
      expect(() => validateReference(ref, b01Masks, ["1".repeat(64), "2".repeat(64)])).not.toThrow();
      expect(() => validateReference(ref, b01Masks, [ref.generatorSha256])).toThrow(/self-generated/);

      // Exact cameraSha256 binding
      const expectedCam = sampleB01(60, { loop: "continuous", recipe: "matched", width: 256, height: 144 }).camera;
      expect(ref.frames).toHaveLength(1);
      expect(ref.frames[0].cameraSha256).toBe(sha256Json(expectedCam));

      // Decode every emitted plane via validate.mjs:decodeFrame (strict PNG CRC + canonical EXR + guides)
      const decoded = await decodeFrame(root, ref.frames[0], 256, 144, true);
      expect(decoded.width).toBe(256);
      expect(decoded.height).toBe(144);

      const spatial = scoreFrame(decoded, decoded, b01Masks);
      for (const mask of b01Masks) {
        expect(spatial[mask].pixels).toBeGreaterThan(0);
        expect(spatial[mask].pass).toBe(true);
      }

      const temporal = scoreTemporal(decoded, decoded, b01Masks.length, undefined);
      expect(temporal.pass).toBe(true);

      // Control variant (`alternate` clearcoat toggle) must decode cleanly with matching IDs
      expect(ref.frames[0].controls?.alternate).toBeDefined();
      const alt = await decodeFrame(root, ref.frames[0].controls.alternate, 256, 144, false);
      expect(alt.ids).toEqual(decoded.ids);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }, 60_000);

  it.skipIf(!HAS_BLENDER)("renders B06 unit world normals + multi-frame optical flow in low-sample smoke mode and verifies validateReference rejects <512 spp", async () => {
    const root = mkdtempSync(join(tmpdir(), "aura-cycles-b06-"));
    try {
      const seq = { id: "B06", viewport: "low", recipe: "matched", loop: "continuous", seed: 1414 };
      const ref = await generateCyclesReference({
        seq,
        root,
        manifest,
        samples: "8,16,32",
        allowLowSamples: true,
        frameIndices: [0, 1],
        overrideSize: [128, 72]
      });

      const b06Masks = manifest.scenes.find((s) => s.id === "B06")!.masks;
      // Low-sample smoke output honestly reports [8, 16, 32] and MUST be rejected by validateReference()
      expect(ref.convergence.map((c: { samples: number }) => c.samples)).toEqual([8, 16, 32]);
      expect(() => validateReference(ref, b06Masks, [])).toThrow(/invalid convergence samples/);

      const f0 = await decodeFrame(root, ref.frames[0], 128, 72, true);
      const f1 = await decodeFrame(root, ref.frames[1], 128, 72, true);

      // Verify B06 unit world-space normals (length within 0.001 of 1.0 for every pixel)
      expect(f0.normals).toBeInstanceOf(Float32Array);
      expect(f0.normals!.length).toBe(128 * 72 * 3);
      for (let i = 0; i < 128 * 72; i++) {
        const len = Math.hypot(f0.normals![3 * i]!, f0.normals![3 * i + 1]!, f0.normals![3 * i + 2]!);
        expect(Math.abs(len - 1)).toBeLessThan(0.001);
      }

      // Multi-frame optical flow & visibility must pass scoreTemporal across consecutive frames
      const t0 = scoreTemporal(f0, f0, b06Masks.length, undefined);
      const t1 = scoreTemporal(f1, f1, b06Masks.length, t0.state);
      expect(t0.pass).toBe(true);
      expect(t1.pass).toBe(true);
      expect(t1.stale).toBe(0);
      expect(t1.samples).toBeGreaterThan(0);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }, 60_000);

  it.skipIf(!IN_GIT)("verifies run-cycles-gcp.sh syntax, teardown invariants, cost guard, and dry-run plan", () => {
    accessSync(RUN_CYCLES_GCP, constants.X_OK);
    const syntax = spawnSync("bash", ["-n", RUN_CYCLES_GCP], { encoding: "utf8" });
    expect(syntax.status, syntax.stderr).toBe(0);

    const script = readFileSync(RUN_CYCLES_GCP, "utf8");
    expect(script).toContain("auraone-493412");
    expect(script).toContain("trap cleanup EXIT INT TERM");
    expect(script).toContain("--delete-disks=all");
    expect(script).toContain("--max-run-duration=");
    expect(script).toContain("--instance-termination-action=DELETE");
    expect(script).toContain("auraone-cost-guard");
    expect(script).toContain("--reference-exe");

    const dryRun = spawnSync(RUN_CYCLES_GCP, ["--dry-run", "--gpu", "l4", "--scenes", "B01,B06"], {
      encoding: "utf8"
    });
    expect(dryRun.status, dryRun.stderr).toBe(0);
    expect(dryRun.stdout).toContain("DRY-RUN PLAN");
    expect(dryRun.stdout).toContain("g2-standard-8");
    expect(dryRun.stdout).toContain("cleanup_policy=delete-on-completion-or-expiry");
  });
});
