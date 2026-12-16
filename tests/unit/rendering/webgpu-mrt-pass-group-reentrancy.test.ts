import { describe, expect, it } from "vitest";
import { RenderDeviceError, type UniformValue } from "../../../packages/rendering/src/RenderDevice";
import { WebGPUDevice, type WebGPUDeviceLike } from "../../../packages/rendering/src/WebGPUDevice";
import { VertexFormat } from "../../../packages/rendering/src/VertexFormat";
import { GENERATED_PROGRAM_MARKER, generateProgramImpl } from "../../../packages/rendering/src/program/ProgramGenerator";
import { normalizeProgramFeatures } from "../../../packages/rendering/src/program/ProgramFeatures";
import type { QrFlags } from "../../../packages/rendering/src/contracts/core";

describe("WebGPUDevice submitMrtAware with open pass-group draw batch", () => {
  const flags: QrFlags = { values: {}, on: () => true };
  const identity = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

  async function createFixture(onQueueSubmit?: (labels: string[], submitIndex: number) => void) {
    const submittedBatches: string[][] = [];
    let submitCount = 0;

    const native = {
      queue: {
        submit(commands: readonly { readonly label?: string }[]) {
          submitCount += 1;
          const labels = commands.map((cmd) => cmd.label ?? "unnamed");
          submittedBatches.push(labels);
          onQueueSubmit?.(labels, submitCount);
        },
        onSubmittedWorkDone: async () => {},
        writeTexture() {},
        writeBuffer() {}
      },
      createBuffer: ({ label, size }: { readonly label?: string; readonly size: number }) => ({ label, size, destroy() {} }),
      createTexture: ({ label }: { readonly label?: string } = {}) => ({ label, createView: () => ({}), destroy() {} }),
      createShaderModule: () => ({}),
      createSampler: () => ({}),
      createRenderPipeline: () => ({ getBindGroupLayout: (index: number) => ({ index }) }),
      createBindGroup: (descriptor: unknown) => ({ descriptor }),
      createCommandEncoder: ({ label }: { readonly label?: string } = {}) => ({
        beginRenderPass: () => ({
          setPipeline() {},
          setBindGroup() {},
          setVertexBuffer() {},
          setIndexBuffer() {},
          setViewport() {},
          setScissorRect() {},
          draw() {},
          drawIndexed() {},
          end() {}
        }),
        copyTextureToTexture() {},
        finish: () => ({ label })
      }),
      destroy() {}
    };

    const device = await WebGPUDevice.create({
      adapter: { requestDevice: async () => native as unknown as WebGPUDeviceLike },
      nativeDrawBatching: true
    });
    const features = normalizeProgramFeatures({ lighting: "lit", maps: {}, extensions: [], environment: "none" });
    const generated = generateProgramImpl(features, { flags });
    const shader = device.createShaderProgram({
      label: "generated-pbr",
      marker: GENERATED_PROGRAM_MARKER,
      vertex: generated.vertex,
      fragment: generated.fragment,
      generatedProgram: generated.descriptor!
    });
    const vertices = device.createBuffer("vertex", 72);
    const frame = device.createBuffer("uniform", 304, new Float32Array(76));
    const uniforms = (): Map<string, UniformValue> => new Map<string, UniformValue>([
      ["u_modelMatrix", identity],
      ["u_normalMatrix", identity],
      ["u_baseColor", [0.4, 0.6, 0.3, 1]],
      ["u_metallic", 0],
      ["u_roughness", 0.9]
    ]);
    return { device, shader, vertices, frame, uniforms, submittedBatches };
  }

  it("flushes an open pass-group draw batch before an MRT submission without throwing WEBGPU_MRT_SUBMISSION_ACTIVE", async () => {
    const f = await createFixture();
    const shadowTarget = f.device.createRenderTarget({ width: 4, height: 4, format: "rgba16f", depth: false, label: "shadow" });
    const mrtTarget = f.device.createRenderTarget({
      width: 4,
      height: 4,
      depth: false,
      label: "gbuffer-mrt",
      colorAttachments: [{ format: "rgba16f" }, { format: "rgba8" }]
    });

    f.device.beginFrame(4, 4);
    f.device.beginPassGroupBatch();
    try {
      f.device.bindUniformBuffer(f.frame, 0);

      // Pass 1: draws into shadowTarget inside the pass-group batch; endDrawBatch() keeps #drawBatch open.
      f.device.setRenderTarget(shadowTarget);
      f.device.beginDrawBatch();
      f.device.draw({
        label: "batched-pass-draw",
        topology: "triangles",
        vertexBuffer: f.vertices,
        vertexFormat: VertexFormat.P3N3,
        vertexCount: 3,
        shader: f.shader,
        uniforms: f.uniforms()
      });
      f.device.endDrawBatch();
      expect(f.device.pendingBatchedDraws).toBe(1);
      expect(f.submittedBatches).toHaveLength(0);

      // Pass 2: an MRT submission (attachment clear on multi-color MRT target) while the draw batch is open.
      // Previously submitMrtAware set #mrtSubmissionActive = true before resourceInterop.submit(), causing
      // resourceInterop.beforeSubmit -> flushDrawBatch() -> submitMrtAware() to throw WEBGPU_MRT_SUBMISSION_ACTIVE.
      f.device.setRenderTarget(mrtTarget);
      expect(() => f.device.clearRenderTarget([0, 0, 0, 1], 1)).not.toThrow();
      expect(f.device.pendingBatchedDraws).toBe(0);

      // Queue order: the open draw batch was flushed strictly before the MRT attachment clear.
      const batchIndex = f.submittedBatches.findIndex((labels) => labels.includes("aura3d-draw-batch-encoder"));
      const mrtClearIndex = f.submittedBatches.findIndex((labels) => labels.includes("gbuffer-mrt-color-1-clear"));
      expect(batchIndex).toBeGreaterThanOrEqual(0);
      expect(mrtClearIndex).toBeGreaterThan(batchIndex);
    } finally {
      f.device.endPassGroupBatch();
      f.device.endFrame();
      f.device.dispose();
    }
  });

  it("still throws WEBGPU_MRT_SUBMISSION_ACTIVE on genuine nested MRT reentrancy during queue.submit", async () => {
    let deviceRef: WebGPUDevice | null = null;
    let reentrantError: unknown = null;
    let triggered = false;

    const f = await createFixture((labels) => {
      if (!triggered && labels.includes("gbuffer-mrt-color-1-clear") && deviceRef) {
        triggered = true;
        try {
          deviceRef.clearRenderTarget([0, 0, 0, 1], 1);
        } catch (error) {
          reentrantError = error;
        }
      }
    });
    deviceRef = f.device;

    const mrtTarget = f.device.createRenderTarget({
      width: 4,
      height: 4,
      depth: false,
      label: "gbuffer-mrt",
      colorAttachments: [{ format: "rgba16f" }, { format: "rgba8" }]
    });

    f.device.beginFrame(4, 4);
    try {
      f.device.setRenderTarget(mrtTarget);
      f.device.clearRenderTarget([0, 0, 0, 1], 1);
    } finally {
      f.device.endFrame();
      f.device.dispose();
    }

    expect(triggered).toBe(true);
    expect(reentrantError).toBeInstanceOf(RenderDeviceError);
    expect((reentrantError as RenderDeviceError).code).toBe("WEBGPU_MRT_SUBMISSION_ACTIVE");
  });
});
