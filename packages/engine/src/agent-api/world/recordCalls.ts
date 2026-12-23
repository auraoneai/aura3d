/**
 * World builders keep their simulation (trample, mow, paint, ruts) in a page-side record that game code drives through the
 * builder's handle. A worker app draws from its own copy of the record, so its page mirror listens here and replays the
 * calls there. Without a listener a call costs one size check.
 */
export type WorldRecordCallListener = (id: string, method: string, args: readonly unknown[]) => void;
const listeners = new Set<WorldRecordCallListener>();

export function onWorldRecordCall(listener: WorldRecordCallListener): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function noteWorldRecordCall(id: string, method: string, args: readonly unknown[]): void {
  if (listeners.size === 0) return;
  for (const listener of [...listeners]) listener(id, method, args);
}

/** `handle` with the named methods reported to the listeners after they ran. */
export function reportedHandle<T extends object>(id: string, handle: T, methods: readonly (keyof T & string)[]): T {
  for (const method of methods) {
    const run = handle[method] as unknown as (...args: unknown[]) => unknown;
    (handle as Record<string, unknown>)[method] = (...args: unknown[]) => {
      const result = run.apply(handle, args);
      noteWorldRecordCall(id, method, args);
      return result;
    };
  }
  return handle;
}
