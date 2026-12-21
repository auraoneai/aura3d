/** Contract every formats-verify case module implements. */
export interface FormatsVerifyMounted {
  /** The mounted app (an `AuraApp`, or a worker renderer handle for worker cases). */
  readonly app: unknown;
  /** JSON-serialisable evidence for `window.__diag()`. */
  readonly diag?: () => unknown;
  /** When present, `data-aura3d-ready` is set only after this resolves (e.g. a worker's first presented frame). */
  readonly ready?: Promise<void>;
}
export type FormatsVerifyBackend = "webgl2" | "webgpu";
export type FormatsVerifyMount = (canvas: HTMLCanvasElement, backend: FormatsVerifyBackend, q: URLSearchParams) => Promise<FormatsVerifyMounted>;

/** Same-origin fixture URL served from `fixtures/formats/` by the route's Vite config. */
export function fixtureUrl(path: string): string {
  return new URL(`./fixtures/${path}`, location.href).href;
}
