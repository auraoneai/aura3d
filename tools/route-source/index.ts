import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";

const SOURCE_FILE = /\.(?:html|[cm]?[jt]s|[jt]sx|json)$/i;
const DECLARATION_FILE = /\.d\.[cm]?ts$/i;
/** Build output, installs, retained results and the copied static tree: present on disk after a route's source is deleted. */
const DERIVED_DIRECTORIES = new Set([
  ".cache", ".git", ".vite", "build", "coverage", "dist", "node_modules", "playwright-report", "reports", "test-results"
]);

/**
 * True when an `apps/` or `examples/` directory still holds the route itself: a page, script or manifest outside build
 * output and its own `public/`. Deleting a route from git leaves ignored files behind (dist, source maps, installs, probe
 * screenshots), and a directory of those is not a route.
 */
export function hasRouteSource(directory: string): boolean {
  const visit = (current: string, top: boolean): boolean => existsSync(current) && readdirSync(current, { withFileTypes: true }).some((entry) =>
    entry.isDirectory()
      ? !DERIVED_DIRECTORIES.has(entry.name) && !(top && entry.name === "public") && visit(join(current, entry.name), false)
      : SOURCE_FILE.test(entry.name) && !DECLARATION_FILE.test(entry.name));
  return visit(directory, true);
}
