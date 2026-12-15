import { describe, expect, it } from "vitest";
import { portThreeModule } from "../../../packages/aura3d-cli/src/migrate-three/portModule";
import { emitPort } from "../../../packages/aura3d-cli/src/migrate-three/ports.special";
import { classicToonMaterial } from "../../../packages/engine/src/agent-api/nodes/material.classic";

describe("special material and SH probe migration", () => {
  it.each([
    ["LightProbe", "probe.sh, 2"],
    ["LightProbe", "new THREE.SphericalHarmonics3().fromArray([0,1,2])"],
    ["ShadowMaterial", ""],
    ["ShadowMaterial", "{ depthWrite:false }"],
    ["MeshDepthMaterial", "{ depthPacking:3201 }"],
    ["MeshDepthMaterial", "{ displacementMap: tex }"],
    ["MeshDistanceMaterial", ""],
    ["MeshToonMaterial", "{ gradientMap: tex }"],
    ["MeshToonMaterial", "{ opacity:0.4 }"],
    ["MeshToonMaterial", "{ color: 1, color: 2 }"],
    ["MeshToonMaterial", "{ ...opts }"]
  ])("preserves unsupported %s(%s)", (name, args) => {
    expect(emitPort(name, args)).toBeNull();
    const source = `import * as THREE from "three"; export const item = new THREE.${name}(${args});`;
    expect(portThreeModule(source).code).toBe(source);
  });

  it.each([
    ["MeshToonMaterial", "{color:0x0088ff}", "material"],
    ["MeshDepthMaterial", "{depthPacking:3200}", "material"],
    ["ShadowMaterial", "{fog:false, depthWrite:false}", "material"],
    ["LightProbe", `new THREE.SphericalHarmonics3().fromArray([${Array(27).fill(-0.5)}]), 2`, "lights"]
  ])("rewrites %s once with a public import", (name, args, binding) => {
    const source = `import * as THREE from "three"; export const item = new THREE.${name}(${args});`;
    const result = portThreeModule(source);
    expect(result.rewrittenConstructs).toBe(1);
    expect(result.code).toContain(`import { ${binding} } from "@aura3d/engine"`);
    expect(result.code).toContain(emitPort(name, args));
    expect(portThreeModule(result.code).code).toBe(result.code);
  });

  it("selects projected depth for basic packing", () => {
    const code = emitPort("MeshDepthMaterial", "{ depthPacking:3200, side:1 }");
    expect(code).toContain("material.custom(");
    expect(code).toContain('"side":"back"');
    expect(code).toContain("clipZW = gl_Position.zw");
    expect(code).toContain("1.0 - zw.x / zw.y");
  });

  it("builds the smooth Lambert-normalized threshold in both shader languages", () => {
    const spec = classicToonMaterial({toonCurve: "softThreshold"}).custom!;
    for (const shader of [spec.glsl, spec.wgsl!]) {
      expect(shader.fragment).toContain("0.5 * fwidth(x)");
      expect(shader.fragment).toContain("mix(0.7, 1.0, smoothstep(0.7 - width, 0.7 + width, x))");
      expect(shader.fragment).toContain("(clDirectDiffuse + clIndirect) * 0.31830989");
      expect(shader.fragment).not.toContain("clToonBand");
    }
    expect(spec.uniforms).not.toHaveProperty("clToonSteps");
    expect(classicToonMaterial({steps: 5}).custom!.uniforms?.clToonSteps).toMatchObject({ value: 5 });
    expect(() => classicToonMaterial({toonCurve: "softThreshold", steps: 4})).toThrow(/without steps/);
  });
});
