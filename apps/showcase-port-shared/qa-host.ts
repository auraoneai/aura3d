/**
 * QA hosts distinguish a stopped game from one that has never mounted.
 * On ordinary routes the engine owns the page marker and clears it on
 * release. It also restores any surviving publisher after this callback.
 */
export function publishQaHostStopped(params: URLSearchParams): void {
  if (params.get("qa") === "1") document.body.dataset.aura3dReady = "false";
}
