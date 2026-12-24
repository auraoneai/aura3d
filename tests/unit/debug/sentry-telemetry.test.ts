import { afterEach, describe, expect, it, vi } from "vitest";
import {
  captureAuraException,
  captureAuraMessage,
  createAuraSentryClient,
  flushAuraSentry,
  initAuraSentry,
  isAuraSentryEnabled,
  parseAuraSentryDsn,
  resetAuraSentryForTests,
} from "@aura3d/debug";

describe("Aura3D Sentry Telemetry (Task C7)", () => {
  afterEach(() => {
    resetAuraSentryForTests();
  });

  it("parses valid DSNs and rejects malformed ones", () => {
    expect(parseAuraSentryDsn("https://auraKey@o100.ingest.us.sentry.io/4242")).toEqual({
      dsn: "https://auraKey@o100.ingest.us.sentry.io/4242",
      origin: "https://o100.ingest.us.sentry.io",
      publicKey: "auraKey",
      projectId: "4242",
      envelopeUrl: "https://o100.ingest.us.sentry.io/api/4242/envelope/",
    });
    expect(parseAuraSentryDsn("https://k@sentry.local/v2/99")?.envelopeUrl).toBe(
      "https://sentry.local/v2/api/99/envelope/",
    );
    expect(parseAuraSentryDsn("")).toBeNull();
    expect(parseAuraSentryDsn("https://sentry.local/99")).toBeNull();
    expect(parseAuraSentryDsn("https://k@sentry.local/not-digits")).toBeNull();
  });

  it("incurs zero overhead when SENTRY_DSN is unset", async () => {
    const fetchImpl = vi.fn() as unknown as typeof fetch;
    const client = createAuraSentryClient({ env: {}, fetchImpl });
    expect(client.enabled).toBe(false);
    expect(isAuraSentryEnabled({})).toBe(false);
    expect(client.captureException(new Error("silent"))).toBeNull();
    expect(client.captureMessage("silent")).toBeNull();
    expect(captureAuraException(new Error("silent"), undefined, {})).toBeNull();
    expect(await client.flush()).toBe(true);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("delivers scrubbed Sentry envelopes when SENTRY_DSN is set", async () => {
    const sent: Array<{ url: string; headers: Record<string, string>; body: string }> = [];
    const fetchImpl = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      sent.push({
        url: String(input),
        headers: (init?.headers ?? {}) as Record<string, string>,
        body: String(init?.body ?? ""),
      });
      return new Response(JSON.stringify({ id: "ok" }), { status: 200 });
    }) as unknown as typeof fetch;

    const client = initAuraSentry({
      env: {
        SENTRY_DSN: "https://auraPub@o7.ingest.sentry.io/777",
        SENTRY_ENVIRONMENT: "production",
        SENTRY_RELEASE: "6.5.1",
      },
      fetchImpl,
    });
    expect(client.enabled).toBe(true);
    expect(isAuraSentryEnabled()).toBe(true);

    const exId = captureAuraException(new Error("WebGPU device lost"), {
      tags: { backend: "webgpu" },
      request: {
        method: "GET",
        url: "https://aura3d.example/scene?token=leak_me",
        headers: {
          authorization: "Bearer super_secret_token",
          "x-api-key": "raw_key",
        },
      },
    });
    const msgId = captureAuraMessage("shader fallback activated", { level: "warning" });
    await flushAuraSentry(2_000);

    expect(exId).toMatch(/^[0-9a-f]{32}$/);
    expect(msgId).toMatch(/^[0-9a-f]{32}$/);
    expect(sent).toHaveLength(2);
    expect(sent[0]?.url).toBe("https://o7.ingest.sentry.io/api/777/envelope/");
    expect(sent[0]?.headers["X-Sentry-Auth"]).toContain("sentry_key=auraPub");
    expect(sent[0]?.body).toContain("WebGPU device lost");
    expect(sent[0]?.body).not.toContain("super_secret_token");
    expect(sent[0]?.body).not.toContain("raw_key");
    expect(sent[0]?.body).not.toContain("leak_me");

    const [, , eventLine] = sent[0]!.body.trim().split("\n");
    const event = JSON.parse(eventLine!) as {
      environment: string;
      release: string;
      tags: Record<string, string>;
      request: { url: string; headers: Record<string, string> };
    };
    expect(event.environment).toBe("production");
    expect(event.release).toBe("6.5.1");
    expect(event.tags).toMatchObject({ engine: "aura3d", backend: "webgpu" });
    expect(event.request.url).toBe("https://aura3d.example/scene");
    expect(event.request.headers.authorization).toBe("[Filtered]");
    expect(event.request.headers["x-api-key"]).toBe("[Filtered]");
  });
});
