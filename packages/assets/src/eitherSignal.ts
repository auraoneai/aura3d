// A leaf module: app startup merges its lifetime signal with a caller's without loading the asset pipeline.
/**
 * One signal that aborts as soon as either of two does, with that signal's reason. With one signal it returns that
 * signal; with none, `undefined`. Uses `AbortSignal.any` where the browser has it.
 *
 * @example
 * import { eitherSignal } from "@aura3d/assets/request-policy";
 *
 * const page = new AbortController();
 * const signal = eitherSignal(page.signal, AbortSignal.timeout(10_000));
 * const response = await fetch("/models/robot.glb", { signal });
 */
export function eitherSignal(first?: AbortSignal, second?: AbortSignal): AbortSignal | undefined {
  if (!first) return second;
  if (!second || second === first) return first;
  if (typeof AbortSignal.any === "function") return AbortSignal.any([first, second]);
  const controller = new AbortController();
  for (const source of [first, second]) {
    const cancel = (): void => controller.abort(source.reason);
    if (source.aborted) cancel();
    // The merged signal removes both listeners when it aborts.
    else source.addEventListener("abort", cancel, { once: true, signal: controller.signal });
  }
  return controller.signal;
}
