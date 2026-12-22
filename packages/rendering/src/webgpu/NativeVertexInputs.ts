import { isCustomAttributeSemantic, VertexAttribute, type VertexFormat } from "../VertexFormat";

/** Extract the selected entry's direct parameters and input structs, excluding output locations. */
export function nativeVertexInputs(source: string, entry: string): ReadonlyMap<string, number> {
  const inputs = new Map<string, number>();
  if (!/^[A-Za-z_]\w*$/.test(entry)) return inputs;
  const clean = source.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, "");
  const parameters = new RegExp(`\\bfn\\s+${entry}\\s*\\(((?:[^()]|\\([^()]*\\))*)\\)`).exec(clean)?.[1];
  if (!parameters) return inputs;
  function read(fields: string): void {
    for (const match of fields.matchAll(/@location\s*\(\s*(\d+)[ui]?\s*\)\s*(\w+)\s*:/g)) {
      inputs.set(match[2]!, Number(match[1]));
    }
  }
  read(parameters);
  const types = new Set([...parameters.matchAll(/:\s*(\w+)/g)].map(match => match[1]));
  for (const struct of clean.matchAll(/\bstruct\s+(\w+)\s*\{([^}]*)\}/g)) {
    if (types.has(struct[1])) read(struct[2]!);
  }
  return inputs;
}

/** Authored WGSL may move a named input to make room for skinning or matrix columns.
 * Preserve explicit location-only bindings for twins that rename their inputs. */
export function nativePipelineAttributes(format: VertexFormat, inputs: ReadonlyMap<string, number>, instanceLocations: readonly (number | undefined)[] = []): readonly VertexAttribute[] {
  if (!inputs.size || (!instanceLocations.length && !format.attributes.some(a => isCustomAttributeSemantic(a.semantic)
    // A twin that keeps the attribute's name may still place it elsewhere than its semantic's default location.
    || (inputs.get(a.shaderName) ?? a.shaderLocation) !== a.shaderLocation))) return format.attributes;
  const live = new Set(inputs.values());
  const named = new Set(format.attributes.map(a => inputs.get(a.shaderName) ?? inputs.get(a.semantic)));
  for (const location of instanceLocations) named.add(location);
  const attributes: VertexAttribute[] = [];
  for (const attr of format.attributes) {
    const location = inputs.get(attr.shaderName) ?? inputs.get(attr.semantic);
    if (location === undefined) {
      if (!live.has(attr.shaderLocation) || named.has(attr.shaderLocation)) continue;
      attributes.push(attr);
    } else {
      attributes.push(location === attr.shaderLocation ? attr : new VertexAttribute({ ...attr, shaderLocation: location }));
    }
  }
  return attributes;
}
