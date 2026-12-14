interface LoaderPort {
  target: string;
  engineImport: string;
  engineImportFrom: string;
  note: string;
}

const notes: Record<string, string> = {
  LoadingManager: "Preserves batch callbacks, abort, URL modification and handlers for the migrated loaders.",
  FileLoader: "Preserves text default, response type, callbacks, progress and loadAsync with Aura asset request policy.",
  ImageBitmapLoader: "Preserves native bitmap options, callbacks and loadAsync. The caller closes each bitmap. Aura image limits apply.",
  AudioLoader: "Preserves callback and promise AudioBuffer decoding. Supply loader.context when using a custom Web Audio context."
};

export const ports: Record<string, LoaderPort> = {};
for (const [name, note] of Object.entries(notes)) {
  const engineImport = "Migrated" + name;
  const row = { engineImport, engineImportFrom: "@aura3d/engine/assets", target: engineImport, note };
  ports[name] = row;
  // Keep calls on their original receiver so path, credentials, manager and decoder options survive.
  if (name !== "LoadingManager") ports[name + ".load"] = { ...row, target: engineImport + ".load" };
}

export function emitPort(construct: string, args: string): string | null {
  if (!Object.hasOwn(ports, construct)) return null;
  const { engineImport } = ports[construct]!;
  if (construct.endsWith(".load")) return args.trim() ? `new ${engineImport}().load(${args})` : null;
  if (construct !== "LoadingManager" && args.trim() && !/^[\w$]+(?:\.[\w$]+)*$/.test(args.trim())) return null;
  return `new ${engineImport}(${args})`;
}

const managerMembers = new Set([
  "itemStart", "itemEnd", "itemError", "onStart", "onLoad", "onProgress", "onError",
  "setURLModifier", "resolveURL", "getHandler", "addHandler", "removeHandler", "abort", "abortController"
]);
const loaderMembers = new Set([
  "manager", "path", "resourcePath", "crossOrigin", "withCredentials", "requestHeader", "priority", "cache",
  "load", "loadAsync", "abort", "setResourcePath", "setCrossOrigin", "setPath", "setPriority", "setCache",
  "setRequestHeader", "setWithCredentials"
]);

export function supportsLoaderMember(name: string, member: string): boolean {
  if (name === "LoadingManager") return managerMembers.has(member);
  if (!Object.hasOwn(notes, name)) return false;
  if (loaderMembers.has(member)) return true;
  if (name === "FileLoader") return ["responseType", "mimeType", "setResponseType", "setMimeType"].includes(member);
  return name === "ImageBitmapLoader" && ["isImageBitmapLoader", "setOptions", "options"].includes(member);
}
