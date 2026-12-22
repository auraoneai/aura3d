import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";

const SCRIPT = resolve(import.meta.dirname, "../run-daytona-gpu-visual-check.sh");

function createMockDaytona(dir, { failExec = false, refuseDelete = false } = {}) {
  const statePath = join(dir, "state.json");
  writeFileSync(statePath, JSON.stringify({ sandboxes: [], failExec, refuseDelete }));
  const binPath = join(dir, "mock-daytona");
  writeFileSync(
    binPath,
    `#!/usr/bin/env python3
import json, sys
STATE = ${JSON.stringify(statePath)}
def load():
    with open(STATE) as f: return json.load(f)
def save(d):
    with open(STATE, "w") as f: json.dump(d, f)
args = sys.argv[1:]
st = load()
cmd = args[0]
if cmd == "request":
    if args[1] == "POST" and args[2] == "/sandbox":
        payload = json.loads(args[args.index("--json") + 1])
        sb = {"id": "sbx-aura3d-1", "state": "started", "labels": payload.get("labels", {})}
        st["sandboxes"].append(sb)
        save(st)
        print(json.dumps(sb))
        sys.exit(0)
    if args[1] == "GET" and args[2].startswith("/sandbox/"):
        sid = args[2].split("/")[-1]
        for sb in st["sandboxes"]:
            if sb["id"] == sid:
                print(json.dumps(sb))
                sys.exit(0)
        sys.exit(1)
if cmd == "delete":
    if st.get("refuseDelete"):
        sys.exit(1)
    st["sandboxes"] = [sb for sb in st["sandboxes"] if sb["id"] != args[1]]
    save(st)
    print(json.dumps({"deleted": args[1]}))
    sys.exit(0)
if cmd == "sandboxes":
    print(json.dumps({"items": st["sandboxes"], "nextCursor": None}))
    sys.exit(0)
if cmd == "usage":
    print(json.dumps({"regionUsage": []}))
    sys.exit(0)
if cmd == "env-exec":
    if st.get("failExec"):
        sys.exit(2)
    rest = args[1:]
    sid, out_path, mode = rest[2], rest[3], rest[4]
    with open(out_path, "w") as f:
        json.dump({"sandboxId": sid, "mode": mode, "passed": True}, f)
    print("MOCK_VISUAL_CHECK_OK")
    sys.exit(0)
sys.exit(2)
`,
  );
  chmodSync(binPath, 0o755);
  return { binPath, statePath };
}

test("aura3d run-daytona-gpu-visual-check.sh --dry-run builds Spot GPU and CPU payloads with ephemeral labels", () => {
  const gpu = spawnSync("bash", [SCRIPT, "--mode", "gpu", "--task-id", "a3d-gpu", "--dry-run"], {
    encoding: "utf8",
  });
  assert.equal(gpu.status, 0, gpu.stderr);
  const plan = JSON.parse(gpu.stdout);
  assert.equal(plan.mode, "gpu");
  assert.equal(plan.failClosedOnSoftwareRasterizer, true);
  assert.equal(plan.createPayload.target, "earth");
  assert.equal(plan.createPayload.snapshot, "daytona-gpu");
  assert.equal(plan.createPayload.ephemeral, true);
  assert.equal(plan.createPayload.spot, true);
  assert.ok(plan.createPayload.autoStopInterval <= 15);
  assert.equal(plan.createPayload.labels.project, "aura3d");
  assert.equal(plan.createPayload.labels.environment, "ephemeral");

  const cpu = spawnSync("bash", [SCRIPT, "--mode", "cpu-medium", "--dry-run"], {
    encoding: "utf8",
  });
  assert.equal(cpu.status, 0, cpu.stderr);
  const cpuPlan = JSON.parse(cpu.stdout);
  assert.equal(cpuPlan.createPayload.target, "us");
  assert.equal(cpuPlan.createPayload.snapshot, "daytona-medium");
  assert.equal(cpuPlan.createPayload.spot, undefined);
});

test("aura3d run-daytona-gpu-visual-check.sh deletes sandbox via EXIT trap on success and failure, and fails closed on remnants", () => {
  const dir = mkdtempSync(join(tmpdir(), "aura3d-daytona-test-"));
  try {
    // 1. Happy path -> 0 remnants
    const out1 = join(dir, "out1");
    const m1 = createMockDaytona(dir);
    const r1 = spawnSync("bash", [SCRIPT, "--out-dir", out1, "--task-id", "a3d-ok"], {
      encoding: "utf8",
      env: {
        ...process.env,
        DAYTONA_BIN: m1.binPath,
        DAYTONA_VERIFY_POLLS: "1",
        DAYTONA_VERIFY_SLEEP_SEC: "0",
        DAYTONA_DELETE_RETRY_SLEEP_SEC: "0",
      },
    });
    assert.equal(r1.status, 0, r1.stderr);
    assert.ok(existsSync(join(out1, "visual-check-probe.json")));
    assert.ok(existsSync(join(out1, "daytona-usage.json")));
    assert.equal(JSON.parse(readFileSync(join(out1, "zero-remnant-check.json"), "utf8")).remainingCount, 0);
    assert.equal(JSON.parse(readFileSync(m1.statePath, "utf8")).sandboxes.length, 0);

    // 2. Failure path -> trap still deletes sandbox
    const out2 = join(dir, "out2");
    const m2 = createMockDaytona(dir, { failExec: true });
    const r2 = spawnSync("bash", [SCRIPT, "--out-dir", out2, "--task-id", "a3d-fail"], {
      encoding: "utf8",
      env: {
        ...process.env,
        DAYTONA_BIN: m2.binPath,
        DAYTONA_VERIFY_POLLS: "1",
        DAYTONA_VERIFY_SLEEP_SEC: "0",
        DAYTONA_DELETE_RETRY_SLEEP_SEC: "0",
      },
    });
    assert.notEqual(r2.status, 0);
    assert.equal(JSON.parse(readFileSync(m2.statePath, "utf8")).sandboxes.length, 0);

    // 3. Remnant survives delete -> fails closed non-zero
    const out3 = join(dir, "out3");
    const m3 = createMockDaytona(dir, { refuseDelete: true });
    const r3 = spawnSync("bash", [SCRIPT, "--out-dir", out3, "--task-id", "a3d-rem"], {
      encoding: "utf8",
      env: {
        ...process.env,
        DAYTONA_BIN: m3.binPath,
        DAYTONA_VERIFY_POLLS: "1",
        DAYTONA_VERIFY_SLEEP_SEC: "0",
        DAYTONA_DELETE_RETRY_SLEEP_SEC: "0",
      },
    });
    assert.notEqual(r3.status, 0);
    assert.match(r3.stderr, /Zero-remnant verification FAILED/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
