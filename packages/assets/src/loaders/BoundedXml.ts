export interface XmlNode { name: string; attrs: Record<string, string>; children: XmlNode[]; text: string }
function xmlDecode(text: string): string {
  return text.replace(/&([^;]*);|&/g, (_match, entity: string | undefined) => {
    const known: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
    if (entity && Object.hasOwn(known, entity)) return known[entity]!;
    if (entity && /^#(?:[0-9]+|x[0-9a-f]+)$/i.test(entity)) {
      const code = entity[1]?.toLowerCase() === "x" ? parseInt(entity.slice(2), 16) : parseInt(entity.slice(1), 10);
      if (code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff)) return String.fromCodePoint(code);
    }
    throw new Error("LEGACY_XML: invalid or undeclared entity");
  });
}
export function parseBoundedXml(input: string, bound: { maxNodes: number; maxDepth: number }, checkAbort?: () => void): XmlNode {
  const stack: XmlNode[] = []; let root: XmlNode | undefined, pos = 0, count = 0;
  while (pos < input.length) {
    checkAbort?.();
    const next = input.indexOf("<", pos); const end = next < 0 ? input.length : next;
    const text = input.slice(pos, end);
    if (stack.length) stack[stack.length - 1]!.text += xmlDecode(text); else if (text.trim()) throw new Error("LEGACY_XML: text outside root");
    pos = end; if (pos === input.length) break;
    if (input.startsWith("<!--", pos)) { const close = input.indexOf("-->", pos + 4); if (close < 0) throw new Error("LEGACY_XML: unterminated comment"); pos = close + 3; continue; }
    if (input.startsWith("<?", pos)) { const close = input.indexOf("?>", pos + 2); if (close < 0) throw new Error("LEGACY_XML: unterminated instruction"); pos = close + 2; continue; }
    if (input.startsWith("<!", pos)) throw new Error("LEGACY_XML: DTD, entities and declarations are unsupported");
    pos++; const closing = input[pos] === "/"; if (closing) pos++;
    const match = /^[A-Za-z_][\w.:-]*/.exec(input.slice(pos)); if (!match) throw new Error("LEGACY_XML: invalid element");
    const name = match[0]; pos += name.length;
    if (closing) {
      while (/\s/.test(input[pos] ?? "")) pos++;
      if (input[pos++] !== ">" || stack.pop()?.name !== name) throw new Error("LEGACY_XML: mismatched closing tag");
      continue;
    }
    const node: XmlNode = { name, attrs: Object.create(null) as Record<string, string>, children: [], text: "" };
    let closed = false, ended = false, attributeCount = 0;
    while (pos < input.length) {
      const before = pos; while (/\s/.test(input[pos] ?? "")) pos++;
      if (input.startsWith("/>", pos)) { pos += 2; closed = true; ended = true; break; }
      if (input[pos] === ">") { pos++; ended = true; break; }
      if (before === pos) throw new Error("LEGACY_XML: missing attribute whitespace");
      if (++attributeCount > 128) throw new RangeError("LEGACY_XML_LIMIT: too many attributes");
      const attribute = /^[A-Za-z_][\w.:-]*/.exec(input.slice(pos))?.[0];
      if (!attribute || Object.hasOwn(node.attrs, attribute)) throw new Error("LEGACY_XML: invalid or duplicate attribute");
      pos += attribute.length; while (/\s/.test(input[pos] ?? "")) pos++;
      if (input[pos++] !== "=") throw new Error("LEGACY_XML: missing attribute equals");
      while (/\s/.test(input[pos] ?? "")) pos++; const quote = input[pos++];
      if (quote !== '"' && quote !== "'") throw new Error("LEGACY_XML: unquoted attribute");
      const close = input.indexOf(quote, pos); if (close < 0 || input.slice(pos, close).includes("<")) throw new Error("LEGACY_XML: invalid attribute");
      node.attrs[attribute] = xmlDecode(input.slice(pos, close)); pos = close + 1;
    }
    if (!ended) throw new Error("LEGACY_XML: unfinished tag");
    if (++count > bound.maxNodes) throw new RangeError("LEGACY_XML_LIMIT: too many elements");
    if (stack.length) stack[stack.length - 1]!.children.push(node); else if (root) throw new Error("LEGACY_XML: multiple roots"); else root = node;
    if (!closed) { stack.push(node); if (stack.length > bound.maxDepth) throw new RangeError("LEGACY_XML_LIMIT: nesting too deep"); }
  }
  if (!root || stack.length) throw new Error("LEGACY_XML: incomplete document");
  return root;
}
