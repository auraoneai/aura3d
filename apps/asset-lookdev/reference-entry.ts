import type { Plugin } from "vite";

// Preserve capture.mjs's query contract without linking the reference
// renderer (or its tool-only dependencies) into the public viewer.
export function selectEntry(html: string, originalUrl: string): string {
  const url = new URL(originalUrl, "http://localhost");
  if (url.searchParams.get("engine") !== "three") return html;
  return html.replace('src="/apps/asset-lookdev/src/main.ts"', 'src="/apps/asset-lookdev/src/reference.ts"');
}

export const referenceEntry: Plugin = {
  name: "lookdev-reference-entry",
  apply: "serve",
  transformIndexHtml: {
    order: "pre",
    handler: (html, context) => selectEntry(html, context.originalUrl ?? context.path)
  }
};
