/**
 * `cone-radius` codemod (Aura3D 5.8.0).
 *
 * The built-in unit cone now has a base radius of 0.5, like the unit cylinder and sphere. Before 5.8.0 it was 1,
 * so a cone without `params.radius` was drawn twice as wide as its `size`. This codemod keeps the pre-5.8.0
 * width by passing `radius: 1` at every built-in cone that does not pass `params.radius` or `params.radiusBottom`.
 *
 *   primitives.cone({ name: "roof", size: [2, 3, 2] })
 *     → primitives.cone({ name: "roof", size: [2, 3, 2], params: { radius: 1 } })
 *   instances.cone({ transforms, params: { radialSegments: 7 } })
 *     → instances.cone({ transforms, params: { radius: 1, radialSegments: 7 } })
 *   mesh.addGeometry("cone")  /  instances.mesh("cone", material, n)
 *     → mesh.addGeometry({ primitive: "cone", params: { radius: 1 } })
 *
 * Cones whose options are not a plain object literal (a spread, an identifier, a factory chosen at run time such
 * as `kind === "cone" ? primitives.cone : primitives.box`) cannot be rewritten safely. They are reported with
 * `mapping: "none"`: add `params: { radius: 1 }` by hand, or leave the call alone if the narrower cone is intended.
 *
 * Every edit is a surgical splice on the source text; everything else keeps its formatting.
 */

import ts from "typescript";

export interface CodemodRow {
  readonly file: string;
  readonly line: number;
  readonly construct: string;
  readonly mapping: "exact" | "approximate" | "none";
  readonly target?: string;
  readonly note?: string;
}

interface Edit {
  readonly start: number;
  readonly end: number;
  readonly text: string;
}

const NOTE = "5.8.0: the unit cone is half as wide; radius 1 keeps the pre-5.8 width";
const MANUAL_NOTE = `${NOTE}. Add params: { radius: 1 } by hand, or leave it if the narrower cone is intended`;
const RADIUS_PROPS = new Set(["radius", "radiusBottom"]);
const CONE_NAMESPACES = new Set(["primitives", "instances"]);
const GEOMETRY_INPUT_METHODS = new Set(["addGeometry", "mesh"]);

function propName(prop: ts.ObjectLiteralElementLike): string | undefined {
  if (!ts.isPropertyAssignment(prop) && !ts.isShorthandPropertyAssignment(prop) && !ts.isMethodDeclaration(prop)) return undefined;
  const name = prop.name;
  if (ts.isIdentifier(name) || ts.isStringLiteral(name)) return name.text;
  return undefined;
}

function isStringLiteralOf(node: ts.Node | undefined, value: string): node is ts.StringLiteral | ts.NoSubstitutionTemplateLiteral {
  return !!node && (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) && node.text === value;
}

/** `primitives.cone` / `instances.cone`, as a property access expression. */
function isConeFactoryAccess(node: ts.Node): node is ts.PropertyAccessExpression {
  return (
    ts.isPropertyAccessExpression(node) &&
    node.name.text === "cone" &&
    ts.isIdentifier(node.expression) &&
    CONE_NAMESPACES.has(node.expression.text)
  );
}

export function createConeRadiusCodemod(): {
  readonly name: "cone-radius";
  readonly owner: "release-5.8";
  readonly description: string;
  transform(source: string, fileName: string): { readonly code: string; readonly rows: readonly CodemodRow[] };
} {
  return {
    name: "cone-radius",
    owner: "release-5.8",
    description:
      "5.8.0 unit cone is half as wide: add params.radius 1 to primitives.cone, instances.cone, addGeometry(\"cone\") and instances.mesh(\"cone\") calls that pass no radius, keeping the pre-5.8 width. Reports cones built through spreads or factory indirection.",
    transform(source: string, fileName: string) {
      const sf = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
      const edits: Edit[] = [];
      const rows: CodemodRow[] = [];
      const handledAccesses = new Set<ts.Node>();

      const lineOf = (pos: number): number => sf.getLineAndCharacterOfPosition(pos).line + 1;
      const row = (node: ts.Node, construct: string, mapping: CodemodRow["mapping"], note: string, target?: string): void => {
        rows.push({ file: fileName, line: lineOf(node.getStart(sf)), construct, mapping, ...(target ? { target } : {}), note });
      };

      /** Insert `radius: 1` as the first member of a `params` literal. */
      const insertRadiusIntoParams = (params: ts.ObjectLiteralExpression): void => {
        const open = params.getStart(sf) + 1;
        if (params.properties.length === 0) {
          edits.push({ start: open, end: params.getEnd() - 1, text: " radius: 1 " });
          return;
        }
        const next = source.charAt(open);
        edits.push({ start: open, end: open, text: /\s/.test(next) ? " radius: 1," : " radius: 1, " });
      };

      /** Add a `params: { radius: 1 }` member to an options literal. */
      const insertParamsIntoOptions = (options: ts.ObjectLiteralExpression): void => {
        if (options.properties.length === 0) {
          edits.push({ start: options.getStart(sf) + 1, end: options.getEnd() - 1, text: " params: { radius: 1 } " });
          return;
        }
        const last = options.properties[options.properties.length - 1]!;
        edits.push({ start: last.getEnd(), end: last.getEnd(), text: ", params: { radius: 1 }" });
      };

      /**
       * Apply the cone fix to an options object (`{ ...params }` or a `{ primitive: "cone", params }` geometry input).
       * A literal that cannot be analysed (spread, non-literal `params`) is reported instead of rewritten.
       */
      const fixOptionsLiteral = (options: ts.ObjectLiteralExpression, construct: string, anchor: ts.Node): void => {
        if (options.properties.some((p) => ts.isSpreadAssignment(p))) {
          row(anchor, construct, "none", MANUAL_NOTE);
          return;
        }
        const paramsProp = options.properties.find((p) => propName(p) === "params");
        if (!paramsProp) {
          insertParamsIntoOptions(options);
          row(anchor, construct, "exact", NOTE, "params.radius");
          return;
        }
        if (!ts.isPropertyAssignment(paramsProp) || !ts.isObjectLiteralExpression(paramsProp.initializer)) {
          row(anchor, construct, "none", MANUAL_NOTE);
          return;
        }
        const params = paramsProp.initializer;
        if (params.properties.some((p) => ts.isSpreadAssignment(p))) {
          row(anchor, construct, "none", MANUAL_NOTE);
          return;
        }
        if (params.properties.some((p) => { const n = propName(p); return n !== undefined && RADIUS_PROPS.has(n); })) return;
        insertRadiusIntoParams(params);
        row(anchor, construct, "exact", NOTE, "params.radius");
      };

      const fixConeFactoryCall = (call: ts.CallExpression, construct: string): void => {
        const options = call.arguments[0];
        if (!options) {
          // `primitives.cone()` — add the options argument.
          edits.push({ start: call.getEnd() - 1, end: call.getEnd() - 1, text: "{ params: { radius: 1 } }" });
          row(call, construct, "exact", NOTE, "params.radius");
          return;
        }
        if (!ts.isObjectLiteralExpression(options)) {
          row(call, construct, "none", MANUAL_NOTE);
          return;
        }
        fixOptionsLiteral(options, construct, call);
      };

      const fixGeometryInput = (call: ts.CallExpression, index: number, construct: string): void => {
        const input = call.arguments[index];
        if (isStringLiteralOf(input, "cone")) {
          edits.push({ start: input.getStart(sf), end: input.getEnd(), text: '{ primitive: "cone", params: { radius: 1 } }' });
          row(call, construct, "exact", NOTE, "{ primitive, params }");
          return;
        }
        if (input && ts.isObjectLiteralExpression(input)) {
          const primitive = input.properties.find((p) => propName(p) === "primitive");
          if (primitive && ts.isPropertyAssignment(primitive) && isStringLiteralOf(primitive.initializer, "cone")) {
            fixOptionsLiteral(input, construct, call);
          }
        }
      };

      const visit = (node: ts.Node): void => {
        if (ts.isCallExpression(node)) {
          const callee = node.expression;
          if (isConeFactoryAccess(callee)) {
            handledAccesses.add(callee);
            fixConeFactoryCall(node, `${(callee.expression as ts.Identifier).text}.cone`);
          } else if (ts.isPropertyAccessExpression(callee) && GEOMETRY_INPUT_METHODS.has(callee.name.text)) {
            // `mesh.addGeometry(geometry)` and `instances.mesh(geometry, material, count)`: the geometry is argument 0.
            const isInstancesMesh = callee.name.text === "mesh" && ts.isIdentifier(callee.expression) && callee.expression.text === "instances";
            if (callee.name.text === "addGeometry" || isInstancesMesh) {
              fixGeometryInput(node, 0, `${callee.name.text === "mesh" ? "instances.mesh" : "addGeometry"}("cone")`);
            }
          }
        } else if (isConeFactoryAccess(node) && !handledAccesses.has(node)) {
          // `primitives.cone` used as a value: a factory chosen at run time, a stored reference, a spread target.
          const parent = node.parent;
          const isCallee = ts.isCallExpression(parent) && parent.expression === node;
          if (!isCallee) {
            row(node, `${(node.expression as ts.Identifier).text}.cone (factory reference)`, "none", MANUAL_NOTE);
          }
        }
        ts.forEachChild(node, visit);
      };
      visit(sf);

      const code = [...edits]
        .sort((a, b) => b.start - a.start)
        .reduce((text, edit) => text.slice(0, edit.start) + edit.text + text.slice(edit.end), source);
      return { code, rows };
    }
  };
}
