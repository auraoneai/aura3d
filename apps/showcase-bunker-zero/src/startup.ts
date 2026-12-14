interface BunkerStartup {
  readonly mount: () => Promise<void>;
  readonly prepare: (signal: AbortSignal) => void | Promise<void>;
  readonly present: () => Promise<void>;
}

export async function waitForBunkerStartup(startup: BunkerStartup, timeoutMs = 360_000): Promise<void> {
  const controller = new AbortController();
  let phase = "mounting the renderer";
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      const error = new Error(`Timed out while ${phase}.`);
      controller.abort(error);
      reject(error);
    }, timeoutMs);
  });
  try {
    await Promise.race([startup.mount(), deadline]);
    phase = "preparing the boot floor";
    await Promise.race([startup.prepare(controller.signal), deadline]);
    phase = "waiting for the first drawn frame";
    await Promise.race([startup.present(), deadline]);
  } finally {
    clearTimeout(timer);
  }
}
