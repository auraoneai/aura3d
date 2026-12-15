import { viewClearShader } from "../shaders/viewClear";
import type { RenderDevice, UniformValue, ViewLoadOps } from "../RenderDevice";
import { ShaderModule } from "../ShaderModule";
import { VertexBuffer } from "../VertexBuffer";
import { VertexFormat } from "../VertexFormat";

/** Attachment clears ignore the scissor. A single unblended triangle can
 * instead replace only the selected aspects of the covered samples. */
export class ViewClear {
  private readonly vertices = new VertexBuffer(VertexFormat.P3, 3);
  private readonly shader = new ShaderModule(viewClearShader);

  constructor() {
    this.vertices.setAttribute(0, "position", [-1, -1, 0]);
    this.vertices.setAttribute(1, "position", [3, -1, 0]);
    this.vertices.setAttribute(2, "position", [-1, 3, 0]);
  }

  draw(device: RenderDevice, color: readonly [number, number, number, number], ops: ViewLoadOps, depth: boolean, stencil: boolean): void {
    const write = ops.color !== "load";
    const writeDepth = depth && ops.depth !== "load";
    const writeStencil = stencil && ops.stencil !== "load";
    if (!write && !writeDepth && !writeStencil) return;
    device.draw({
      label: "view-clear", topology: "triangles", vertexCount: 3,
      vertexFormat: this.vertices.format, vertexBuffer: this.vertices.upload(device),
      shader: this.shader.compile(device),
      uniforms: new Map<string, UniformValue>([["u_color", color], ["u_depth", device.getDepthConvention?.().clearValue ?? 1]]),
      renderState: {
        cullMode: "none", blend: false, colorWrite: [write, write, write, write],
        depthTest: writeDepth, depthCompare: "always", depthWrite: writeDepth,
        stencil: writeStencil ? { compare: "always", depthPass: "replace", reference: 0, writeMask: 255 } : null
      }
    });
  }

  dispose(): void {
    this.vertices.dispose();
    this.shader.dispose();
  }
}
