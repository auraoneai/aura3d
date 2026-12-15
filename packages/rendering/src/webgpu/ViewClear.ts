import type { RenderDevice, UniformValue, ViewLoadOps } from "../RenderDevice";
import { ShaderModule } from "../ShaderModule";
import { VertexBuffer } from "../VertexBuffer";
import { VertexFormat } from "../VertexFormat";

/** Attachment clears ignore the scissor. A single unblended triangle can
 * instead replace only the selected aspects of the covered samples. */
export class ViewClear {
  private readonly vertices = new VertexBuffer(VertexFormat.P3, 3);
  private readonly shader = new ShaderModule({
    label: "view-clear", marker: "aura3d.view-clear",
    vertex: `#version 300 es
// aura3d.view-clear
in vec3 a_position;
uniform float u_depth;
void main(){gl_Position=vec4(a_position.xy,u_depth*2.0-1.0,1.0);}`,
    fragment: `#version 300 es
// aura3d.view-clear
precision highp float;
uniform vec4 u_color;
out vec4 o_color;
void main(){o_color=u_color;}`,
    portableBindings: [{ name: "u_color", kind: "vec4" }, { name: "u_depth", kind: "float" }],
    webgpu: {
      vertex: `/* @aura3d-bindings */
@vertex fn main(@location(0) p: vec3<f32>) -> @builtin(position) vec4<f32> {
  return vec4<f32>(p.xy, aura.u_depth, 1.0);
}`,
      fragment: `/* @aura3d-bindings */
@fragment fn main() -> @location(0) vec4<f32> { return aura.u_color; }`
    }
  });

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
