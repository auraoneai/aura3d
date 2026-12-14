import { describe, expect, it } from "vitest";
import { portThreeModule } from "../../../packages/aura3d-cli/src/migrate-three/portModule";
import { emitPort } from "../../../packages/aura3d-cli/src/migrate-three/ports.targets";
import { defineRenderTarget } from "../../../packages/engine/src/public/renderTarget";
import { MockRenderDevice } from "../../../packages/rendering/src/RenderDevice";

describe("render target constructor migrations", () => {
  it("ports all five constructors once and leaves incompatible uses untouched", () => {
    const source = `import * as THREE from "three";
const buffer = new THREE.WebGLRenderTarget(17, 9);
const cube = new THREE.WebGLCubeRenderTarget(16);
const array = new THREE.WebGLArrayRenderTarget(6, 8, 3);
const volume = new THREE.WebGL3DRenderTarget(8, 9, 3, { depthBuffer: false });
const probe = new THREE.CubeCamera(1, 30, new THREE.WebGLCubeRenderTarget(64));`;
    const result = portThreeModule(source);
    expect(result.rewrittenConstructs).toBe(5);
    expect(result.code).toContain('import { defineRenderTarget } from "@aura3d/engine/renderer"');
    expect(result.code).toContain('import { cameras } from "@aura3d/engine"');
    expect(result.code).not.toContain("THREE.");
    expect(portThreeModule(result.code).code).toBe(result.code);
    for (const use of ["buffer.texture", "volume.setSize(8, 9, 4)", "probe.update(renderer, scene)"]) {
      const unsafe = source + "\n" + use + ";";
      expect(portThreeModule(unsafe).code).toBe(unsafe);
    }
  });

  it("preserves per-dimension defaults", () => {
    expect(emitPort("WebGLRenderTarget", "8")).toContain('width: 8, height: 1, dimension: "2d"');
    expect(emitPort("WebGLCubeRenderTarget", "8")).toContain('width: 8, height: 8, dimension: "cube"');
    expect(emitPort("WebGLArrayRenderTarget", "8, 4")).toContain('dimension: "2d-array", layers: 1');
    expect(emitPort("WebGL3DRenderTarget", "8, 4, 3, { depthBuffer: false }")).toContain('dimension: "3d", layers: 3');
  });

  it("declines depth volume targets, invalid sizes and unsupported options", () => {
    for (const args of ["", "8, 4, 3", "8, 4, 3, { depthBuffer: true }"]) {
      expect(emitPort("WebGL3DRenderTarget", args)).toBeNull();
    }
    for (const args of ["0", "-1", "2.5", "getSize()", "9007199254740992", "4, 5, { samples: 4 }", "4, 5, { depthBuffer: false, count: 2 }"]) {
      expect(emitPort("WebGLRenderTarget", args)).toBeNull();
    }
  });

  it("only folds a private cube target with ordered positive clip planes", () => {
    expect(emitPort("CubeCamera", ".5, 80, new THREE.WebGLCubeRenderTarget(64)")).toBe("cameras.cube({ near: 0.5, far: 80, resolution: 64 })");
    for (const args of ["1, 20, shared", "1, 1, new WebGLCubeRenderTarget(4)", "0, 8, new WebGLCubeRenderTarget(4)", "1, 20, new WebGLCubeRenderTarget(4, options)"]) {
      expect(emitPort("CubeCamera", args)).toBeNull();
    }
  });

  it("snapshots descriptors before mount and allocates independently disposable targets", () => {
    const input = { width: 12, height: 7, colorAttachments: [{ format: "rgba8" as const }] };
    const definition = defineRenderTarget(input);
    input.width = 1;
    input.colorAttachments.push({ format: "rgba8" });
    const device = new MockRenderDevice();
    try {
      const first = definition.allocate({ device });
      const second = definition.allocate({ device });
      first.dispose();
      expect(second.width).toBe(12);
      expect(second.colorTextures ?? [second.colorTexture]).toHaveLength(1);
      expect(second.colorTexture.disposed).toBe(false);
      second.dispose();
    } finally {
      device.dispose();
    }
  });
});
