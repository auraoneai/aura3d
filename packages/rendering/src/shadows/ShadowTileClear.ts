import { DEFAULT_RENDER_STATE } from "../Material";
import type { RenderDevice, RenderShaderProgram } from "../RenderDevice";
import { VertexBuffer } from "../VertexBuffer";
import { VertexFormat } from "../VertexFormat";
import type { AtlasTile } from "./ShadowAtlas";

/** WebGPU attachment clears ignore scissor. Write far depth and its color mirror inside just the dirty tile. */
export class ShadowTileClear {
  private readonly vertices = new VertexBuffer(VertexFormat.P3, 3);
  private readonly shader: RenderShaderProgram;

  constructor(private readonly device: RenderDevice) {
    this.vertices.setAttribute(0, "position", [-1, -1, 1]);
    this.vertices.setAttribute(1, "position", [3, -1, 1]);
    this.vertices.setAttribute(2, "position", [-1, 3, 1]);
    this.shader = device.createShaderProgram({
      label: "shadow-tile-clear", marker: "shadow-tile-clear",
      vertex: "#version 300 es\n// shadow-tile-clear\nlayout(location=0) in vec3 a_position; void main(){gl_Position=vec4(a_position,1.0);}",
      fragment: "#version 300 es\n// shadow-tile-clear\nprecision highp float; out vec4 color; void main(){color=vec4(1.0);}",
      portableBindings: [],
      webgpu: {
        vertex: "// shadow-tile-clear\n/* @aura3d-bindings */\n@vertex fn vs_main(@location(0) pos: vec3f) -> @builtin(position) vec4f { return vec4f(pos,1.0); }",
        fragment: "// shadow-tile-clear\n/* @aura3d-bindings */\n@fragment fn fs_main() -> @location(0) vec4f { return vec4f(1.0); }"
      }
    });
  }

  execute(rect: AtlasTile["scissor"]): void {
    (this.device.drawChecked ?? this.device.draw).call(this.device, {
      label: "shadow-tile-clear", topology: "triangles", vertexCount: 3,
      vertexBuffer: this.vertices.upload(this.device), vertexFormat: this.vertices.format,
      shader: this.shader,
      renderState: { ...DEFAULT_RENDER_STATE, depthTest: true, depthCompare: "always", depthWrite: true, blend: false, cullMode: "none", scissor: rect }
    });
  }

  dispose(): void {
    this.shader.dispose();
    this.vertices.dispose();
  }
}
