type Port = { target: string; engineImport: string; engineImportFrom?: string; note: string };
const scene = (type: string, note: string): Port => ({
  target: "Migration" + type, engineImport: "Migration" + type, engineImportFrom: "@aura3d/engine/scene", note
});
const controls = (type: string, note: string): Port => ({
  target: type, engineImport: type, engineImportFrom: "@aura3d/engine/controls", note
});

export const ports: Record<string, Port> = {
  PerspectiveCamera: scene("PerspectiveCamera", "Native camera with degree FOV, explicit aspect, film shift, view offset and mutable position. Keep aspect synchronized on resize."),
  OrthographicCamera: scene("OrthographicCamera", "Preserves all six asymmetric bounds, zoom and view tiles. Render at the authored aspect."),
  StereoCamera: scene("StereoCamera", "Off-axis eye pair with eyeSep, aspect and per-eye layers. Use a symmetric main lens and native per-eye matrices."),
  ArrayCamera: scene("ArrayCamera", "Keeps camera identities and pixel rectangles. Supply views() to the native multiview renderer."),
  Layers: scene("Layers", "Preserves signed and unsigned 32-bit mask operations for channels 0 through 31."),
  Object3D: scene("Object3D", "Native transform parent with mutable position and scale, children and layer masks. Use native transform APIs for rotation."),
  Group: scene("Group", "Native graph group with inherited transforms. Add native scene nodes, not high-level node builders."),
  GridHelper: { target: "helpers.grid", engineImport: "helpers", note: "Static XZ segments with even and odd division counts, center and grid colors." },
  Box3Helper: { target: "helpers.box3", engineImport: "helpers", note: "Static nonempty Box3 snapshot. Rebuild the node after changing the box." },
  OrbitControls: controls("OrbitControls", "Attached orbit, target, distance and timed auto-rotation. Use Aura bindings for DOM gestures and set component values on target."),
  MapControls: controls("MapControls", "Attached map orbit, ground-plane pan and timed auto-rotation. DOM tuning uses Aura controls options."),
  TrackballControls: controls("TrackballControls", "Attached trackball, camera-relative up, distance limits and reset. Use Aura input tuning for custom gestures.")
};

// Limit the port to pure argument forms. The codemod handles all other
// expressions as source-preserving diagnostics rather than silently dropping args.
const reference = /^(?!undefined$|null$|NaN$|Infinity$|true$|false$)[$a-zA-Z_][\w$]*(?:\.[$a-zA-Z_][\w$]*)*$/;
const decimal = /^-?(?:0|[1-9]\d*)(?:\.\d*)?(?:[Ee][+-]?\d+)?$|^-?\.\d+(?:[Ee][+-]?\d+)?$/;
const color = (text: string | undefined, fallback: string): string | null => {
  if (!text || text === "undefined") return JSON.stringify(fallback);
  if (/^0x[\da-f]{1,6}$/i.test(text)) return JSON.stringify("#" + text.slice(2).padStart(6, "0"));
  return /^(?:"#([a-f\d]{6})"|'#([a-f\d]{6})')$/i.test(text) ? text : null;
};

function cameraPort(name: string, params: string[]): string | null {
  const perspective = name === "PerspectiveCamera";
  const defaults = perspective ? [50, 1, 0.1, 2000] : [-1, 1, 1, -1, 0.1, 2000];
  if (params.length > defaults.length) return null;
  const values: (number | undefined)[] = [...defaults];
  for (const [i, arg] of params.entries()) {
    if (arg === "undefined") continue;
    if (decimal.test(arg) && Number.isFinite(Number(arg))) values[i] = Number(arg);
    else if (reference.test(arg) || (i === 1 && perspective && /^innerWidth\s*\/\s*innerHeight$/.test(arg))) values[i] = undefined;
    else return null;
  }
  const near = values.at(-2), far = values.at(-1);
  if (near !== undefined && far !== undefined && far <= near) return null;
  if (perspective) {
    if ((values[0] !== undefined && !(values[0] > 0 && values[0] < 180)) ||
        (values[1] !== undefined && values[1] <= 0) || (near !== undefined && near <= 0)) return null;
  } else if ((values[0] !== undefined && values[0] === values[1]) || (values[2] !== undefined && values[2] === values[3])) return null;
  return `new Migration${name}(${params.join(", ")})`;
}

export function emitPort(construct: string, args: string): string | null {
  if (!Object.hasOwn(ports, construct)) return null;
  const raw = args.trim();
  if (construct === "ArrayCamera") {
    if (!raw || reference.test(raw)) return `new MigrationArrayCamera(${raw})`;
    if (!raw.startsWith("[") || !raw.endsWith("]")) return null;
    const entries = raw.slice(1, -1).trim();
    return !entries || entries.split(",").every((value) => reference.test(value.trim())) ? `new MigrationArrayCamera(${raw})` : null;
  }
  const params = raw ? raw.split(",").map((arg) => arg.trim()) : [];
  if (params.some((arg) => !arg)) return null;
  switch (construct) {
    case "PerspectiveCamera":
    case "OrthographicCamera":
      return cameraPort(construct, params);
    case "OrbitControls":
    case "MapControls":
    case "TrackballControls": {
      const [camera, dom] = params;
      if (!camera || !reference.test(camera) || params.length > 2) return null;
      const options = ["minDistance: 0", "maxDistance: Infinity", "minPolar: 0", "maxPolar: Math.PI", "minZoom: 0", "maxZoom: Infinity"];
      if (dom && dom !== "null" && dom !== "undefined") {
        if (!reference.test(dom)) return null;
        options.push("element: " + dom);
      }
      if (construct === "TrackballControls") options.push("enableDamping: true", "dampingFactor: 0.2", "zoomSpeed: 1.2", "restoreAuthoredUp: true");
      if (construct === "OrbitControls") options.push('panMode: "screen"', 'mouseButtons: { middle: "dolly" }');
      if (construct === "MapControls") options.push('touches: { two: "dolly-rotate" }');
      return `new ${construct}(${camera}, { ${options.join(", ")} })`;
    }
    case "GridHelper": {
      const [size = "10", divisions = "10", center, grid] = params.map((arg) => arg === "undefined" ? undefined : arg);
      const a = color(center, "#444444"), b = color(grid, "#888888");
      if (params.length > 4 || !a || !b || !decimal.test(size) || !Number.isFinite(Number(size)) || Number(size) <= 0 ||
          !decimal.test(divisions) || !Number.isInteger(Number(divisions)) || Number(divisions) < 1 || Number(divisions) > 65535) return null;
      return `helpers.grid({ size: ${size}, divisions: ${divisions}, colorCenterLine: ${a}, colorGrid: ${b} })`;
    }
    case "Box3Helper": {
      const [box, tint] = params;
      const c = color(tint, "#ffff00");
      if (!box || !/^[$a-zA-Z_][\w$]*$/.test(box) || !reference.test(box) || params.length > 2 || !c) return null;
      const tuple = (key: string) => `[${box}.${key}.x, ${box}.${key}.y, ${box}.${key}.z]`;
      return `helpers.box3({ min: ${tuple("min")}, max: ${tuple("max")}, color: ${c} })`;
    }
    default: return raw ? null : `new Migration${construct}()`;
  }
}
