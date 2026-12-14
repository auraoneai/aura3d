const dimensions = {
  WebGLRenderTarget: "2d",
  WebGLCubeRenderTarget: "cube",
  WebGL3DRenderTarget: "3d",
  WebGLArrayRenderTarget: "2d-array"
} as const;

export const ports: Record<string, { target: string; engineImport: string; engineImportFrom?: string; note: string }> = {
  CubeCamera: {
    target: "cameras.cube", engineImport: "cameras",
    note: "Use positive near/far planes and an inline default WebGLCubeRenderTarget(size). Add the node to the scene for automatic capture. Port shared targets and explicit update calls separately."
  }
};
for (const [name, dimension] of Object.entries(dimensions)) {
  ports[name] = {
    target: "defineRenderTarget", engineImport: "defineRenderTarget", engineImportFrom: "@aura3d/engine/renderer",
    note: `Defines a single-sample RGBA8 ${dimension} target with literal dimensions. ` +
      (dimension === "3d" ? "Volumes require { depthBuffer: false }. " : "Only depthBuffer may be customized. ") +
      "Call definition.allocate(renderer) before rendering, sample target.colorTexture and dispose the allocated target."
  };
}

function cubeCamera(args: string): string | null {
  // A shared target has observable identity and cannot be replaced with a
  // scene-managed capture. Fold only anonymous, default cube targets.
  const match = /^\s*(\d*\.?\d+)\s*,\s*(\d*\.?\d+)\s*,\s*new\s+(?:THREE\.)?WebGLCubeRenderTarget\(\s*([1-9]\d*)\s*\)\s*$/.exec(args);
  if (!match) return null;
  const near = Number(match[1]), far = Number(match[2]), resolution = Number(match[3]);
  if (!(near > 0 && far > near && Number.isFinite(far) && Number.isSafeInteger(resolution))) return null;
  return `cameras.cube({ near: ${near}, far: ${far}, resolution: ${resolution} })`;
}

export function emitPort(construct: string, args: string): string | null {
  if (construct === "CubeCamera") return cubeCamera(args);
  if (!Object.hasOwn(dimensions, construct)) return null;
  const dimension = dimensions[construct as keyof typeof dimensions];
  const count = dimension === "cube" ? 1 : dimension === "2d" ? 2 : 3;
  const values = args.trim() ? args.split(",").map(value => value.trim()) : [];
  let depth = true;
  if (values.length === count + 1) {
    const options = /^\{\s*depthBuffer\s*:\s*(true|false)\s*\}$/.exec(values.pop()!);
    if (!options) return null;
    depth = options[1] === "true";
  }
  if (dimension === "3d" && depth) return null;
  if (values.length > count || values.some(v => !/^[1-9]\d*$/.test(v) || !Number.isSafeInteger(Number(v)))) return null;
  const [width = "1", height = dimension === "cube" ? width : "1", layers = "1"] = values;
  const slices = count === 3 ? `, layers: ${layers}` : "";
  return `defineRenderTarget({ width: ${width}, height: ${height}, dimension: "${dimension}"${slices}, format: "rgba8", depth: ${depth}${depth ? ', depthFormat: "depth24"' : ""}, stencil: false, sampleCount: 1, mipLevelCount: 1 })`;
}
