import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";

const rootManifest = JSON.parse(readFileSync("package.json", "utf8"));
const script = "marketing/scripts/check-version.mjs";

function checkShowcaseRenderer(pin: string) {
  const root = mkdtempSync(join(tmpdir(), "aura3d-marketing-version-"));
  try {
    for (const path of [script, "marketing/package.json", "marketing/index.html", "apps/showcase-index/index.html"]) {
      const destination = join(root, path);
      mkdirSync(dirname(destination), { recursive: true });
      copyFileSync(path, destination);
    }
    writeFileSync(join(root, "package.json"), JSON.stringify({
      version: rootManifest.version,
      devDependencies: { "@aura3d/showcase-engine": pin }
    }));
    return spawnSync(process.execPath, [join(root, script)], { encoding: "utf8" });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

describe("marketing version check", () => {
  it("accepts an exact showcase renderer pin older than the release target", () => {
    const result = checkShowcaseRenderer("npm:@aura3d/engine@5.8.1");
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("PASS  showcase renderer release: npm:@aura3d/engine@5.8.1");
  });

  it.each(["npm:@aura3d/engine@999.0.0", "npm:@aura3d/engine@latest"])("rejects invalid showcase renderer pin %s", (pin) => {
    const result = checkShowcaseRenderer(pin);
    expect(result.status).toBe(1);
    expect(result.stdout).toContain(`FAIL  showcase renderer release: ${pin}`);
  });
});
