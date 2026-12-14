export type BunkerStartupPhase = "mount" | "prepare" | "present" | "ready" | "error";

export interface BunkerStartupState {
  readonly phase: BunkerStartupPhase;
  readonly phaseLabel: string;
  readonly startedAt: number;
  readonly updatedAt: number;
  readonly error: string | null;
}

interface BunkerStartupHost {
  __bzStartup?: BunkerStartupState;
}

interface BunkerStartup {
  readonly mount: () => Promise<void>;
  readonly prepare: (signal: AbortSignal) => void | Promise<void>;
  readonly present: () => Promise<void>;
  readonly target?: BunkerStartupHost;
}

export async function waitForBunkerStartup(startup: BunkerStartup, timeoutMs = 360_000): Promise<void> {
  const host: BunkerStartupHost = startup.target ?? (globalThis as BunkerStartupHost);
  const startedAt = Date.now();
  const controller = new AbortController();
  let phaseLabel = "mounting the renderer";
  const publish = (phase: BunkerStartupPhase, label: string, error: string | null = null): void => {
    phaseLabel = label;
    host.__bzStartup = { phase, phaseLabel: label, startedAt, updatedAt: Date.now(), error };
  };
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      const error = new Error(`Timed out while ${phaseLabel}.`);
      controller.abort(error);
      reject(error);
    }, timeoutMs);
  });
  publish("mount", "mounting the renderer");
  try {
    await Promise.race([startup.mount(), deadline]);
    publish("prepare", "preparing the boot floor");
    await Promise.race([startup.prepare(controller.signal), deadline]);
    publish("present", "waiting for the first drawn frame");
    await Promise.race([startup.present(), deadline]);
    publish("ready", "ready");
  } catch (err: unknown) {
    publish("error", phaseLabel, err instanceof Error ? err.message : String(err));
    throw err;
  } finally {
    clearTimeout(timer);
  }
}
