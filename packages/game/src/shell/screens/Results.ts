/**
 * Results screen (§7.2 `ResultsSpec`): labelled stat fields, optional
 * localStorage best with "new best" flag, action buttons → retry|title|next.
 */
import type { HudDocument } from "../../hud/dom.js";
import { createMenu, type MenuHandle } from "./menu.js";

/** One row of the results screen: which value to show, its label, and how to format it (default: rounded to two decimals). */
export interface ResultsFieldSpec {
  readonly id: string;
  readonly label: string;
  readonly format?: (v: number) => string;
}

/** What the results screen shows: its rows, an optional best-score rule and its buttons. */
export interface ResultsSpec {
  /** The rows to show, in order. A field with no value in the results is skipped. */
  readonly fields: readonly ResultsFieldSpec[];
  /**
   * Track a personal best: `key` is the field id to compare and `compare` says whether higher (`"max"`) or lower
   * (`"min"`) is better. Needs storage.
   */
  readonly best?: { readonly key: string; readonly compare: "max" | "min" };
  /** Buttons to offer, in order. Default `["retry", "title"]`. */
  readonly actions?: readonly ("retry" | "title" | "next")[];
  /** Heading of the screen. Default "Results". */
  readonly title?: string;
}

const ACTION_LABEL: Record<string, string> = { retry: "Retry", title: "Title", next: "Next" };

/**
 * An end-of-run screen: one row per field, then the action buttons. `setResults(values)` fills the rows (fields
 * with no value are skipped), saves a new best when `spec.best` and `storage` are set, and returns true when this
 * run is a new best. Created hidden and unattached, like every menu.
 * @example
 * ```ts
 * import { createResultsMenu, type HudDocument } from "@aura3d/engine/game";
 *
 * const results = createResultsMenu(document as unknown as HudDocument, {
 *   spec: { fields: [{ id: "score", label: "Score" }, { id: "time", label: "Time", format: (v) => `${v.toFixed(1)} s` }], best: { key: "score", compare: "max" } },
 *   storage: localStorage, bestKey: "a3g:arena:best:v1",
 *   onAction: (action) => console.log(action) // "retry" or "title"
 * });
 * document.body.appendChild(results.el as unknown as HTMLElement);
 * const newBest = results.setResults({ score: 1200, time: 42.25 });
 * results.show();
 * console.log(newBest);
 * ```
 */
export function createResultsMenu(
  doc: HudDocument,
  opts: {
    spec: ResultsSpec;
    storage?: { getItem(k: string): string | null; setItem(k: string, v: string): void };
    bestKey?: string; // defaults `a3g:<spec-name>:best:v1` — caller passes gameId-scoped key
    onAction: (action: "retry" | "title" | "next") => void;
  }
): MenuHandle & { setResults(values: Readonly<Record<string, number>>): boolean } {
  const host = doc.createElement("ul");
  host.className = "a3g-results";
  let newBest = false;
  const bestKey = opts.bestKey ?? "a3g:game:best:v1";

  const menu = createMenu(doc, {
    id: "results",
    title: opts.spec.title ?? "Results",
    items: (opts.spec.actions ?? ["retry", "title"]).map((a) => ({
      id: a,
      label: ACTION_LABEL[a] ?? a,
      run: () => opts.onAction(a)
    }))
  });
  const panel = menu.el.children[0];
  const itemsList = Array.from(panel.children).find((c) => String(c.className).includes("a3g-menu-items"));
  if (itemsList) panel.removeChild(itemsList);
  panel.appendChild(host);
  if (itemsList) panel.appendChild(itemsList);

  return Object.assign(menu, {
    setResults(values: Readonly<Record<string, number>>) {
      while (host.children.length) host.removeChild(host.children[host.children.length - 1]);
      for (const f of opts.spec.fields) {
        const v = values[f.id];
        if (v === undefined) continue;
        const li = doc.createElement("li");
        li.className = "a3g-results-row";
        li.dataset.fieldId = f.id;
        const label = doc.createElement("span");
        label.className = "a3g-results-label";
        label.textContent = f.label;
        const val = doc.createElement("span");
        val.className = "a3g-results-value";
        val.textContent = f.format ? f.format(v) : String(Math.round(v * 100) / 100);
        li.appendChild(label);
        li.appendChild(val);
        host.appendChild(li);
      }
      newBest = false;
      const best = opts.spec.best;
      if (best && opts.storage) {
        const v = values[best.key];
        if (v !== undefined) {
          let raw: string | null = null;
          try { raw = opts.storage.getItem(bestKey); } catch { /* private mode */ }
          const prev = raw === null || raw.trim() === "" ? NaN : Number(raw);
          const better = !Number.isFinite(prev) || (best.compare === "max" ? v > prev : v < prev);
          if (better) {
            newBest = true;
            try { opts.storage.setItem(bestKey, String(v)); } catch { /* private mode */ }
            const flag = doc.createElement("li");
            flag.className = "a3g-results-best";
            flag.textContent = "New best!";
            host.appendChild(flag);
          }
        }
      }
      return newBest;
    }
  });
}
