import { createHash, createHmac } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import {
  BackblazeB2Error,
  BackblazeB2StorageAdapter,
  createBackblazeB2StorageAdapter,
  DEFAULT_B2_ASSETS_BUCKET,
  inferB2RegionFromEndpoint,
  parseListObjectsV2Xml,
  resolveBackblazeB2Config,
  signBackblazeS3Request,
} from "@aura3d/assets";

function referenceSigV4(params: {
  secretKey: string;
  dateStamp: string;
  amzDate: string;
  region: string;
  canonicalRequest: string;
}): string {
  const hashHex = createHash("sha256").update(params.canonicalRequest, "utf8").digest("hex");
  const scope = `${params.dateStamp}/${params.region}/s3/aws4_request`;
  const stringToSign = `AWS4-HMAC-SHA256\n${params.amzDate}\n${scope}\n${hashHex}`;
  const kDate = createHmac("sha256", `AWS4${params.secretKey}`).update(params.dateStamp).digest();
  const kRegion = createHmac("sha256", kDate).update(params.region).digest();
  const kService = createHmac("sha256", kRegion).update("s3").digest();
  const kSigning = createHmac("sha256", kService).update("aws4_request").digest();
  return createHmac("sha256", kSigning).update(stringToSign).digest("hex");
}

describe("Aura3D Backblaze B2 S3-Compatible Storage Adapter (Task C2)", () => {
  it("defaults bucket to auraone-aura3d-assets and infers region from Backblaze endpoint", () => {
    expect(DEFAULT_B2_ASSETS_BUCKET).toBe("auraone-aura3d-assets");
    expect(inferB2RegionFromEndpoint("https://s3.us-west-004.backblazeb2.com")).toBe("us-west-004");
    expect(inferB2RegionFromEndpoint("https://s3.eu-central-003.backblazeb2.com")).toBe("eu-central-003");

    const cfg = resolveBackblazeB2Config({
      env: {
        B2_ENDPOINT: "https://s3.us-west-004.backblazeb2.com/",
        B2_KEY_ID: "004testkeyid",
        B2_APPLICATION_KEY: "K004testappsecret",
      },
    });
    expect(cfg).toMatchObject({
      endpoint: "https://s3.us-west-004.backblazeb2.com",
      region: "us-west-004",
      bucket: "auraone-aura3d-assets",
      keyId: "004testkeyid",
      applicationKey: "K004testappsecret",
      forcePathStyle: true,
    });

    expect(() => resolveBackblazeB2Config({ env: {} })).toThrow(/B2_ENDPOINT/);
    expect(() =>
      resolveBackblazeB2Config({ env: { B2_ENDPOINT: "https://s3.us-west-004.backblazeb2.com" } }),
    ).toThrow(/B2_KEY_ID/);
  });

  it("computes AWS SigV4 signatures bit-for-bit identically to an independent node:crypto implementation", async () => {
    const cfg = resolveBackblazeB2Config({
      endpoint: "https://s3.us-west-004.backblazeb2.com",
      region: "us-west-004",
      keyId: "AKIA_TEST_KEY",
      applicationKey: "SECRET_TEST_APPLICATION_KEY",
      bucket: "auraone-aura3d-assets",
    });

    const fixedDate = new Date("2026-12-23T16:30:00Z");
    const body = new TextEncoder().encode("glb-binary-payload");
    const signed = await signBackblazeS3Request({
      config: cfg,
      method: "PUT",
      key: "models/hero ship (v1).glb",
      body,
      extraHeaders: { "content-type": "model/gltf-binary" },
      date: fixedDate,
    });

    const expectedSig = referenceSigV4({
      secretKey: cfg.applicationKey,
      dateStamp: "20261223",
      amzDate: "20261223T163000Z",
      region: "us-west-004",
      canonicalRequest: signed.canonicalRequest,
    });

    expect(signed.signature).toBe(expectedSig);
    expect(signed.url).toBe(
      "https://s3.us-west-004.backblazeb2.com/auraone-aura3d-assets/models/hero%20ship%20%28v1%29.glb",
    );
    expect(signed.headers.authorization).toBe(
      `AWS4-HMAC-SHA256 Credential=AKIA_TEST_KEY/20261223/us-west-004/s3/aws4_request, SignedHeaders=content-type;host;x-amz-content-sha256;x-amz-date, Signature=${expectedSig}`,
    );
  });

  it("performs PUT, GET, HEAD, LIST (ListObjectsV2 XML), and DELETE against auraone-aura3d-assets", async () => {
    const store = new Map<string, { body: Uint8Array; contentType: string; meta: Record<string, string> }>();
    const calls: Array<{ method: string; url: string; auth: string }> = [];

    const fetchImpl = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = new URL(String(input));
      const method = init?.method ?? "GET";
      const headers = (init?.headers ?? {}) as Record<string, string>;
      calls.push({ method, url: url.toString(), auth: headers.authorization ?? "" });

      // ListObjectsV2
      if (method === "GET" && url.searchParams.get("list-type") === "2") {
        const prefix = url.searchParams.get("prefix") ?? "";
        const itemsXml = [...store.entries()]
          .filter(([k]) => k.startsWith(prefix))
          .map(
            ([k, v]) =>
              `<Contents><Key>${k}</Key><Size>${v.body.byteLength}</Size><ETag>"etag-${k}"</ETag><LastModified>2026-12-23T16:30:00.000Z</LastModified></Contents>`,
          )
          .join("");
        const xml = `<?xml version="1.0" encoding="UTF-8"?><ListBucketResult><Name>auraone-aura3d-assets</Name><IsTruncated>false</IsTruncated>${itemsXml}</ListBucketResult>`;
        return new Response(xml, { status: 200, headers: { "content-type": "application/xml" } });
      }

      const key = decodeURIComponent(url.pathname.replace(/^\/auraone-aura3d-assets\//, ""));
      if (method === "PUT") {
        const bodyBytes = init?.body instanceof Uint8Array ? init.body : new Uint8Array();
        const meta: Record<string, string> = {};
        for (const [hk, hv] of Object.entries(headers)) {
          if (hk.startsWith("x-amz-meta-")) meta[hk] = hv;
        }
        store.set(key, {
          body: bodyBytes,
          contentType: headers["content-type"] ?? "application/octet-stream",
          meta,
        });
        return new Response(null, { status: 200, headers: { etag: `"etag-${key}"` } });
      }

      if (method === "HEAD") {
        const entry = store.get(key);
        if (!entry) return new Response(null, { status: 404 });
        return new Response(null, {
          status: 200,
          headers: {
            "content-type": entry.contentType,
            "content-length": String(entry.body.byteLength),
            etag: `"etag-${key}"`,
            ...entry.meta,
          },
        });
      }

      if (method === "GET") {
        const entry = store.get(key);
        if (!entry) return new Response("NoSuchKey", { status: 404 });
        return new Response(new Uint8Array(entry.body), {
          status: 200,
          headers: {
            "content-type": entry.contentType,
            etag: `"etag-${key}"`,
            ...entry.meta,
          },
        });
      }

      if (method === "DELETE") {
        store.delete(key);
        return new Response(null, { status: 204 });
      }

      return new Response("MethodNotAllowed", { status: 405 });
    }) as unknown as typeof fetch;

    const adapter = createBackblazeB2StorageAdapter({
      env: {
        B2_ENDPOINT: "https://s3.us-west-004.backblazeb2.com",
        B2_KEY_ID: "test_key_id",
        B2_APPLICATION_KEY: "test_app_key",
      },
      fetchImpl,
      now: () => new Date("2026-12-23T16:30:00Z"),
    });
    expect(adapter).toBeInstanceOf(BackblazeB2StorageAdapter);

    const payload = new Uint8Array([0x67, 0x6c, 0x54, 0x46]); // "glTF"
    const put = await adapter.putObject("assets/robot.glb", payload, {
      contentType: "model/gltf-binary",
      metadata: { pipeline: "aura3d" },
    });
    expect(put).toMatchObject({
      bucket: "auraone-aura3d-assets",
      key: "assets/robot.glb",
      etag: "etag-assets/robot.glb",
    });

    const head = await adapter.headObject("assets/robot.glb");
    expect(head).toMatchObject({
      exists: true,
      contentType: "model/gltf-binary",
      contentLength: 4,
      metadata: { pipeline: "aura3d" },
    });

    const get = await adapter.getObject("assets/robot.glb");
    expect(Array.from(get.body)).toEqual([0x67, 0x6c, 0x54, 0x46]);
    expect(get.metadata.pipeline).toBe("aura3d");

    const listed = await adapter.listObjects({ prefix: "assets/" });
    expect(listed.objects).toHaveLength(1);
    expect(listed.objects[0]).toMatchObject({ key: "assets/robot.glb", size: 4 });

    const del = await adapter.deleteObject("assets/robot.glb");
    expect(del).toEqual({ key: "assets/robot.glb", bucket: "auraone-aura3d-assets", deleted: true });

    const missingHead = await adapter.headObject("assets/robot.glb");
    expect(missingHead.exists).toBe(false);

    // Every request carried a valid AWS4-HMAC-SHA256 Authorization header
    for (const call of calls) {
      expect(call.auth).toContain("AWS4-HMAC-SHA256 Credential=test_key_id/");
    }
  });

  it("parses truncated ListObjectsV2 XML with common prefixes and redacts secret keys in errors", async () => {
    const parsed = parseListObjectsV2Xml(
      `<ListBucketResult><IsTruncated>true</IsTruncated><NextContinuationToken>tok_2</NextContinuationToken><CommonPrefixes><Prefix>models/</Prefix></CommonPrefixes><Contents><Key>a&amp;b.glb</Key><Size>128</Size></Contents></ListBucketResult>`,
      "auraone-aura3d-assets",
      "",
    );
    expect(parsed.isTruncated).toBe(true);
    expect(parsed.nextContinuationToken).toBe("tok_2");
    expect(parsed.commonPrefixes).toEqual(["models/"]);
    expect(parsed.objects[0]?.key).toBe("a&b.glb");

    const secret = "K004_TOP_SECRET_B2_KEY";
    const adapter = createBackblazeB2StorageAdapter({
      endpoint: "https://s3.us-west-004.backblazeb2.com",
      keyId: "key_1",
      applicationKey: secret,
      fetchImpl: vi.fn(
        async () => new Response(`AccessDenied ${secret} Signature=deadbeef`, { status: 403 }),
      ) as unknown as typeof fetch,
    });

    await expect(adapter.getObject("private/x.glb")).rejects.toSatisfy((err: unknown) => {
      expect(err).toBeInstanceOf(BackblazeB2Error);
      expect((err as Error).message).not.toContain(secret);
      expect((err as Error).message).not.toContain("deadbeef");
      return true;
    });
  });
});
