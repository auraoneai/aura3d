type GeometryPort = { target: string; engineImport: string; engineImportFrom: string; note: string };
// Each slot is a supported constructor parameter. Keep computed expressions,
// unknown inputs and mutable buffer APIs on the diagnostic path.
// r positive dimension, n nonnegative dimension, s positive integer, d detail,
// a angle in radians, b boolean, p binding containing a profile or flat array.
const signatures: Record<string, string> = {
  BoxGeometry: "rrrsss",
  PlaneGeometry: "rrss",
  SphereGeometry: "rssaaaa",
  CylinderGeometry: "nnrssbaa",
  CapsuleGeometry: "rnsss",
  TorusGeometry: "rrssaaa",
  TorusKnotGeometry: "rrssss",
  LatheGeometry: "psaa",
  PolyhedronGeometry: "pprd",
  TetrahedronGeometry: "rd",
  OctahedronGeometry: "rd",
  IcosahedronGeometry: "rd",
  DodecahedronGeometry: "rd"
};

export const ports: Record<string, GeometryPort> = Object.fromEntries(Object.keys(signatures).map(name => {
  const method = name.charAt(0).toLowerCase() + name.slice(1, -"Geometry".length);
  return [name, {
    target: `importedGeometry.${method}`,
    engineImport: "importedGeometry",
    engineImportFrom: "@aura3d/engine/geometry-tools",
    note: "Fixed r187 vertex layout, normals, UVs, index order and material ranges for literal dimensions and integer segment counts. Pass the resulting spec to geometry.custom."
  }];
}));

export function emitPort(construct: string, args: string): string | null {
  if (!Object.hasOwn(signatures, construct)) return null;
  const signature = signatures[construct]!;
  const values = args.trim() ? args.split(",").map(v => v.trim()) : [];
  if (construct === "PolyhedronGeometry" && (values.length < 2 || values.slice(0, 2).includes("undefined"))) return null;
  if (values.length > signature.length) return null;
  for (const [index, value] of values.entries()) {
    if (value === "undefined") continue;
    const type = signature[index];
    if (type === "b") {
      if (value !== "true" && value !== "false") return null;
    } else if (type === "p") {
      if (!/^[a-zA-Z_$][\w$]*$/.test(value) || /^(?:null|true|false|NaN|Infinity)$/.test(value)) return null;
    } else {
      if (!/^[+-]?(?:(?:0|[1-9]\d*)(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(value)) return null;
      const number = Number(value);
      if (!Number.isFinite(Math.fround(number))) return null;
      if (type === "s" && (!Number.isSafeInteger(number) || number < 1)) return null;
      if (type === "d" && (!Number.isSafeInteger(number) || number < 0)) return null;
      if ((type === "r" && number <= 0) || (type === "n" && number < 0)) return null;
    }
  }
  if (construct === "CylinderGeometry" && Number(values[0]) === 0 && Number(values[1]) === 0) return null;
  return `${ports[construct]!.target}(${values.join(", ")})`;
}
