/** Vite 8. Untyped, so a test can use it as the repository's Vite 7 and drive either with the same code. */
import * as vite8 from "vite";

export const build: unknown = vite8.build;
export const resolveConfig: unknown = vite8.resolveConfig;
