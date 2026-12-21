/**
 * llm-data.ts: check and repair chart data returned by a language model.
 *
 * Returns undefined for anything a card could not draw or that shows a figure the script never
 * says; the storyboard then builds the data from the narration instead.
 */
import type { OverlayDataPayload } from "../episode-document";
import { extractNormalizedNumbers, numberSupported } from "../qc/slop-lint";

type Raw = Record<string, unknown>;
const obj = (v: unknown): Raw | undefined => (v && typeof v === "object" && !Array.isArray(v) ? (v as Raw) : undefined);
const label = (v: unknown): string | undefined => (typeof v === "string" && v.trim() ? v.trim() : undefined);
const num = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const decimalsOf = (n: number): number => Math.min(3, (String(n).split(".")[1] ?? "").length);

export function sanitizeLlmData(raw: unknown, script: string): OverlayDataPayload | undefined {
  const d = obj(raw);
  if (!d) return undefined;
  const spoken = extractNormalizedNumbers(script, { words: true });
  const said = (text: string): boolean => extractNormalizedNumbers(text).every((n) => numberSupported(n, spoken));

  switch (d.type) {
    case "counter": {
      const to = num(d.to);
      if (to === undefined) return undefined;
      const from = num(d.from) ?? 0;
      const prefix = typeof d.prefix === "string" ? d.prefix : undefined;
      const suffix = typeof d.suffix === "string" ? d.suffix : undefined;
      const decimals = Math.max(decimalsOf(to), decimalsOf(from));
      if (!said(`${prefix ?? ""}${to}${suffix ?? ""}`) || (from !== 0 && !said(`${prefix ?? ""}${from}${suffix ?? ""}`))) return undefined;
      return { type: "counter", from, to, ...(prefix ? { prefix } : {}), ...(suffix ? { suffix } : {}), decimals };
    }
    case "compare": {
      const side = (v: unknown): { label: string; value?: string } | undefined => {
        const s = obj(v);
        const l = label(s?.label) ?? label(v);
        if (!l) return undefined;
        const value = label(s?.value);
        // The value slot is a big figure; a phrase there overflows its panel.
        return value && /\d/.test(value) && value.length <= 14 && said(value) ? { label: l, value } : { label: l };
      };
      const left = side(d.left);
      const right = side(d.right);
      return left && right && said(`${left.label} ${right.label}`) ? { type: "compare", left, right } : undefined;
    }
    case "graph": {
      const nodes = list(d.nodes).flatMap((n, i) => {
        const o = obj(n);
        const l = label(o?.label) ?? label(n);
        return l ? [{ id: label(o?.id) ?? `n${i + 1}`, label: l }] : [];
      });
      const idOf = (v: unknown): string | undefined => nodes.find((n) => n.id === v || n.label === v)?.id;
      const edges = list(d.edges).flatMap((e) => {
        const o = obj(e);
        const from = idOf(o ? o.from : list(e)[0]);
        const to = idOf(o ? o.to : list(e)[1]);
        return from && to && from !== to ? [{ from, to }] : [];
      });
      return nodes.length >= 2 && nodes.length <= 8 && new Set(nodes.map((n) => n.id)).size === nodes.length && edges.length > 0 && nodes.every((n) => said(n.label))
        ? { type: "graph", nodes, edges }
        : undefined;
    }
    case "events": {
      const events = list(d.events).flatMap((e) => {
        const o = obj(e);
        const at = label(o?.at) ?? (num(o?.at) !== undefined ? String(o!.at) : undefined);
        const l = label(o?.label);
        return at && l && said(at) && said(l) ? [{ at, label: l }] : [];
      });
      return events.length >= 2 && events.length === list(d.events).length ? { type: "events", events } : undefined;
    }
    case "layers": {
      const layers = list(d.layers).flatMap((x) => {
        const l = label(obj(x)?.label) ?? label(x);
        return l && said(l) ? [{ label: l }] : [];
      });
      return layers.length >= 2 ? { type: "layers", layers } : undefined;
    }
    case "lines": {
      const lines = list(d.lines).flatMap((x) => (label(x) && said(label(x)!) ? [label(x)!] : []));
      return lines.length > 0 ? { type: "lines", lines } : undefined;
    }
    case "series": {
      const labels = list(d.labels).map((x) => label(x) ?? (num(x) !== undefined ? String(x) : ""));
      const values = list(d.values).map(num);
      const ok = values.length >= 2 && labels.length === values.length && labels.every(Boolean) && values.every((v) => v !== undefined && said(String(v)));
      return ok ? { type: "series", labels, values: values as number[] } : undefined;
    }
    default:
      // Places come from the gazetteer: a model's coordinates are not trusted.
      return undefined;
  }
}
