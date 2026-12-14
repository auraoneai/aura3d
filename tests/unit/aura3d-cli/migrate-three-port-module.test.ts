import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import "../../../packages/aura3d-cli/src/commands/prd15/index";
import { cliCommandFor } from "../../../packages/aura3d-cli/src/contracts/commands";
import { portThreeModule } from "../../../packages/aura3d-cli/src/migrate-three/portModule";

describe("automatic migration", () => {
  it("backs up each changed source before writing, preserves the dry run and is idempotent", async () => {
    const cwd = mkdtempSync(join(tmpdir(), "migrate-three-"));
    const io = { cwd, stdout() {}, stderr() {} };
    const file = join(cwd, "sample.ts");
    const command = cliCommandFor("migrate three")!;
    const source = 'import { LineGeometry as Path } from "three/addons/lines/LineGeometry.js";\r\nexport const data = new Path().setPositions([0,1,2,-3,4,5]);\r\n';
    try {
      writeFileSync(file, source);
      await command.run(["*.ts"], io);
      expect(readdirSync(cwd)).toEqual(["sample.ts"]);
      expect(readFileSync(file, "utf8")).toBe(source);
      await command.run(["*.ts", "--write"], io);
      const output = readFileSync(file, "utf8");
      expect(output).toContain("lines.fat");
      const backup = readdirSync(cwd).find(f => f.endsWith(".three.bak"))!;
      expect(readFileSync(join(cwd, backup), "utf8")).toBe(source);
      await command.run(["*.ts", "--write"], io);
      expect(readFileSync(file, "utf8")).toBe(output);
      expect(readdirSync(cwd)).toHaveLength(2);
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  it.each([
    "new THREE.Line(new BufferGeometry().setFromPoints([new Vector3(1,2,3),new Vector3(4,5,6)]))",
    "new THREE.PolarGridHelper(1, 4, 4, 100000000)",
    "new THREE.AxesHelper(getSize())",
    "new THREE.AxesHelper(); item.setColors(1,2,3)",
    "new THREE.CameraHelper(camera)",
    "new THREE.BoxHelper(new THREE.Mesh(new THREE.BoxGeometry(), material))",
    "new THREE.DirectionalLightHelper(new THREE.DirectionalLight(getColor()))",
    "new THREE.SpotLightHelper(new THREE.SpotLight(0xff00ff,1,4,2))",
    "new THREE.PointLightHelper(light, .75)",
    "new THREE.AnimationMixer(actor); item.update(dt).stopAllAction()",
    "new THREE.TextureLoader(); item.setUnsupportedOption(1)",
    "new THREE.WebGLRenderTarget(32,32); item.dispose()",
    "new THREE.GridHelper(); item.position.set(2,3,4)",
    "new THREE.FileLoader(); const detached = item.load",
    'new THREE.Group(); import("three/addons/controls/OrbitControls.js")',
    "new THREE.LineGeometry().setPositions([0,0,0])",
    "new THREE.LineSegmentsGeometry().setPositions([0,0,0,1,1,1,2,2,2])",
    "new THREE.LineMaterial({ linewidth: 2, worldUnits: 1 })",
    "new THREE.PointsMaterial({ size: 0 })",
    "new THREE.SpriteMaterial({ map: myTexture })",
    "new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(1,2,3)]))",
    "new THREE.LineBasicMaterial({ color: compute() })",
    "new THREE.LineDashedMaterial({ gapSize: 0 })",
    "new THREE.Sprite(); item.center.set(1, 1)",
    "new THREE.PLYLoader(); item.setPropertyNameMapping({})",
    "new THREE.STLLoader(); item.unknown()"
  ])("keeps the entire module intact for %s", body => {
    const source = 'import * as THREE from "three";\nconst a = new THREE.Group();\nconst item = ' + body + ";";
    const result = portThreeModule(source);
    expect(result.code).toBe(source);
    expect(result.rewrittenConstructs).toBe(0);
    expect(result.rows.some(r => r.note.includes("Module unchanged"))).toBe(true);
  });
});
