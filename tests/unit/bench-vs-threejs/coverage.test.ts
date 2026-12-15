import { createHash } from "node:crypto";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { dispositionCounts, frozenInventory, seedLedger, validateCoverage } from "../../../tools/bench-vs-threejs/visual/coverage.mjs";
import {
  NA_APPLICABILITY_RATIONALES,
  buildClosureLedger,
  collectReceipts,
  writeExecutionReceipt
} from "../../../tools/bench-vs-threejs/visual/build-closure.mjs";

const candidate = "a".repeat(40);
const identity = { candidate, lockfileSha256: "b".repeat(64), tarballSetSha256: "c".repeat(64) };
const gl = { backend: "WebGL2", platform: "macOS" };
const gpu = { backend: "WebGPU", platform: "Windows" };
const childId = "R187-002/positionLocal";
const receipt = (requirementId: string, cell: typeof gl) => ({
  requirementId,
  ...identity, ...cell, comparator: "0.187.0", status: "pass", testId: "public-import-and-render",
  command: ["pnpm", "exec", "playwright", "test"], fixtureSha256: "d".repeat(64),
  browser: "Chromium 144", os: cell.platform, gpu: "Recorded device", driver: "Recorded driver",
  viewport: { width: 640, height: 360, dpr: 1 }, quality: "auto", timestamp: "2026-12-13T00:00:00Z"
});
const digest = (data: string) => createHash("sha256").update(data).digest("hex");

function fixture() {
  const inventory = frozenInventory().slice(0, 2);
  const seed = seedLedger(inventory, candidate);
  const artifacts = new Map<string, string>();
  const evidence = (id: string, cell: typeof gl) => {
    const { requirementId, ...fields } = receipt(id, cell);
    const artifact = `${requirementId}/${cell.backend}.json`;
    const bytes = JSON.stringify({ requirementId, ...fields });
    artifacts.set(artifact, bytes);
    return { ...fields, artifact, artifactSha256: digest(bytes) };
  };
  const row = (i: number) => ({
    ...seed.rows[i], disposition: "existing-verified", implementationCommit: candidate,
    publicApi: "@aura3d/engine", documentation: ["docs/example"], migration: ["docs/migration"],
    testIds: ["public-import-and-render"], evidence: [evidence(seed.rows[i].id, gl), evidence(seed.rows[i].id, gpu)]
  });
  const child = { id: childId, requirement: "Read the local position", requiredCells: [gl, gpu] };
  const requirements = [
    { id: "R187-001", children: [], requiredCells: [gl, gpu] },
    { id: "R187-002", children: [child], requiredCells: [] }
  ];
  const ledger = {
    ...seed,
    rows: [row(0), {
      ...row(1),
      children: [{ ...child, disposition: "existing-verified", testIds: ["public-import-and-render"], evidence: [evidence(childId, gl), evidence(childId, gpu)] }]
    }]
  };
  return { inventory, requirements, ledger, identity, readArtifact: (path: string) => artifacts.get(path)! };
}

describe("r187 closure coverage", () => {
  it("seeds the full historical inventory with stable IDs and no inferred closure", () => {
    const inventory = frozenInventory();
    const { rows }: { rows: { id: string; original: { status: string }; disposition: string }[] } = seedLedger(inventory, candidate);
    expect(rows).toHaveLength(798);
    expect(rows.map((row) => row.id)).toEqual(Array.from({ length: 798 }, (_, i) => `R187-${String(i + 1).padStart(3, "0")}`));
    const count = (status: string) => rows.filter((row) => row.original.status === status).length;
    expect(["equivalent", "weaker", "missing", "na"].map(count)).toEqual([301, 364, 86, 47]);
    expect(rows.every((row) => row.disposition === "unresolved")).toBe(true);
  });

  it("accepts parent and child evidence for every required backend/platform cell", () => {
    expect(validateCoverage(fixture())).toEqual([]);
  });

  it("fails duplicate and missing row IDs, changed historical fields and a blank disposition", () => {
    const fx = fixture();
    const row = fx.ledger.rows[0]!;
    row.original.status = "missing";
    row.disposition = "";
    fx.ledger.rows[1] = row;
    expect(validateCoverage(fx)).toEqual(expect.arrayContaining([
      "ledger: duplicate ID R187-001", "missing row R187-002",
      "R187-001: frozen row identity or content differs", "R187-001: blank or invalid disposition"
    ]));
  });

  it("cannot close an aggregate when a required child is dropped", () => {
    const fx = fixture();
    fx.ledger.rows[1]!.children = [];
    expect(validateCoverage(fx)).toContain(`R187-002: missing child ${childId}`);
  });

  it("rejects a child receipt shared across different parent requirements", () => {
    const fx = fixture();
    fx.requirements[0]!.children = fx.requirements[1]!.children;
    fx.requirements[0]!.requiredCells = [];
    fx.ledger.rows[0]!.children = fx.ledger.rows[1]!.children;
    expect(validateCoverage(fx)).toContain(`R187-001: child ID ${childId} must be scoped to its parent`);
  });

  it("requires evidence for an aggregate audit correction even when its children pass", () => {
    const fx = fixture();
    const row = fx.ledger.rows[1]!;
    Object.assign(row, { disposition: "audit-corrected", correction: "The original audit missed the public transform API." });
    expect(validateCoverage(fx)).toEqual([]);
    row.evidence = [];
    expect(validateCoverage(fx)).toContain("R187-002: no verified passing evidence");
  });

  it("rejects stale candidate evidence and an artifact whose bytes changed", () => {
    const fx = fixture();
    fx.ledger.rows[0]!.evidence[0]!.candidate = "e".repeat(40);
    fx.readArtifact = () => "changed fixture";
    expect(validateCoverage(fx)).toEqual(expect.arrayContaining([
      "R187-001 WebGL2/macOS: evidence identity mismatch",
      "R187-001 WebGPU/Windows: missing or mismatched artifact"
    ]));
  });

  it.each([
    { candidate: "e".repeat(40) },
    { status: "failed" },
    { requirementId: childId },
    { backend: "WebGPU" },
    { testId: "another-test" }
  ])("rejects a correctly hashed receipt with mismatched fields %o", (change) => {
    const fx = fixture();
    const item = fx.ledger.rows[0]!.evidence[0]!;
    const bytes = JSON.stringify({ ...receipt("R187-001", gl), ...change });
    item.artifactSha256 = digest(bytes);
    const readArtifact = fx.readArtifact;
    fx.readArtifact = (path) => path === item.artifact ? bytes : readArtifact(path);
    expect(validateCoverage(fx)).toContain("R187-001 WebGL2/macOS: receipt does not match evidence");
  });

  it.each(["skipped", "unsupported", "failed"])("blocks required hardware when the result is %s", (status) => {
    const fx = fixture();
    fx.ledger.rows[1]!.children[0]!.evidence[1]!.status = status;
    expect(validateCoverage(fx)).toContain(`${childId}: missing passing result for WebGPU/Windows`);
  });
});

it("pins the complete register, family members and independent obligations before results", async () => {
  const { readFileSync } = await import("node:fs");
  const inventory = frozenInventory();
  const scope = JSON.parse(readFileSync("tools/bench-vs-threejs/visual/requirements.json", "utf8"));
  const ledger = seedLedger(inventory, candidate);
  const check = () => validateCoverage({ inventory, identity, ledger, requirements: scope, readArtifact: () => "" });
  expect(check()).not.toContain("requirements differ from pinned catalogs");
  expect(ledger.rows[1].children).toHaveLength(168);
  expect(ledger.obligations).toEqual(expect.arrayContaining([
    expect.objectContaining({ id: "WP18/F8" }), expect.objectContaining({ id: "WP24/W12" }),
    expect.objectContaining({ id: "WP24/B10" })
  ]));
  scope.rows[1].children.pop();
  ledger.rows[1].children.pop();
  ledger.rows[0].source.test = "substituted";
  ledger.obligations = [];
  const problems = check();
  expect(problems).toContain("requirements differ from pinned catalogs");
  expect(problems).toContain("R187-001: frozen row identity or content differs");
  expect(problems).toContain("WP24/W12: missing or unresolved obligation");
  expect(problems.some((p: string) => p.startsWith("R187-002: missing child"))).toBe(true);
});

it("rejects duplicate evidence, software devices and receipts without actual measurements", () => {
  const fx = fixture();
  const items = fx.ledger.rows[0]!.evidence;
  items.push(items[0]!);
  items[1]!.gpu = "SwiftShader";
  Object.assign(fx.identity, { strict: true });
  expect(validateCoverage(fx)).toEqual(expect.arrayContaining([
    "R187-001 WebGL2/macOS: duplicate test cell",
    "R187-001 WebGPU/Windows: software renderer in physical cell",
    "R187-001 WebGL2/macOS: missing or invalid raw fixture, output or assertions"
  ]));
});

it("requires a verified result for each distinct assigned test even when every platform has a pass", () => {
  const fx = fixture();
  fx.ledger.rows[0]!.testIds.push("readback", "readback");
  fx.ledger.rows[1]!.children[0]!.testIds.push("child-draw");
  expect(validateCoverage(fx)).toEqual(expect.arrayContaining([
    "R187-001: duplicate assigned test ID",
    "R187-001: no verified result for assigned test readback",
    "R187-002/positionLocal: no verified result for assigned test child-draw"
  ]));
});

function installedFixture(change: Record<string, unknown> = {}) {
  const fx = fixture();
  const artifacts = new Map<string, string>();
  Object.assign(fx.identity, { strict: true });
  const child = fx.ledger.rows[1]!.children[0]!;
  for (const requirement of [...fx.ledger.rows, child]) {
    for (const item of requirement.evidence) {
      const input = item.artifact + ".input";
      const output = item.artifact + ".output";
      const bytes = "fixture " + requirement.id;
      artifacts.set(input, bytes);
      item.fixtureSha256 = digest(bytes);
      const fields = { ...receipt(requirement.id, item), fixtureSha256: item.fixtureSha256 };
      const raw = JSON.stringify({ ...fields, assertions: [{ name: "pixels", expected: 100, actual: 100 }], ...change });
      artifacts.set(output, raw);
      const record = JSON.stringify({ ...fields, input, output, outputSha256: digest(raw) });
      artifacts.set(item.artifact, record);
      item.artifactSha256 = digest(record);
    }
  }
  fx.readArtifact = (path: string) => artifacts.get(path)!;
  return fx;
}

it("validates raw measurements and reports recorded dispositions under the frozen owner", () => {
  const fx = installedFixture();
  expect(validateCoverage(fx)).toEqual([]);
  const owner = fx.inventory[0]!.owner!;
  fx.ledger.rows[0]!.owner = "substitute";
  fx.ledger.rows[1] = fx.ledger.rows[0]!;
  const counts = dispositionCounts(fx.inventory, fx.ledger);
  expect(counts.totals).toEqual({ duplicate: 1, missing: 1 });
  expect(counts.byOwner[owner].duplicate).toBe(1);
  expect(counts.byOwner.substitute).toBeUndefined();
});

it.each([
  { lockfileSha256: "0".repeat(64) },
  { tarballSetSha256: "1".repeat(64) },
  { fixtureSha256: "2".repeat(64) },
  { comparator: "0.186.0" },
  { assertions: [{ name: "pixels", expected: [], actual: [] }] },
  { assertions: [{ name: "pixels", expected: null, actual: null }] }
])("rejects a correctly hashed but unbound or empty raw result %o", (change) => {
  expect(validateCoverage(installedFixture(change))).toContain(
    "R187-001 WebGL2/macOS: missing or invalid raw fixture, output or assertions"
  );
});

it("rejects an implementation outside candidate history and foreign unsupported probes", () => {
  const fx = installedFixture();
  const row = fx.ledger.rows[0]!;
  row.implementationCommit = "0".repeat(40);
  row.evidence.push({ ...row.evidence[0]!, platform: "optional", status: "unsupported",
    tarballSetSha256: "0".repeat(64), ...{ reason: "no adapter", capabilityProbe: "adapter" } });
  expect(validateCoverage(fx)).toEqual(expect.arrayContaining([
    "R187-001: implementation commit is outside the candidate history",
    "R187-001 WebGL2/optional: evidence identity mismatch"
  ]));
});

it("cannot opt out of release validation by dropping the last row from the inventory", async () => {
  const { readFileSync: readFile } = await import("node:fs");
  const requirements = JSON.parse(readFile("tools/bench-vs-threejs/visual/requirements.json", "utf8"));
  const inventory = frozenInventory().slice(0, -1);
  const ledger = seedLedger(inventory, candidate, requirements);
  const problems = validateCoverage({ inventory, requirements, ledger, identity, readArtifact: () => "" });
  expect(problems).toContain("inventory differs from frozen register");
  expect(problems).toContain("missing row R187-798");
});

describe("build-closure helper", () => {
  it("pins non-empty applicability rationales for all 47 frozen NA rows and no extras", () => {
    const inventory: { id: string; original: { status: string } }[] = frozenInventory();
    const naIds = inventory.filter((row) => row.original.status === "na").map((row) => row.id);
    expect(naIds).toHaveLength(47);
    expect(Object.keys(NA_APPLICABILITY_RATIONALES).sort()).toEqual([...naIds].sort());
    for (const id of naIds) {
      expect(NA_APPLICABILITY_RATIONALES[id as keyof typeof NA_APPLICABILITY_RATIONALES].trim().length).toBeGreaterThan(20);
    }
  });

  it("populates deterministic metadata for all 798 rows, 1,152 children and 374 obligations without fabricating closure", () => {
    const inventory = frozenInventory();
    const requirements = JSON.parse(readFileSync("tools/bench-vs-threejs/visual/requirements.json", "utf8"));
    const gitIndex = {
      fileToCommit: new Map<string, string>(),
      fileToCoTests: new Map<string, Set<string>>(),
      latestCommitForFile: () => candidate
    };
    const testIndex = {
      byRowId: new Map<string, Set<string>>(),
      byPathKey: new Map<string, Set<string>>(),
      byStem: new Map<string, Set<string>>(),
      byToken: new Map<string, Set<string>>()
    };
    const { ledger, stats } = buildClosureLedger({ identity, inventory, requirements, gitIndex, testIndex });
    expect(stats.rows).toEqual({ total: 798, closed: 0, unresolved: 798 });
    expect(stats.children).toEqual({ total: 1152, closed: 0, unresolved: 1152 });
    expect(stats.obligations).toEqual({ total: 374, closed: 0, unresolved: 374 });
    expect(ledger.rows.every((r: { disposition: string; publicApi: string; implementationCommit: string; testIds: string[]; documentation: string[]; migration: string[] }) =>
      r.disposition === "unresolved" &&
      r.publicApi.length > 0 &&
      r.implementationCommit === candidate &&
      r.testIds.length > 0 &&
      new Set(r.testIds).size === r.testIds.length &&
      r.documentation.length > 0 &&
      r.migration.length > 0
    )).toBe(true);
    const naWithRationale = ledger.rows.filter((r: { original: { status: string }; applicabilityRationale?: string }) =>
      r.original.status === "na" && Boolean(r.applicabilityRationale?.trim())
    );
    expect(naWithRationale).toHaveLength(47);
  });

  it("writes, collects and strictly validates real candidate-scoped receipts and rejects software GPUs or tampered outputs", () => {
    const tempRoot = mkdtempSync(join(tmpdir(), "aura-closure-"));
    try {
      mkdirSync(join(tempRoot, "fixtures"), { recursive: true });
      writeFileSync(join(tempRoot, "fixtures/probe.json"), JSON.stringify({ probe: "r187" }) + "\n");
      const inventory = frozenInventory().slice(0, 2);
      const childScope = { id: childId, requirement: "Read the local position", requiredCells: [gl, gpu] };
      const scope = {
        rows: [
          { id: "R187-001", probe: "probe 1", requiredCells: [gl, gpu], children: [] },
          { id: "R187-002", probe: "probe 2", requiredCells: [gl, gpu], children: [childScope] }
        ],
        obligations: []
      };
      const baseMeta = {
        repoRoot: tempRoot,
        identity,
        testId: "tests/unit/parity/tsl.test.ts::roundtrip",
        command: ["pnpm", "exec", "playwright", "test"],
        input: "fixtures/probe.json",
        browser: "Chromium 144",
        driver: "Recorded driver",
        viewport: { width: 640, height: 360, dpr: 1 },
        quality: "auto",
        timestamp: "2026-12-15T00:00:00Z",
        assertions: [{ name: "silhouette-error-px", expected: 0, actual: 0.5, tolerance: 1 }]
      };

      // Reject software renderer on physical GPU cell before writing.
      expect(() => writeExecutionReceipt({
        ...baseMeta, requirementId: "R187-001", backend: "WebGPU", platform: "Windows", os: "Windows", gpu: "SwiftShader"
      })).toThrow(/software renderer/);

      // Reject failing assertions on passing receipts.
      expect(() => writeExecutionReceipt({
        ...baseMeta, requirementId: "R187-001", backend: "WebGL2", platform: "macOS", os: "macOS", gpu: "Apple M3",
        assertions: [{ name: "silhouette-error-px", expected: 0, actual: 2, tolerance: 1 }]
      })).toThrow(/passing assertions/);

      // Write valid receipts for both rows and the required child across both required cells.
      for (const reqId of ["R187-001", "R187-002", childId]) {
        for (const cell of [gl, gpu]) {
          writeExecutionReceipt({
            ...baseMeta,
            requirementId: reqId,
            backend: cell.backend,
            platform: cell.platform,
            os: cell.platform,
            gpu: cell.platform === "macOS" ? "Apple M3 Max" : "NVIDIA RTX 4090"
          });
        }
      }

      const collected = collectReceipts({ repoRoot: tempRoot, identity });
      expect(collected.rejected).toEqual([]);
      expect(collected.accepted).toHaveLength(6);

      const { ledger, stats } = buildClosureLedger({
        repoRoot: tempRoot,
        identity,
        inventory,
        requirements: scope,
        reviewRows: new Map([
          ["R187-001", { id: "R187-001", source_review: "partial", source_link: "" }],
          ["R187-002", { id: "R187-002", source_review: "full", source_link: "" }]
        ]),
        receiptsById: collected.byRequirementId,
        gitIndex: {
          fileToCommit: new Map(),
          fileToCoTests: new Map(),
          latestCommitForFile: () => candidate
        },
        testIndex: {
          byRowId: new Map(),
          byPathKey: new Map(),
          byStem: new Map(),
          byToken: new Map()
        }
      });

      expect(stats.rows).toEqual({ total: 2, closed: 2, unresolved: 0 });
      expect(stats.children).toEqual({ total: 1, closed: 1, unresolved: 0 });
      expect(ledger.rows[0]!.disposition).toBe("implemented-verified");
      expect(ledger.rows[1]!.disposition).toBe("existing-verified");
      expect(ledger.rows[1]!.children[0]!.disposition).toBe("existing-verified");

      const problems = validateCoverage({
        inventory,
        requirements: scope.rows,
        ledger,
        identity: { ...identity, strict: true },
        readArtifact: (p: string) => readFileSync(resolve(tempRoot, p))
      });
      expect(problems).toEqual([]);

      // Tampering with one raw output file must cause collectReceipts to reject that receipt.
      const firstReceiptPath = resolve(tempRoot, collected.accepted[0]!.artifact);
      const firstReceipt = JSON.parse(readFileSync(firstReceiptPath, "utf8"));
      writeFileSync(resolve(tempRoot, firstReceipt.output), "{\"tampered\":true}\n");
      const recollected = collectReceipts({ repoRoot: tempRoot, identity });
      expect(recollected.rejected).toHaveLength(1);
      expect(recollected.rejected[0]!.reason).toContain("output artifact hash mismatch");
    } finally {
      rmSync(tempRoot, { recursive: true, force: true });
    }
  });
});
