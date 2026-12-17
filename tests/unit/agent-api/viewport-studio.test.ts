import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  STUDIO_LOOKDEV_MODES,
  StudioCommandStack,
  ViewportStudio,
  applyScenePatchToTypeScript,
  attachViewportStudio,
  buildInspectorSchema,
  computeScreenSpaceGizmoScale,
  createUnifiedDiff,
  evaluateGizmoDrag,
  getLookDevShaderConfig,
  parseScenePatch,
  serializeScenePatch,
  stampSourceProvenance,
  studio,
  validateLookDevMode,
  type GizmoTransformState,
  type ScenePatch,
  type StudioSceneNodeDescriptor
} from "../../../packages/engine/src/agent-api/studio/ViewportStudio.js";
import {
  DEFAULT_STUDIO_PORT,
  createStudioDevMiddleware,
  parseStudioArgs,
  runStudioCommand,
  startStudioBridgeServer
} from "../../../packages/aura3d-cli/src/commands/studio.js";

const SAMPLE_SCENE_TS = `/**
 * Hero Studio Pedestal Scene — do not strip this header comment!
 */
import { scene, primitive, lights, material } from "@aura3d/engine";

// Fake comment mentioning primitive.box({ id: "ignored-comment" })
const IGNORED_STRING = "primitive.box({ id: 'ignored-string' })";

export function buildHeroScene() {
  return scene([
    primitive.box({
      id: "hero-crate",
      position: [0, 0.5, 0], // center on floor
      scale: [1, 1, 1],
      material: {
        color: '#cc8844', // warm terracotta (single-quoted!)
        roughness: 0.45,
        metalness: 0.1
      }
    }),
    primitive.sphere({
      id: "chrome-orb",
      position: [-2, 1, 0],
      material: material.standard({
        color: "#e0e8ff",
        roughness: 0.12
      })
    }),
    lights.point({
      id: "key-light",
      position: [3, 5, 2],
      intensity: 2.5,
      color: "#fff4e0"
    }),
    /* Untouched sibling ground plane — keep verbatim */
    primitive.plane({
      id: "ground",
      position: [0, 0, 0],
      scale: [20, 1, 20]
    })
  ]);
}
`;

describe("UE5 Pillar 4 — ViewportStudio Command Bus & ScenePatch", () => {
  it("executes, undoes, redoes, and truncates redo branch across human + agent MCP actions", () => {
    let clock = 1_700_000_000_000;
    const state = { pos: [0, 0, 0], rough: 0.5 };
    const stack = new StudioCommandStack({ now: () => (clock += 10) });
    let notifications = 0;
    const unsub = stack.onChange(() => {
      notifications += 1;
    });

    stack.execute({
      kind: "transform",
      origin: "human-gizmo",
      label: "Move crate",
      nodeId: "hero-crate",
      propertyPath: "position",
      before: [0, 0, 0],
      after: [2, 0.5, -1],
      apply: () => { state.pos = [2, 0.5, -1]; },
      revert: () => { state.pos = [0, 0, 0]; }
    });
    stack.execute({
      kind: "property",
      origin: "agent-mcp",
      label: "AI set roughness",
      nodeId: "hero-crate",
      propertyPath: "material.roughness",
      before: 0.5,
      after: 0.2,
      apply: () => { state.rough = 0.2; },
      revert: () => { state.rough = 0.5; }
    });

    expect(state).toEqual({ pos: [2, 0.5, -1], rough: 0.2 });
    expect(stack.getCursor()).toBe(2);
    expect(stack.canUndo()).toBe(true);
    expect(stack.canRedo()).toBe(false);

    // Undo AI MCP edit first
    const undoneMcp = stack.undo();
    expect(undoneMcp?.origin).toBe("agent-mcp");
    expect(state).toEqual({ pos: [2, 0.5, -1], rough: 0.5 });
    expect(stack.canRedo()).toBe(true);

    // Undo human gizmo edit
    const undoneHuman = stack.undo();
    expect(undoneHuman?.origin).toBe("human-gizmo");
    expect(state).toEqual({ pos: [0, 0, 0], rough: 0.5 });
    expect(stack.canUndo()).toBe(false);
    expect(stack.undo()).toBeNull();

    // Redo human edit, then branch with a new edit (truncates old MCP redo)
    stack.redo();
    expect(state.pos).toEqual([2, 0.5, -1]);
    stack.execute({
      kind: "property",
      origin: "human-inspector",
      label: "Human set roughness",
      nodeId: "hero-crate",
      propertyPath: "material.roughness",
      before: 0.5,
      after: 0.8,
      apply: () => { state.rough = 0.8; },
      revert: () => { state.rough = 0.5; }
    });
    expect(stack.canRedo()).toBe(false);
    expect(stack.getHistory()).toHaveLength(2);
    expect(notifications).toBeGreaterThanOrEqual(5);
    unsub();
  });

  it("batches multi-frame drags into atomic transactions and rolls back failed transactions", () => {
    let x = 0;
    const stack = new StudioCommandStack();

    stack.beginTransaction("Gizmo drag X", "human-gizmo");
    for (let step = 1; step <= 4; step++) {
      const prev = step - 1;
      const next = step * 0.5;
      stack.execute({
        kind: "transform",
        origin: "human-gizmo",
        label: `Frame ${step}`,
        nodeId: "crate",
        propertyPath: "position",
        before: [prev * 0.5, 0, 0],
        after: [next, 0, 0],
        apply: () => { x = next; },
        revert: () => { x = prev * 0.5; }
      });
    }
    const committed = stack.commitTransaction();
    expect(committed?.isTransaction).toBe(true);
    expect(committed?.commands).toHaveLength(4);
    expect(x).toBe(2);

    // One undo reverts all 4 frames atomically
    stack.undo();
    expect(x).toBe(0);
    stack.redo();
    expect(x).toBe(2);

    // Failed runTransaction rolls back cleanly without polluting history
    expect(() =>
      stack.runTransaction("Failing brush", () => {
        stack.execute({
          kind: "terrain-brush",
          origin: "human-brush",
          label: "Raise terrain",
          nodeId: "terrain",
          propertyPath: "heightDelta",
          before: 0,
          after: 3,
          apply: () => { x = 99; },
          revert: () => { x = 2; }
        });
        throw new Error("boom");
      })
    ).toThrow("boom");
    expect(x).toBe(2);
    expect(stack.getHistory()).toHaveLength(1);
  });

  it("serializes coalesced non-destructive ScenePatch excluding undone & no-op commands", () => {
    const stack = new StudioCommandStack({ now: () => 1_700_000_000_000 });
    stack.execute({ kind: "transform", origin: "human-gizmo", label: "M1", nodeId: "n1", propertyPath: "position", before: [0, 0, 0], after: [1, 0, 0] });
    stack.execute({ kind: "transform", origin: "human-gizmo", label: "M2", nodeId: "n1", propertyPath: "position", before: [1, 0, 0], after: [3, 1, 0] });
    // Edit and revert back to exact original -> coalesces to no-op and drops out
    stack.execute({ kind: "property", origin: "human-inspector", label: "R1", nodeId: "n1", propertyPath: "material.roughness", before: 0.4, after: 0.9 });
    stack.execute({ kind: "property", origin: "human-inspector", label: "R2", nodeId: "n1", propertyPath: "material.roughness", before: 0.9, after: 0.4 });
    // Viewport-only lookdev command should not leak into ScenePatch
    stack.execute({ kind: "lookdev", origin: "human-inspector", label: "Normal debug", nodeId: "__viewport__", propertyPath: "lookDevMode", before: "lit", after: "normal" });
    // Undone command should be excluded
    stack.execute({ kind: "property", origin: "agent-mcp", label: "Undone color", nodeId: "n1", propertyPath: "material.color", before: "#fff", after: "#000" });
    stack.undo();

    const patch = stack.toScenePatch({ baseEntry: "src/scene.ts" });
    expect(patch.version).toBe(1);
    expect(patch.baseEntry).toBe("src/scene.ts");
    expect(patch.operations).toHaveLength(1);
    expect(patch.operations[0]!.previousValue).toEqual([0, 0, 0]);
    expect(patch.operations[0]!.value).toEqual([3, 1, 0]);

    const raw = serializeScenePatch(patch);
    const parsed = parseScenePatch(raw);
    expect(parsed).toEqual(patch);
  });
});

describe("UE5 Pillar 4 — Inspector Schema, LookDev Modes & Gizmo Math", () => {
  it("auto-reflects transform, material, light, camera & pcg component schemas", () => {
    const node: StudioSceneNodeDescriptor = {
      id: "hero-node",
      name: "Hero Node",
      kind: "mesh",
      position: [1, 2, 3],
      rotation: [0, 0.5, 0],
      scale: [1, 1, 1],
      visible: true,
      material: { color: "#cc8844", roughness: 0.45, metalness: 0.1, doubleSided: false },
      light: { type: "point", intensity: 2.5, color: "#fff4e0", castShadow: true },
      camera: { fov: 50, near: 0.1, far: 1000, exposure: 0.5 },
      pcg: { biome: "alpine", density: 1.4, slopeMaxDeg: 35, seed: 42 }
    };

    const schema = buildInspectorSchema(node);
    expect(schema.nodeId).toBe("hero-node");
    expect(schema.sections.map((s) => s.id)).toEqual(["transform", "material", "light", "camera", "pcg"]);

    const matSection = schema.sections.find((s) => s.id === "material")!;
    expect(matSection.fields.find((f) => f.path === "material.color")?.control).toBe("color");
    expect(matSection.fields.find((f) => f.path === "material.roughness")).toMatchObject({ control: "slider", min: 0, max: 1 });

    const lightSection = schema.sections.find((s) => s.id === "light")!;
    expect(lightSection.fields.find((f) => f.path === "light.type")).toMatchObject({ control: "enum" });
    expect(lightSection.fields.find((f) => f.path === "light.intensity")?.control).toBe("slider");

    const camSection = schema.sections.find((s) => s.id === "camera")!;
    expect(camSection.fields.find((f) => f.path === "camera.fov")).toMatchObject({ control: "slider", min: 10, max: 140, unit: "deg" });

    const pcgSection = schema.sections.find((s) => s.id === "pcg")!;
    expect(pcgSection.fields.find((f) => f.path === "pcg.biome")?.control).toBe("enum");
    expect(pcgSection.fields.find((f) => f.path === "pcg.density")?.control).toBe("slider");
  });

  it("validates all 8 G-buffer LookDev debug modes and returns accurate shader configs", () => {
    expect(STUDIO_LOOKDEV_MODES).toEqual(["lit", "albedo", "normal", "roughness", "metalness", "ao", "depth", "wireframe"]);
    for (const mode of STUDIO_LOOKDEV_MODES) {
      expect(validateLookDevMode(mode)).toBe(mode);
      const cfg = getLookDevShaderConfig(mode);
      expect(cfg.mode).toBe(mode);
      expect(cfg.channelMask).toHaveLength(4);
    }
    expect(getLookDevShaderConfig("lit").bypassToneMapping).toBe(false);
    expect(getLookDevShaderConfig("normal").buffer).toBe("gbuffer-normal");
    expect(getLookDevShaderConfig("normal").bypassToneMapping).toBe(true);
    expect(getLookDevShaderConfig("roughness").channelMask).toEqual([0, 1, 0, 0]);
    expect(getLookDevShaderConfig("metalness").channelMask).toEqual([0, 0, 1, 0]);
    expect(getLookDevShaderConfig("ao").channelMask).toEqual([1, 0, 0, 0]);
    expect(getLookDevShaderConfig("depth").buffer).toBe("depth-linear");
    expect(getLookDevShaderConfig("wireframe").wireframeOverlay).toBe(true);
  });

  it("evaluates Translate/Rotate/Scale gizmo drags with snapping, local axes & constant screen-space scale", () => {
    const initial: GizmoTransformState = { position: [0.1, 0.5, -0.2], rotation: [0, 0, 0], scale: [1, 1, 1] };
    const camera = { position: [0, 2, 10] as const, fovDeg: 60, viewportHeightPx: 1080, targetScreenPx: 96 };

    // World translate XZ with 0.25m snapping leaves Y untouched
    const tWorld = evaluateGizmoDrag({ mode: "translate", axis: "xz", space: "world", initial, delta: [1.33, 9.9, -0.66], snap: 0.25, camera });
    expect(tWorld.snapped).toBe(true);
    expect(tWorld.transform.position).toEqual([1.5, 0.5, -0.75]);
    expect(tWorld.gizmoScreenScale).toBeGreaterThan(0);

    // Local translate along +X when rotated +90 deg around Y maps to world -Z
    const tLocal = evaluateGizmoDrag({
      mode: "translate",
      axis: "x",
      space: "local",
      initial: { position: [1.13, 0.5, 0], rotation: [0, Math.PI / 2, 0], scale: [1, 1, 1] },
      delta: [1.12, 0, 0],
      snap: 0.5
    });
    expect(tLocal.transform.position[0]).toBeCloseTo(1.13, 5);
    expect(tLocal.transform.position[1]).toBeCloseTo(0.5, 5);
    expect(tLocal.transform.position[2]).toBeCloseTo(-1.0, 5);

    // Rotate Y with 15-degree snapping
    const rot = evaluateGizmoDrag({ mode: "rotate", axis: "y", initial, delta: [0, 0.75, 0], snapDegrees: 15 });
    expect(rot.transform.rotation[1]).toBeCloseTo(Math.PI / 4, 5);
    expect(rot.transform.rotation[0]).toBe(0);

    // Uniform scale + minScale clamp
    const scUniform = evaluateGizmoDrag({ mode: "scale", axis: "xyz", initial, delta: [0.53, 0.53, 0.53], snap: 0.1 });
    expect(scUniform.transform.scale).toEqual([1.5, 1.5, 1.5]);

    const scClamped = evaluateGizmoDrag({ mode: "scale", axis: "y", initial, delta: [0, -5, 0], minScale: 0.05 });
    expect(scClamped.transform.scale).toEqual([1, 0.05, 1]);

    // Screen-space constant size check: doubling distance doubles world scale identically
    const s5 = computeScreenSpaceGizmoScale([0, 0, 5], { position: [0, 0, 0], fovDeg: 60, viewportHeightPx: 1080, targetScreenPx: 96 });
    const s10 = computeScreenSpaceGizmoScale([0, 0, 10], { position: [0, 0, 0], fovDeg: 60, viewportHeightPx: 1080, targetScreenPx: 96 });
    const s20 = computeScreenSpaceGizmoScale([0, 0, 20], { position: [0, 0, 0], fovDeg: 60, viewportHeightPx: 1080, targetScreenPx: 96 });
    expect(s10 / s5).toBeCloseTo(2, 5);
    expect(s20 / s5).toBeCloseTo(4, 5);
  });
});

describe("UE5 Pillar 4 — ViewportStudio Controller & Surgical AST Code-Sync Round-Trip", () => {
  it("stamps source provenance without shifting lines and surgically patches TS preserving untouched bytes", () => {
    const stamped = stampSourceProvenance(SAMPLE_SCENE_TS, "src/scene.ts");
    // Line count stays 100% identical so dev stack traces keep exact source line numbers
    expect(stamped.code.split("\n").length).toBe(SAMPLE_SCENE_TS.split("\n").length);
    // Ignores fake calls inside comments & strings
    expect(stamped.stamps.map((s) => s.nodeId)).toEqual(["hero-crate", "chrome-orb", undefined, "key-light", "ground"]);

    const crateStamp = stamped.stamps.find((s) => s.nodeId === "hero-crate")!;
    const orbStamp = stamped.stamps.find((s) => s.nodeId === "chrome-orb")!;
    const lightStamp = stamped.stamps.find((s) => s.nodeId === "key-light")!;
    expect(crateStamp.callee).toBe("primitive.box");
    expect(crateStamp.line).toBeGreaterThan(10);
    expect(stamped.code).toContain(`"callId":"${crateStamp.callId}"`);

    // Drive edits through unified ViewportStudio (human gizmo + human inspector + AI MCP)
    const vs = studio.attach({
      baseEntry: "src/scene.ts",
      nodes: [
        {
          id: "hero-crate",
          position: [0, 0.5, 0],
          scale: [1, 1, 1],
          material: { color: "#cc8844", roughness: 0.45, metalness: 0.1 },
          provenance: crateStamp
        },
        {
          id: "chrome-orb",
          position: [-2, 1, 0],
          material: { color: "#e0e8ff", roughness: 0.12 },
          provenance: orbStamp
        },
        {
          id: "key-light",
          position: [3, 5, 2],
          light: { intensity: 2.5, color: "#fff4e0" },
          provenance: lightStamp
        }
      ]
    });

    vs.applyGizmoDrag("hero-crate", { mode: "translate", axis: "xz", delta: [1.52, 0, -2.01], snap: 0.25 });
    vs.setProperty("hero-crate", "material.color", "#ff5522");
    vs.setProperty("hero-crate", "material.roughness", 0.2);
    // Insert a brand-new property not yet present on hero-crate
    vs.setProperty("hero-crate", "rotation", [0, 1.57, 0]);
    // AI MCP modifies nested material.standard({...}) roughness + light.intensity via alias fallback
    expect(vs.handleMcpAction({ action: "set-property", nodeId: "chrome-orb", propertyPath: "material.roughness", value: 0.05 }).ok).toBe(true);
    expect(vs.handleMcpAction({ action: "set-property", nodeId: "key-light", propertyPath: "light.intensity", value: 4.25 }).ok).toBe(true);
    // Also exercise spline knot drag & terrain/foliage brush undo/redo in ViewportStudio
    vs.dragSplineKnot("hero-crate", "rail", 1, [4, 2, -1]);
    vs.applyBrushDelta("hero-crate", "terrain-brush", "terrainDelta", { radius: 4, strength: 0.6 });
    vs.commands.undo(); // undo terrain-brush
    vs.commands.undo(); // undo spline-knot

    const patch = vs.exportScenePatch();
    const result = applyScenePatchToTypeScript(SAMPLE_SCENE_TS, patch, { filePath: "src/scene.ts" });

    expect(result.changed).toBe(true);
    expect(result.skippedOps).toHaveLength(0);
    expect(result.appliedOps).toHaveLength(6);

    // Verify all untouched comments, imports, fake string, inline comments & sibling ground stay byte-identical
    expect(result.code).toContain("Hero Studio Pedestal Scene — do not strip this header comment!");
    expect(result.code).toContain('import { scene, primitive, lights, material } from "@aura3d/engine";');
    expect(result.code).toContain('// Fake comment mentioning primitive.box({ id: "ignored-comment" })');
    expect(result.code).toContain("const IGNORED_STRING = \"primitive.box({ id: 'ignored-string' })\";");
    expect(result.code).toContain("position: [1.5, 0.5, -2], // center on floor");
    // Single-quote style preserved on color literal & trailing inline comment intact!
    expect(result.code).toContain("color: '#ff5522', // warm terracotta (single-quoted!)");
    expect(result.code).toContain("roughness: 0.2,");
    expect(result.code).toContain("rotation: [0, 1.57, 0]");
    expect(result.code).toContain("roughness: 0.05");
    expect(result.code).toContain("intensity: 4.25,");
    expect(result.code).toContain(`    /* Untouched sibling ground plane — keep verbatim */
    primitive.plane({
      id: "ground",
      position: [0, 0, 0],
      scale: [20, 1, 20]
    })`);

    // Verify exact unified diff format
    expect(result.unifiedDiff).toContain("--- a/src/scene.ts\n+++ b/src/scene.ts\n");
    expect(result.unifiedDiff).toContain("@@ -");
    expect(result.unifiedDiff).toContain("-      position: [0, 0.5, 0], // center on floor");
    expect(result.unifiedDiff).toContain("+      position: [1.5, 0.5, -2], // center on floor");
    expect(result.unifiedDiff).toContain("-        color: '#cc8844', // warm terracotta (single-quoted!)");
    expect(result.unifiedDiff).toContain("+        color: '#ff5522', // warm terracotta (single-quoted!)");

    // Re-applying identical patch is a clean no-op
    const secondPass = applyScenePatchToTypeScript(result.code, patch, { filePath: "src/scene.ts" });
    expect(secondPass.changed).toBe(false);
    expect(secondPass.unifiedDiff).toBe("");
    expect(createUnifiedDiff(SAMPLE_SCENE_TS, SAMPLE_SCENE_TS, "src/scene.ts")).toBe("");

    vs.detach();
    expect(vs.listNodes()).toHaveLength(0);
  });
});

describe("UE5 Pillar 4 — CLI `runStudioCommand` & Dev Middleware End-to-End", () => {
  it("runs --apply-patch in dry-run and writeback modes in an isolated temp directory", async () => {
    const dir = mkdtempSync(join(tmpdir(), "aura3d-studio-"));
    try {
      const srcDir = join(dir, "src");
      mkdirSync(srcDir, { recursive: true });
      const sceneFile = join(srcDir, "scene.ts");
      writeFileSync(sceneFile, SAMPLE_SCENE_TS, "utf8");

      const stamped = stampSourceProvenance(SAMPLE_SCENE_TS, "src/scene.ts");
      const crateProv = stamped.stamps.find((s) => s.nodeId === "hero-crate")!;
      const patch: ScenePatch = {
        version: 1,
        generatedAtIso: "2026-12-17T12:00:00.000Z",
        baseEntry: "src/scene.ts",
        operations: [
          { nodeId: "hero-crate", propertyPath: "position", kind: "transform", origin: "human-gizmo", previousValue: [0, 0.5, 0], value: [2.25, 0.5, -1.5], provenance: crateProv },
          { nodeId: "hero-crate", propertyPath: "material.roughness", kind: "property", origin: "agent-mcp", previousValue: 0.45, value: 0.15, provenance: crateProv }
        ]
      };
      const patchFile = join(dir, "edits.patch.json");
      writeFileSync(patchFile, serializeScenePatch(patch), "utf8");

      // 1. Dry-run produces unified diff without mutating disk
      const dryReport = await runStudioCommand(["src/scene.ts", "--apply-patch", "edits.patch.json", "--dry-run", "--cwd", dir]);
      expect(dryReport.ok).toBe(true);
      expect(dryReport.mode).toBe("apply-patch");
      expect(dryReport.dryRun).toBe(true);
      expect(dryReport.totalAppliedOps).toBe(2);
      expect(dryReport.files[0]?.written).toBe(false);
      expect(dryReport.combinedDiff).toContain("+      position: [2.25, 0.5, -1.5], // center on floor");
      expect(readFileSync(sceneFile, "utf8")).toBe(SAMPLE_SCENE_TS);

      // 2. Live --apply-patch + --write-diff writes surgical update & diff file
      const liveReport = await runStudioCommand(["src/scene.ts", "--apply-patch", "edits.patch.json", "--write-diff", "out/scene.diff", "--cwd", dir]);
      expect(liveReport.ok).toBe(true);
      expect(liveReport.dryRun).toBe(false);
      expect(liveReport.files[0]?.written).toBe(true);
      expect(liveReport.exitCode).toBe(0);

      const onDisk = readFileSync(sceneFile, "utf8");
      expect(onDisk).toContain("position: [2.25, 0.5, -1.5], // center on floor");
      expect(onDisk).toContain("roughness: 0.15,");
      expect(onDisk).toContain("Hero Studio Pedestal Scene — do not strip this header comment!");
      expect(existsSync(join(dir, "out/scene.diff"))).toBe(true);
      expect(readFileSync(join(dir, "out/scene.diff"), "utf8")).toBe(liveReport.combinedDiff);

      // 3. Dev-plan --dry-run --mcp --port
      const planReport = await runStudioCommand(["src/scene.ts", "--port", "4180", "--mcp", "--dry-run", "--cwd", dir]);
      expect(planReport.mode).toBe("dry-run");
      expect(planReport.port).toBe(4180);
      expect(planReport.mcpEnabled).toBe(true);
      expect(planReport.stampedSites).toBe(5);
      expect(planReport.endpoints.mcp).toBe("http://127.0.0.1:4180/__aura-studio/mcp");

      // 4. Dev middleware request routing + path-traversal defense
      const mw = createStudioDevMiddleware({ rootDir: dir, entry: "src/scene.ts", mcpEnabled: true });
      mw.studio.registerNode({ id: "hero-crate", position: [2.25, 0.5, -1.5], material: { roughness: 0.15 }, provenance: crateProv });

      const health = await mw.handleRequest({ method: "GET", url: "/__aura-studio/health" });
      expect(health?.status).toBe(200);
      expect(JSON.parse(health!.body)).toMatchObject({ ok: true, mcpEnabled: true, nodeCount: 1 });

      const stampRes = await mw.handleRequest({ method: "GET", url: "/__aura-studio/stamp?file=src/scene.ts" });
      expect(stampRes?.status).toBe(200);
      expect(JSON.parse(stampRes!.body).stamps).toHaveLength(5);

      const mcpRes = await mw.handleRequest({
        method: "POST",
        url: "/__aura-studio/mcp",
        body: JSON.stringify({ action: "set-property", nodeId: "hero-crate", propertyPath: "material.roughness", value: 0.33 })
      });
      expect(mcpRes?.status).toBe(200);

      const mcpApplyRes = await mw.handleRequest({
        method: "POST",
        url: "/__aura-studio/mcp",
        body: JSON.stringify({ action: "apply-patch", dryRun: false })
      });
      expect(mcpApplyRes?.status).toBe(200);
      expect(readFileSync(sceneFile, "utf8")).toContain("roughness: 0.33,");

      // Non-studio path falls through with null
      expect(await mw.handleRequest({ method: "GET", url: "/index.html" })).toBeNull();

      // Path traversal attempt is rejected with 403
      const escapeRes = await mw.handleRequest({ method: "GET", url: "/__aura-studio/stamp?file=../../etc/passwd" });
      expect(escapeRes?.status).toBe(403);

      // MCP disabled middleware blocks /__aura-studio/mcp with 403
      const mwNoMcp = createStudioDevMiddleware({ rootDir: dir, entry: "src/scene.ts", mcpEnabled: false });
      const blockedMcp = await mwNoMcp.handleRequest({
        method: "POST",
        url: "/__aura-studio/mcp",
        body: JSON.stringify({ action: "undo" })
      });
      expect(blockedMcp?.status).toBe(403);

      // 5. Ephemeral HTTP bridge server round-trip (cleanly closed in finally)
      const bridge = await startStudioBridgeServer({ rootDir: dir, entry: "src/scene.ts", mcpEnabled: true, port: 0 });
      try {
        const res = await fetch(`${bridge.url}/__aura-studio/health`);
        expect(res.status).toBe(200);
        const body = (await res.json()) as { ok: boolean; mcpEnabled: boolean };
        expect(body.ok).toBe(true);
        expect(body.mcpEnabled).toBe(true);
      } finally {
        await bridge.close();
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("expands shorthand properties and handles multi-file patches while skipping foreign-file ops", () => {
    const shortSrc = `const roughness = 0.5;\nexport const box = primitive.box({ id: "s1", roughness });\n`;
    const stamped = stampSourceProvenance(shortSrc, "src/short.ts");
    const prov = stamped.stamps[0]!;
    const patch: ScenePatch = {
      version: 1,
      generatedAtIso: "2026-12-17T12:00:00.000Z",
      baseEntry: "src/short.ts",
      operations: [
        { nodeId: "s1", propertyPath: "roughness", kind: "property", origin: "human-inspector", previousValue: 0.5, value: 0.85, provenance: prov },
        { nodeId: "other", propertyPath: "position", kind: "transform", origin: "human-gizmo", previousValue: [0, 0, 0], value: [1, 2, 3], provenance: { file: "src/other.ts", line: 1, col: 1, callId: "other" } }
      ]
    };
    const res = applyScenePatchToTypeScript(shortSrc, patch, { filePath: "src/short.ts" });
    expect(res.changed).toBe(true);
    expect(res.code).toContain('primitive.box({ id: "s1", roughness: 0.85 })');
    expect(res.skippedOps).toHaveLength(1);
    expect(res.skippedOps[0]!.reason).toContain("different-file");
  });
});

describe("UE5 Pillar 4 — RangeError Validation Guards", () => {
  it("throws RangeError for invalid LookDev, Gizmo, CommandStack, ScenePatch, Inspector & CLI inputs", async () => {
    expect(() => validateLookDevMode("clay" as never)).toThrow(RangeError);
    expect(() => new StudioCommandStack({ maxHistory: 0 })).toThrow(RangeError);

    const stack = new StudioCommandStack();
    expect(() => stack.commitTransaction()).toThrow(RangeError);
    expect(() => stack.rollbackTransaction()).toThrow(RangeError);
    expect(() =>
      stack.execute({ kind: "property", origin: "human-inspector", label: " ", nodeId: "a", propertyPath: "x", before: 0, after: 1 })
    ).toThrow(RangeError);
    stack.beginTransaction("open");
    expect(() => stack.beginTransaction("nested")).toThrow(RangeError);
    expect(() => stack.undo()).toThrow(RangeError);
    stack.rollbackTransaction();

    expect(() => parseScenePatch("")).toThrow(RangeError);
    expect(() => parseScenePatch("{bad json")).toThrow(RangeError);
    expect(() => parseScenePatch(JSON.stringify({ version: 2, operations: [] }))).toThrow(RangeError);

    expect(() => buildInspectorSchema({ id: "   " })).toThrow(RangeError);
    expect(() => stampSourceProvenance("const x = 1;", "  ")).toThrow(RangeError);

    const baseTf: GizmoTransformState = { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] };
    expect(() => evaluateGizmoDrag({ mode: "skew" as never, axis: "x", initial: baseTf, delta: [1, 0, 0] })).toThrow(RangeError);
    expect(() => evaluateGizmoDrag({ mode: "translate", axis: "w" as never, initial: baseTf, delta: [1, 0, 0] })).toThrow(RangeError);
    expect(() => evaluateGizmoDrag({ mode: "translate", axis: "x", initial: baseTf, delta: [Number.NaN, 0, 0] })).toThrow(RangeError);
    expect(() => evaluateGizmoDrag({ mode: "translate", axis: "x", initial: baseTf, delta: [1, 0, 0], snap: 0 })).toThrow(RangeError);
    expect(() => evaluateGizmoDrag({ mode: "rotate", axis: "y", initial: baseTf, delta: [0, 1, 0], snapDegrees: -5 })).toThrow(RangeError);
    expect(() => evaluateGizmoDrag({ mode: "scale", axis: "x", initial: baseTf, delta: [1, 0, 0], minScale: 0 })).toThrow(RangeError);
    expect(() => computeScreenSpaceGizmoScale([0, 0, 5], { position: [0, 0, 0], fovDeg: 180, viewportHeightPx: 1080 })).toThrow(RangeError);
    expect(() => computeScreenSpaceGizmoScale([0, 0, 5], { position: [0, 0, 0], fovDeg: 60, viewportHeightPx: 0 })).toThrow(RangeError);

    const vs = attachViewportStudio();
    expect(vs instanceof ViewportStudio).toBe(true);
    expect(() => vs.selectNode("missing")).toThrow(RangeError);
    expect(() => vs.inspectNode("missing")).toThrow(RangeError);

    expect(parseStudioArgs([]).port).toBe(DEFAULT_STUDIO_PORT);
    expect(() => parseStudioArgs(["--port", "0"])).toThrow(RangeError);
    expect(() => parseStudioArgs(["--port", "70000"])).toThrow(RangeError);
    expect(() => parseStudioArgs(["--unknown-flag"])).toThrow(RangeError);
    expect(() => parseStudioArgs(["--apply-patch"])).toThrow(RangeError);
    await expect(runStudioCommand(["--apply-patch", "/nonexistent/patch.json"])).rejects.toThrow(RangeError);
  });
});
