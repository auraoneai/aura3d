import { describe, expect, it } from "vitest";
import { portThreeModule } from "../../../packages/aura3d-cli/src/migrate-three/portModule";
import { emitPort, ports } from "../../../packages/aura3d-cli/src/migrate-three/ports.light";

describe("r187 light, fog and material constructor migration", () => {
  it.each(Object.keys(ports))("ports %s through the module writer exactly once", (name) => {
    const source = `import { ${name} as Item } from "three";\nexport const item = new Item();`;
    const result = portThreeModule(source);
    expect(result.rewrittenConstructs).toBe(1);
    expect(result.code).toContain(`import { ${ports[name]!.engineImport} } from "@aura3d/engine";`);
    expect(result.code).toContain(emitPort(name, ""));
    expect(portThreeModule(result.code).code).toBe(result.code);
  });

  it("preserves mixed source on mutation or unsupported material options", () => {
    for (const body of [
      "const item = new THREE.MeshPhongMaterial({ map: texture });",
      "const item = new THREE.DirectionalLight(); item.position.set(1, 2, 3);",
      "const item = new THREE.MeshBasicMaterial(); item.transparent = true;"
    ]) {
      const source = `import * as THREE from "three";\nconst fill = new THREE.AmbientLight();\n${body}`;
      const result = portThreeModule(source);
      expect(result.code).toBe(source);
      expect(result.rewrittenConstructs).toBe(0);
      expect(result.rows.some(row => row.mapping !== "exact")).toBe(true);
    }
  });

  it("preserves r187 defaults and falsey values rather than falling back to Aura presets", () => {
    expect(emitPort("DirectionalLight", "")).toBe('lights.directional({ color: "#ffffff", intensity: 1, position: [0, 1, 0], target: [0, 0, 0], shadow: false })');
    expect(emitPort("SpotLight", "0, 0, 0, Math.PI / 4, 0, 0")).toContain('color: "#000000", intensity: 0, distance: 0, angle: Math.PI / 4, penumbra: 0, decay: 0');
    expect(emitPort("Fog", "'#abc', undefined, 25")).toContain('color: "#aabbcc", near: 1, far: 25');
    expect(emitPort("FogExp2", "0xffaa, hazeDensity")).toContain('color: "#00ffaa", density: hazeDensity');
    expect(emitPort("MeshStandardMaterial", "")).toBe('material.pbr({ color: "#ffffff", roughness: 1 })');
  });

  it("preserves scalar controls, side, and explicit depth state", () => {
    expect(emitPort("MeshStandardMaterial", "{ side: THREE.DoubleSide, metalness: 0.72, roughness: 0 }")).toContain('side: "double", metallic: 0.72, roughness: 0');
    expect(emitPort("MeshPhysicalMaterial", "{ transmission: 0.7, ior: 1.45, transparent: true, depthWrite: false }")).toContain('depthWrite: false, color: "#ffffff", roughness: 1, alphaMode: "blend"');
    expect(emitPort("MeshPhongMaterial", "{ specular: 0xffeedd, shininess: 42, }")).toContain('specular: "#ffeedd", shininess: 42');
    expect(emitPort("MeshNormalMaterial", "{ wireframe: true, side: 1 }")).toContain('wireframe: true, side: "back"');
  });

  it("refuses unsupported shapes as a unit rather than erasing parameters", () => {
    for (const args of ["{color: 0x123456, map: tex}", "{ ...spec }", "{color: 0, color: 1}", "{[key]: 1}",
      "{opacity: 0.3}", "{metalness: 1.1}", "{roughness: NaN}", "{color: undefinedColor}", "{side: unknown}",
      "{roughness: 0.1, normalMap: load()}", "{transparent:true, alphaTest: 0.2}", "bad()"]) {
      expect(emitPort("MeshStandardMaterial", args), args).toBeNull();
    }
    expect(emitPort("MeshLambertMaterial", "{transparent: true}")).toBeNull();
    expect(emitPort("PointLight", "1, 3, 4, 5, 6")).toBeNull();
    expect(emitPort("Fog", "1, 2, 3); bad(")).toBeNull();
    expect(emitPort("SpotLight", "0, 1, 1, Math.PI / 0")).toBeNull();
    expect(emitPort("AmbientLight", "...colors")).toBeNull();
    expect(emitPort("MeshPhongMaterial", "{shininess: 0}")).toBeNull();
    expect(emitPort("MeshNormalMaterial", "{color:0xabc}")).toBeNull();
    expect(emitPort("toString", "")).toBeNull();
  });
});
