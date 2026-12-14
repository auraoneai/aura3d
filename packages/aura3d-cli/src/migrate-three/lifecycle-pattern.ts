import ts from "typescript";

export const lifecyclePattern = (text: string) =>
  ts.createSourceFile("pattern.ts", text, ts.ScriptTarget.Latest, true).statements;

export function matchLifecyclePattern(node: ts.Node, pattern: ts.Node, bindings: Map<string, string>): boolean {
  if (ts.isIdentifier(pattern) && pattern.text.startsWith("$")) {
    const name = pattern.text.replace(/^\$(?:number|string)_/, "$");
    if (pattern.text.startsWith("$number_") ? !ts.isNumericLiteral(node) :
        pattern.text.startsWith("$string_") ? !ts.isStringLiteral(node) : !ts.isIdentifier(node)) return false;
    const value = (node as ts.Identifier | ts.NumericLiteral | ts.StringLiteral).text;
    if (bindings.has(name)) return bindings.get(name) === value;
    bindings.set(name, value);
    return true;
  }
  if (node.kind !== pattern.kind) return false;
  if (ts.isStringLiteral(node) && ts.isStringLiteral(pattern)) return node.text === pattern.text;
  const actual = node.getChildren(), expected = pattern.getChildren();
  return expected.length ? expected.length === actual.length &&
    expected.every((child, i) => matchLifecyclePattern(actual[i]!, child, bindings)) :
    !actual.length && node.getText() === pattern.getText();
}
