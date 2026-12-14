import { supportsLoaderMember } from "./ports.load.js";

const notes = {
  PLYLoader: "Preserves vertex attribute reads, point clouds and indexed triangles/quads. Use parsePLY for face properties, larger polygons or custom mappings.",
  STLLoader: "Preserves facet positions, stored normals, ASCII groups and binary Magics colors."
};
export const ports: Record<string, { target: string; engineImport: string; engineImportFrom: string; note: string }> = {};
for (const [name, detail] of Object.entries(notes)) {
  const engineImport = "Migrated" + name;
  const note = detail + " The callback receives a read-only geometry view. Use its native mesh for Aura rendering. Port BufferGeometry mutations separately.";
  const row = { target: engineImport, engineImport, engineImportFrom: "@aura3d/engine/assets", note };
  ports[name] = row;
  ports[name + ".load"] = { ...row, target: engineImport + ".load" };
}

export function emitPort(construct: string, args: string): string | null {
  if (!Object.hasOwn(ports, construct)) return null;
  const { engineImport } = ports[construct]!;
  if (construct.endsWith(".load")) return args.trim() ? `new ${engineImport}().load(${args})` : null;
  if (args.trim() && !/^[a-zA-Z_$][\w$]*(?:\.[a-zA-Z_$][\w$]*)*$/.test(args.trim())) return null;
  return `new ${engineImport}(${args})`;
}

export function supportsFormatMember(name: string, member: string): boolean {
  return Object.hasOwn(notes, name) && (member === "parse" ||
    (supportsLoaderMember("AudioLoader", member) && member !== "context"));
}
