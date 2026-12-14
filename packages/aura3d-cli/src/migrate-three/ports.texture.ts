import { supportsLoaderMember } from "./ports.load.js";

const usage = {
  TextureLoader: "Use texture.canvas({ canvas: result.image, colorSpace: 'linear' }) after decode for untagged data.",
  CubeTextureLoader: "Supply six URLs in px,nx,py,ny,pz,nz order. Use texture.cube({ faces: result.images }) after decode."
};
export const ports: Record<string, { target: string; engineImport: string; engineImportFrom: string; note: string }> = {};
for (const [name, detail] of Object.entries(usage)) {
  const engineImport = "Migrated" + name;
  const note = "Preserves immediate image acquisition, loadAsync and callbacks under Aura asset policy. " + detail +
    " Dispose the result after use. Port GPU texture operations and HTML element-specific reads separately.";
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

export function supportsTextureMember(name: string, member: string): boolean {
  return Object.hasOwn(usage, name) && supportsLoaderMember("AudioLoader", member);
}
