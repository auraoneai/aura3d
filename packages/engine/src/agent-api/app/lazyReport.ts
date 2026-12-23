/**
 * `app.diagnostics()` report whose expensive sections are computed when they are first read.
 *
 * A report describes the moment it was taken, so a section that was not read yet is computed before anything can change
 * it: the app calls `settle()` ahead of the next frame, scene change, disposal and `diagnostics()` call. A caller that
 * polls only the plain fields would pay for that every frame, so after `UNREAD_LIMIT` settled reports in a row whose
 * sections nobody read, settling stops until a section is read again.
 */
const UNREAD_LIMIT = 4;

export interface LazyReports {
  /** Define `keys` on `report` as fields computed on first read. */
  define(report: object, keys: Readonly<Record<string, () => unknown>>): void;
  /** Compute the sections of the last report that are still unread. */
  settle(): void;
}

export function createLazyReports(): LazyReports {
  let pending: (() => void) | undefined;
  let unread = 0;
  let computing = 0;
  return {
    define(report, keys) {
      for (const [key, compute] of Object.entries(keys)) {
        const place = (value: unknown): void => {
          Object.defineProperty(report, key, { configurable: true, enumerable: true, writable: true, value });
        };
        Object.defineProperty(report, key, {
          configurable: true,
          enumerable: true,
          get() {
            unread = 0;
            computing += 1;
            let value: unknown;
            try { value = compute(); } finally { computing -= 1; }
            place(value);
            return value;
          },
          set: place
        });
      }
      // A section that reads `app.diagnostics()` itself must not settle the report it is part of.
      if (computing > 0) return;
      pending = () => {
        const before = unread;
        for (const key of Object.keys(keys)) void (report as Record<string, unknown>)[key];
        unread = before + 1;
        // Values are plain fields now, so a later read is invisible: watch the first one to know the caller uses them.
        for (const key of Object.keys(keys)) {
          const value = (report as Record<string, unknown>)[key];
          const restore = (next: unknown): void => { Object.defineProperty(report, key, { configurable: true, enumerable: true, writable: true, value: next }); };
          Object.defineProperty(report, key, { configurable: true, enumerable: true, get() { unread = 0; restore(value); return value; }, set: restore });
        }
      };
    },
    settle() {
      if (computing > 0) return;
      const run = pending;
      pending = undefined;
      if (run && unread < UNREAD_LIMIT) run();
    }
  };
}
