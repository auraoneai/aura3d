/**
 * Universal (Browser + Node) env-driven Sentry telemetry client for Aura3D (`SENTRY_DSN`, Task C7).
 *
 * PURITY & ZERO-OVERHEAD GUARANTEES:
 * - Zero `node:*` imports (passes `browser-entry-purity` cleanly).
 * - Zero top-level side effects (`sideEffects: false` compliant).
 * - When `SENTRY_DSN` is unset/empty, returns an inert no-op client with zero
 *   network requests, zero event listeners, and zero timers.
 */

export const AURA3D_SENTRY_SDK_NAME = "aura3d.sentry.envelope";
export const AURA3D_SENTRY_SDK_VERSION = "1.0.0";
const SENSITIVE_HEADER_RE =
  /^(?:authorization|cookie|set-cookie|x-api-key|x-prism-key|x-sentry-auth|proxy-authorization)$/i;

export interface AuraSentryEnv {
  readonly [key: string]: string | undefined;
  readonly SENTRY_DSN?: string;
  readonly SENTRY_ENVIRONMENT?: string;
  readonly SENTRY_RELEASE?: string;
  readonly SENTRY_TRACES_SAMPLE_RATE?: string;
  readonly NODE_ENV?: string;
}

export interface ParsedAuraSentryDsn {
  readonly dsn: string;
  readonly origin: string;
  readonly publicKey: string;
  readonly projectId: string;
  readonly envelopeUrl: string;
}

export interface AuraSentryCaptureContext {
  readonly tags?: Readonly<Record<string, string>>;
  readonly extra?: Readonly<Record<string, unknown>>;
  readonly level?: "fatal" | "error" | "warning" | "info";
  readonly request?: {
    readonly method?: string;
    readonly url?: string;
    readonly headers?: Readonly<Record<string, unknown>>;
  };
}

export interface AuraSentryOptions {
  readonly dsn?: string;
  readonly environment?: string;
  readonly release?: string;
  readonly tracesSampleRate?: number;
  readonly env?: AuraSentryEnv;
  readonly fetchImpl?: typeof fetch;
  /** Opt-in: attach browser `error` & `unhandledrejection` listeners when enabled. */
  readonly attachGlobalHandlers?: boolean;
}

export interface AuraSentryClient {
  readonly enabled: boolean;
  readonly dsn: ParsedAuraSentryDsn | null;
  readonly environment: string;
  readonly release?: string;
  captureException(error: unknown, context?: AuraSentryCaptureContext): string | null;
  captureMessage(message: string, context?: AuraSentryCaptureContext): string | null;
  flush(timeoutMs?: number): Promise<boolean>;
  dispose(): void;
}

function readProcessEnv(): AuraSentryEnv {
  const g = globalThis as { process?: { env?: AuraSentryEnv } };
  return g.process?.env ?? {};
}

export function parseAuraSentryDsn(rawDsn?: string): ParsedAuraSentryDsn | null {
  const trimmed = rawDsn?.trim();
  if (!trimmed) return null;
  try {
    const url = new URL(trimmed);
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    const publicKey = decodeURIComponent(url.username || "").trim();
    if (!publicKey) return null;
    const segments = url.pathname.split("/").filter(Boolean);
    const projectId = segments.pop();
    if (!projectId || !/^\d+$/.test(projectId)) return null;
    const pathPrefix = segments.length > 0 ? `/${segments.join("/")}` : "";
    const origin = `${url.protocol}//${url.host}`;
    return {
      dsn: trimmed,
      origin,
      publicKey,
      projectId,
      envelopeUrl: `${origin}${pathPrefix}/api/${projectId}/envelope/`,
    };
  } catch {
    return null;
  }
}

export function buildAuraSentryAuthHeader(parsed: ParsedAuraSentryDsn): string {
  return `Sentry sentry_version=7, sentry_key=${parsed.publicKey}, sentry_client=${AURA3D_SENTRY_SDK_NAME}/${AURA3D_SENTRY_SDK_VERSION}`;
}

function generateEventId(): string {
  if (typeof globalThis.crypto?.randomUUID === "function") {
    return globalThis.crypto.randomUUID().replaceAll("-", "");
  }
  const bytes = new Uint8Array(16);
  if (typeof globalThis.crypto?.getRandomValues === "function") {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  let hex = "";
  for (let i = 0; i < bytes.length; i += 1) {
    hex += bytes[i]!.toString(16).padStart(2, "0");
  }
  return hex;
}

function stripUrlQuery(rawUrl?: string): string | undefined {
  if (!rawUrl) return undefined;
  const idx = rawUrl.indexOf("?");
  return idx === -1 ? rawUrl : rawUrl.slice(0, idx);
}

function scrubHeaders(headers?: Readonly<Record<string, unknown>>): Record<string, string> | undefined {
  if (!headers) return undefined;
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(headers)) {
    if (SENSITIVE_HEADER_RE.test(k)) {
      out[k.toLowerCase()] = "[Filtered]";
      continue;
    }
    if (typeof v === "string") out[k.toLowerCase()] = v;
    else if (Array.isArray(v)) out[k.toLowerCase()] = v.map(String).join(", ");
  }
  return out;
}

function detectPlatform(): "javascript" | "node" {
  return typeof globalThis.window !== "undefined" ? "javascript" : "node";
}

function formatEnvelope(
  eventId: string,
  parsed: ParsedAuraSentryDsn,
  eventPayload: Record<string, unknown>,
): string {
  const envelopeHeader = JSON.stringify({
    event_id: eventId,
    sent_at: new Date().toISOString(),
    dsn: parsed.dsn,
    sdk: { name: AURA3D_SENTRY_SDK_NAME, version: AURA3D_SENTRY_SDK_VERSION },
  });
  const itemHeader = JSON.stringify({ type: "event" });
  return `${envelopeHeader}\n${itemHeader}\n${JSON.stringify(eventPayload)}\n`;
}

export function createAuraSentryClient(options: AuraSentryOptions = {}): AuraSentryClient {
  const env = options.env ?? readProcessEnv();
  const parsed = parseAuraSentryDsn(options.dsn ?? env.SENTRY_DSN);
  const environment =
    options.environment?.trim() ||
    env.SENTRY_ENVIRONMENT?.trim() ||
    env.NODE_ENV?.trim() ||
    "production";
  const release = options.release?.trim() || env.SENTRY_RELEASE?.trim() || undefined;

  if (!parsed) {
    return {
      enabled: false,
      dsn: null,
      environment,
      ...(release ? { release } : {}),
      captureException: () => null,
      captureMessage: () => null,
      flush: async () => true,
      dispose: () => {},
    };
  }

  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const pending = new Set<Promise<void>>();
  const platform = detectPlatform();
  const authHeader = buildAuraSentryAuthHeader(parsed);

  const enqueue = (eventId: string, eventPayload: Record<string, unknown>): void => {
    if (typeof fetchImpl !== "function") return;
    const task = (async () => {
      try {
        await fetchImpl(parsed.envelopeUrl, {
          method: "POST",
          headers: {
            "Content-Type": "application/x-sentry-envelope",
            "X-Sentry-Auth": authHeader,
          },
          body: formatEnvelope(eventId, parsed, eventPayload),
          ...(platform === "javascript" ? { keepalive: true } : {}),
        });
      } catch {
        // Telemetry must never disrupt rendering or CLI execution.
      }
    })();
    pending.add(task);
    void task.finally(() => pending.delete(task));
  };

  const captureException = (error: unknown, context: AuraSentryCaptureContext = {}): string => {
    const err = error instanceof Error ? error : new Error(String(error));
    const eventId = generateEventId();
    const payload: Record<string, unknown> = {
      event_id: eventId,
      timestamp: Math.floor(Date.now() / 1000),
      platform,
      level: context.level ?? "error",
      environment,
      ...(release ? { release } : {}),
      sdk: { name: AURA3D_SENTRY_SDK_NAME, version: AURA3D_SENTRY_SDK_VERSION },
      exception: {
        values: [
          {
            type: err.name || "Error",
            value: err.message || "Unhandled Aura3D error",
          },
        ],
      },
      tags: {
        engine: "aura3d",
        ...(context.tags ?? {}),
      },
      ...(context.extra ? { extra: context.extra } : {}),
      ...(context.request
        ? {
            request: {
              ...(context.request.method ? { method: context.request.method } : {}),
              ...(context.request.url ? { url: stripUrlQuery(context.request.url) } : {}),
              ...(context.request.headers ? { headers: scrubHeaders(context.request.headers) } : {}),
            },
          }
        : {}),
    };
    enqueue(eventId, payload);
    return eventId;
  };

  const captureMessage = (message: string, context: AuraSentryCaptureContext = {}): string => {
    const eventId = generateEventId();
    const payload: Record<string, unknown> = {
      event_id: eventId,
      timestamp: Math.floor(Date.now() / 1000),
      platform,
      level: context.level ?? "info",
      environment,
      ...(release ? { release } : {}),
      sdk: { name: AURA3D_SENTRY_SDK_NAME, version: AURA3D_SENTRY_SDK_VERSION },
      message: { formatted: message },
      tags: {
        engine: "aura3d",
        ...(context.tags ?? {}),
      },
      ...(context.extra ? { extra: context.extra } : {}),
    };
    enqueue(eventId, payload);
    return eventId;
  };

  let detachHandlers: (() => void) | undefined;
  if (
    options.attachGlobalHandlers &&
    typeof globalThis.window !== "undefined" &&
    typeof globalThis.window.addEventListener === "function"
  ) {
    const onError = (event: ErrorEvent) => {
      captureException(event.error ?? new Error(event.message || "Window error"), {
        tags: { mechanism: "window.onerror" },
      });
    };
    const onRejection = (event: PromiseRejectionEvent) => {
      captureException(event.reason, {
        tags: { mechanism: "window.unhandledrejection" },
      });
    };
    globalThis.window.addEventListener("error", onError);
    globalThis.window.addEventListener("unhandledrejection", onRejection);
    detachHandlers = () => {
      globalThis.window.removeEventListener("error", onError);
      globalThis.window.removeEventListener("unhandledrejection", onRejection);
    };
  }

  return {
    enabled: true,
    dsn: parsed,
    environment,
    ...(release ? { release } : {}),
    captureException,
    captureMessage,
    flush: async (timeoutMs = 2_000): Promise<boolean> => {
      const tasks = [...pending];
      if (tasks.length === 0) return true;
      let completed = false;
      await Promise.race([
        Promise.allSettled(tasks).then(() => {
          completed = true;
        }),
        new Promise<void>((resolve) => {
          const timer = setTimeout(resolve, timeoutMs);
          if (typeof (timer as { unref?: () => void }).unref === "function") {
            (timer as { unref: () => void }).unref();
          }
        }),
      ]);
      return completed;
    },
    dispose: () => {
      detachHandlers?.();
      detachHandlers = undefined;
    },
  };
}

let activeClient: AuraSentryClient | null = null;

export function isAuraSentryEnabled(env: AuraSentryEnv = readProcessEnv()): boolean {
  if (activeClient) return activeClient.enabled;
  return parseAuraSentryDsn(env.SENTRY_DSN) !== null;
}

export function initAuraSentry(options: AuraSentryOptions = {}): AuraSentryClient {
  activeClient?.dispose();
  activeClient = createAuraSentryClient(options);
  return activeClient;
}

export function captureAuraException(
  error: unknown,
  context?: AuraSentryCaptureContext,
  env: AuraSentryEnv = readProcessEnv(),
): string | null {
  if (!activeClient) {
    if (!parseAuraSentryDsn(env.SENTRY_DSN)) return null;
    activeClient = createAuraSentryClient({ env });
  }
  return activeClient.captureException(error, context);
}

export function captureAuraMessage(
  message: string,
  context?: AuraSentryCaptureContext,
  env: AuraSentryEnv = readProcessEnv(),
): string | null {
  if (!activeClient) {
    if (!parseAuraSentryDsn(env.SENTRY_DSN)) return null;
    activeClient = createAuraSentryClient({ env });
  }
  return activeClient.captureMessage(message, context);
}

export function flushAuraSentry(timeoutMs = 2_000): Promise<boolean> {
  return activeClient ? activeClient.flush(timeoutMs) : Promise.resolve(true);
}

export function resetAuraSentryForTests(): void {
  activeClient?.dispose();
  activeClient = null;
}
