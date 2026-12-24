/**
 * Zero-dependency S3-compatible Backblaze B2 asset storage adapter for Aura3D (Task C2).
 *
 * Targets default bucket `auraone-aura3d-assets` using AWS Signature Version 4
 * (`AWS4-HMAC-SHA256`) over WebCrypto (`globalThis.crypto.subtle`), supporting
 * PUT, GET, HEAD, DELETE, and LIST (ListObjectsV2) in Node 22+ and WebCrypto
 * runtimes without heavy external AWS SDK dependencies or hardcoded credentials.
 */

export const DEFAULT_B2_ASSETS_BUCKET = "auraone-aura3d-assets";
export const DEFAULT_B2_REGION = "us-west-004";
const DEFAULT_TIMEOUT_MS = 30_000;
const EMPTY_SHA256_HEX = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";

export interface BackblazeB2Env {
  readonly [key: string]: string | undefined;
  readonly B2_ENDPOINT?: string;
  readonly B2_REGION?: string;
  readonly B2_KEY_ID?: string;
  readonly B2_APPLICATION_KEY?: string;
  readonly B2_BUCKET?: string;
}

export interface BackblazeB2Config {
  readonly endpoint: string;
  readonly region: string;
  readonly keyId: string;
  readonly applicationKey: string;
  readonly bucket: string;
  readonly forcePathStyle: boolean;
  readonly timeoutMs: number;
}

export interface BackblazeB2AdapterOptions {
  readonly endpoint?: string;
  readonly region?: string;
  readonly keyId?: string;
  readonly applicationKey?: string;
  readonly bucket?: string;
  readonly forcePathStyle?: boolean;
  readonly timeoutMs?: number;
  readonly env?: BackblazeB2Env;
  readonly fetchImpl?: typeof fetch;
  readonly now?: () => Date;
}

export interface B2PutObjectOptions {
  readonly contentType?: string;
  readonly cacheControl?: string;
  readonly metadata?: Readonly<Record<string, string>>;
}

export interface B2PutObjectResult {
  readonly key: string;
  readonly bucket: string;
  readonly etag?: string;
  readonly versionId?: string;
  readonly url: string;
}

export interface B2GetObjectResult {
  readonly key: string;
  readonly bucket: string;
  readonly body: Uint8Array;
  readonly contentType?: string;
  readonly contentLength: number;
  readonly etag?: string;
  readonly lastModified?: string;
  readonly metadata: Readonly<Record<string, string>>;
}

export interface B2HeadObjectResult {
  readonly exists: boolean;
  readonly key: string;
  readonly bucket: string;
  readonly contentType?: string;
  readonly contentLength?: number;
  readonly etag?: string;
  readonly lastModified?: string;
  readonly metadata: Readonly<Record<string, string>>;
}

export interface B2DeleteObjectResult {
  readonly key: string;
  readonly bucket: string;
  readonly deleted: boolean;
}

export interface B2ListObjectsOptions {
  readonly prefix?: string;
  readonly maxKeys?: number;
  readonly continuationToken?: string;
  readonly delimiter?: string;
}

export interface B2ListedObject {
  readonly key: string;
  readonly size: number;
  readonly etag?: string;
  readonly lastModified?: string;
}

export interface B2ListObjectsResult {
  readonly bucket: string;
  readonly prefix?: string;
  readonly objects: readonly B2ListedObject[];
  readonly commonPrefixes: readonly string[];
  readonly isTruncated: boolean;
  readonly nextContinuationToken?: string;
}

export interface SignedS3Request {
  readonly url: string;
  readonly method: string;
  readonly headers: Record<string, string>;
  readonly amzDate: string;
  readonly credentialScope: string;
  readonly canonicalRequest: string;
  readonly signature: string;
}

export class BackblazeB2Error extends Error {
  readonly code = "BACKBLAZE_B2_ERROR";
  readonly status: number;
  readonly operation: string;

  constructor(operation: string, status: number, detail: string) {
    super(`Backblaze B2 ${operation} failed (HTTP ${status}): ${detail.slice(0, 240)}`);
    this.name = "BackblazeB2Error";
    this.status = status;
    this.operation = operation;
  }
}

function readProcessEnv(): BackblazeB2Env {
  const g = globalThis as { process?: { env?: BackblazeB2Env } };
  return g.process?.env ?? {};
}

export function inferB2RegionFromEndpoint(endpoint: string): string | undefined {
  try {
    const hostname = new URL(endpoint).hostname.toLowerCase();
    const match = /^s3\.([a-z0-9-]+)\.backblazeb2\.com$/i.exec(hostname);
    return match?.[1];
  } catch {
    return undefined;
  }
}

export function resolveBackblazeB2Config(
  options: BackblazeB2AdapterOptions = {},
): BackblazeB2Config {
  const env = options.env ?? readProcessEnv();
  const rawEndpoint = (options.endpoint ?? env.B2_ENDPOINT ?? "").trim();
  if (!rawEndpoint) {
    throw new Error("Backblaze B2 requires B2_ENDPOINT (e.g. https://s3.us-west-004.backblazeb2.com).");
  }
  const normalizedEndpoint = /^https?:\/\//i.test(rawEndpoint)
    ? rawEndpoint.replace(/\/+$/, "")
    : `https://${rawEndpoint.replace(/\/+$/, "")}`;
  // Validate URL syntax cleanly
  const parsedUrl = new URL(normalizedEndpoint);
  if (parsedUrl.protocol !== "https:" && parsedUrl.protocol !== "http:") {
    throw new Error("Backblaze B2 endpoint must use https:// or http://.");
  }

  const keyId = (options.keyId ?? env.B2_KEY_ID ?? "").trim();
  const applicationKey = (options.applicationKey ?? env.B2_APPLICATION_KEY ?? "").trim();
  if (!keyId || !applicationKey) {
    throw new Error("Backblaze B2 requires both B2_KEY_ID and B2_APPLICATION_KEY.");
  }

  const region =
    (options.region ?? env.B2_REGION ?? "").trim() ||
    inferB2RegionFromEndpoint(normalizedEndpoint) ||
    DEFAULT_B2_REGION;

  const bucket = (options.bucket ?? env.B2_BUCKET ?? "").trim() || DEFAULT_B2_ASSETS_BUCKET;

  return {
    endpoint: `${parsedUrl.protocol}//${parsedUrl.host}`,
    region,
    keyId,
    applicationKey,
    bucket,
    forcePathStyle: options.forcePathStyle ?? true,
    timeoutMs:
      typeof options.timeoutMs === "number" && options.timeoutMs > 0
        ? options.timeoutMs
        : DEFAULT_TIMEOUT_MS,
  };
}

export function encodeRfc3986(value: string): string {
  return encodeURIComponent(value).replace(
    /[!'()*]/g,
    (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`,
  );
}

function encodeS3Path(rawPath: string): string {
  const normalized = rawPath.startsWith("/") ? rawPath : `/${rawPath}`;
  return normalized
    .split("/")
    .map((segment) => encodeRfc3986(segment))
    .join("/");
}

function normalizeObjectKey(key: string): string {
  const cleaned = key.trim().replace(/^\/+/, "");
  if (!cleaned || cleaned.includes("..")) {
    throw new Error("Backblaze B2 object key must be a non-empty relative key without '..'.");
  }
  return cleaned;
}

function toHex(bytes: Uint8Array): string {
  let hex = "";
  for (let i = 0; i < bytes.length; i += 1) {
    hex += bytes[i]!.toString(16).padStart(2, "0");
  }
  return hex;
}

function getSubtleCrypto(): SubtleCrypto {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    throw new Error("WebCrypto subtle API is unavailable for AWS SigV4 signing.");
  }
  return subtle;
}

async function sha256Hex(data: Uint8Array | string): Promise<string> {
  const bytes = typeof data === "string" ? new TextEncoder().encode(data) : data;
  if (bytes.byteLength === 0) return EMPTY_SHA256_HEX;
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const digest = await getSubtleCrypto().digest("SHA-256", copy);
  return toHex(new Uint8Array(digest));
}

async function hmacSha256(key: Uint8Array | string, data: string): Promise<Uint8Array> {
  const keyBytes = typeof key === "string" ? new TextEncoder().encode(key) : key;
  const keyCopy = new Uint8Array(keyBytes.byteLength);
  keyCopy.set(keyBytes);
  const cryptoKey = await getSubtleCrypto().importKey(
    "raw",
    keyCopy,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await getSubtleCrypto().sign("HMAC", cryptoKey, new TextEncoder().encode(data));
  return new Uint8Array(sig);
}

function formatAmzDates(date: Date): { amzDate: string; dateStamp: string } {
  const iso = date.toISOString(); // YYYY-MM-DDTHH:mm:ss.sssZ
  const dateStamp = `${iso.slice(0, 4)}${iso.slice(5, 7)}${iso.slice(8, 10)}`;
  const timeStamp = `${iso.slice(11, 13)}${iso.slice(14, 16)}${iso.slice(17, 19)}`;
  return {
    amzDate: `${dateStamp}T${timeStamp}Z`,
    dateStamp,
  };
}

function normalizeBody(body: Uint8Array | ArrayBuffer | string | undefined): Uint8Array {
  if (body === undefined) return new Uint8Array(0);
  if (typeof body === "string") return new TextEncoder().encode(body);
  if (body instanceof Uint8Array) return body;
  return new Uint8Array(body);
}

function buildCanonicalQueryString(query: Record<string, string | undefined>): string {
  const entries = Object.entries(query)
    .filter((pair): pair is [string, string] => pair[1] !== undefined)
    .map(([k, v]) => [encodeRfc3986(k), encodeRfc3986(v)] as const)
    .sort((a, b) => (a[0] === b[0] ? a[1].localeCompare(b[1]) : a[0].localeCompare(b[0])));
  return entries.map(([k, v]) => `${k}=${v}`).join("&");
}

/**
 * Signs an S3-compatible HTTP request using AWS Signature Version 4 (`AWS4-HMAC-SHA256`).
 */
export async function signBackblazeS3Request(params: {
  readonly config: BackblazeB2Config;
  readonly method: "GET" | "PUT" | "HEAD" | "DELETE";
  readonly key?: string;
  readonly query?: Record<string, string | undefined>;
  readonly body?: Uint8Array;
  readonly extraHeaders?: Record<string, string>;
  readonly date?: Date;
}): Promise<SignedS3Request> {
  const { config, method } = params;
  const endpointUrl = new URL(config.endpoint);
  const rawKey = params.key ? normalizeObjectKey(params.key) : undefined;

  let host: string;
  let canonicalUri: string;
  if (config.forcePathStyle) {
    host = endpointUrl.host;
    canonicalUri = rawKey
      ? encodeS3Path(`/${config.bucket}/${rawKey}`)
      : encodeS3Path(`/${config.bucket}`);
  } else {
    host = `${config.bucket}.${endpointUrl.host}`;
    canonicalUri = rawKey ? encodeS3Path(`/${rawKey}`) : "/";
  }

  const canonicalQuery = buildCanonicalQueryString(params.query ?? {});
  const payloadHash = params.body ? await sha256Hex(params.body) : EMPTY_SHA256_HEX;
  const { amzDate, dateStamp } = formatAmzDates(params.date ?? new Date());

  const lowerHeaders = new Map<string, string>();
  lowerHeaders.set("host", host);
  lowerHeaders.set("x-amz-content-sha256", payloadHash);
  lowerHeaders.set("x-amz-date", amzDate);

  if (params.extraHeaders) {
    for (const [k, v] of Object.entries(params.extraHeaders)) {
      const lk = k.trim().toLowerCase();
      if (!lk || lk === "host" || lk === "authorization") continue;
      lowerHeaders.set(lk, v.trim().replace(/\s+/g, " "));
    }
  }

  const sortedHeaderKeys = [...lowerHeaders.keys()].sort();
  const canonicalHeaders = sortedHeaderKeys
    .map((k) => `${k}:${lowerHeaders.get(k)!}\n`)
    .join("");
  const signedHeaders = sortedHeaderKeys.join(";");

  const canonicalRequest = [
    method,
    canonicalUri,
    canonicalQuery,
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join("\n");

  const credentialScope = `${dateStamp}/${config.region}/s3/aws4_request`;
  const hashedCanonicalRequest = await sha256Hex(canonicalRequest);
  const stringToSign = [
    "AWS4-HMAC-SHA256",
    amzDate,
    credentialScope,
    hashedCanonicalRequest,
  ].join("\n");

  const kDate = await hmacSha256(`AWS4${config.applicationKey}`, dateStamp);
  const kRegion = await hmacSha256(kDate, config.region);
  const kService = await hmacSha256(kRegion, "s3");
  const kSigning = await hmacSha256(kService, "aws4_request");
  const signatureBytes = await hmacSha256(kSigning, stringToSign);
  const signature = toHex(signatureBytes);

  const authorization =
    `AWS4-HMAC-SHA256 Credential=${config.keyId}/${credentialScope}, ` +
    `SignedHeaders=${signedHeaders}, Signature=${signature}`;

  const outHeaders: Record<string, string> = {};
  for (const [k, v] of lowerHeaders.entries()) {
    if (k === "host") continue; // Fetch sets Host automatically from URL.
    outHeaders[k] = v;
  }
  outHeaders.authorization = authorization;

  const url = `${endpointUrl.protocol}//${host}${canonicalUri}${canonicalQuery ? `?${canonicalQuery}` : ""}`;
  return {
    url,
    method,
    headers: outHeaders,
    amzDate,
    credentialScope,
    canonicalRequest,
    signature,
  };
}

function decodeXmlEntities(value: string): string {
  return value
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&quot;", '"')
    .replaceAll("&apos;", "'")
    .replaceAll("&amp;", "&");
}

function extractXmlTag(block: string, tag: string): string | undefined {
  const match = new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`).exec(block);
  return match ? decodeXmlEntities(match[1]!) : undefined;
}

export function parseListObjectsV2Xml(
  xml: string,
  bucket: string,
  prefix?: string,
): B2ListObjectsResult {
  const objects: B2ListedObject[] = [];
  for (const match of xml.matchAll(/<Contents>([\s\S]*?)<\/Contents>/g)) {
    const block = match[1]!;
    const key = extractXmlTag(block, "Key");
    if (!key) continue;
    const sizeStr = extractXmlTag(block, "Size");
    const etag = extractXmlTag(block, "ETag")?.replaceAll('"', "");
    const lastModified = extractXmlTag(block, "LastModified");
    objects.push({
      key,
      size: sizeStr ? Number(sizeStr) || 0 : 0,
      ...(etag ? { etag } : {}),
      ...(lastModified ? { lastModified } : {}),
    });
  }

  const commonPrefixes: string[] = [];
  for (const match of xml.matchAll(/<CommonPrefixes>([\s\S]*?)<\/CommonPrefixes>/g)) {
    const p = extractXmlTag(match[1]!, "Prefix");
    if (p) commonPrefixes.push(p);
  }

  const isTruncated = extractXmlTag(xml, "IsTruncated")?.toLowerCase() === "true";
  const nextContinuationToken = extractXmlTag(xml, "NextContinuationToken");

  return {
    bucket,
    ...(prefix ? { prefix } : {}),
    objects,
    commonPrefixes,
    isTruncated,
    ...(nextContinuationToken ? { nextContinuationToken } : {}),
  };
}

function extractMetadataHeaders(headers: Headers): Record<string, string> {
  const meta: Record<string, string> = {};
  headers.forEach((value, name) => {
    const lower = name.toLowerCase();
    if (lower.startsWith("x-amz-meta-")) {
      meta[lower.slice("x-amz-meta-".length)] = value;
    }
  });
  return meta;
}

export class BackblazeB2StorageAdapter {
  readonly config: BackblazeB2Config;
  private readonly fetchImpl: typeof fetch;
  private readonly now: () => Date;

  constructor(options: BackblazeB2AdapterOptions = {}) {
    this.config = resolveBackblazeB2Config(options);
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch;
    this.now = options.now ?? (() => new Date());
  }

  private redact(text: string): string {
    return text
      .split(this.config.applicationKey)
      .join("[redacted]")
      .replace(/Signature=[a-f0-9]+/gi, "Signature=[redacted]");
  }

  private async executeSigned(params: {
    readonly operation: string;
    readonly method: "GET" | "PUT" | "HEAD" | "DELETE";
    readonly key?: string;
    readonly query?: Record<string, string | undefined>;
    readonly body?: Uint8Array;
    readonly extraHeaders?: Record<string, string>;
  }): Promise<{ response: Response; signed: SignedS3Request }> {
    const signed = await signBackblazeS3Request({
      config: this.config,
      method: params.method,
      key: params.key,
      query: params.query,
      body: params.body,
      extraHeaders: params.extraHeaders,
      date: this.now(),
    });

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.config.timeoutMs);
    if (typeof (timer as { unref?: () => void }).unref === "function") {
      (timer as { unref: () => void }).unref();
    }

    try {
      const requestBody = params.body ? new Uint8Array(params.body) : undefined;
      const response = await this.fetchImpl(signed.url, {
        method: signed.method,
        headers: signed.headers,
        ...(requestBody ? { body: requestBody } : {}),
        signal: controller.signal,
      });
      return { response, signed };
    } finally {
      clearTimeout(timer);
    }
  }

  async putObject(
    key: string,
    body: Uint8Array | ArrayBuffer | string,
    options: B2PutObjectOptions = {},
  ): Promise<B2PutObjectResult> {
    const normalizedKey = normalizeObjectKey(key);
    const bytes = normalizeBody(body);
    const extraHeaders: Record<string, string> = {
      "content-type": options.contentType?.trim() || "application/octet-stream",
    };
    if (options.cacheControl?.trim()) {
      extraHeaders["cache-control"] = options.cacheControl.trim();
    }
    if (options.metadata) {
      for (const [k, v] of Object.entries(options.metadata)) {
        const cleanKey = k.trim().toLowerCase().replace(/[^a-z0-9_-]/g, "");
        if (cleanKey) extraHeaders[`x-amz-meta-${cleanKey}`] = v;
      }
    }

    const { response, signed } = await this.executeSigned({
      operation: "PUT",
      method: "PUT",
      key: normalizedKey,
      body: bytes,
      extraHeaders,
    });

    if (!response.ok) {
      const detail = this.redact(await safeText(response));
      throw new BackblazeB2Error("PUT", response.status, detail);
    }

    const etag = response.headers.get("etag")?.replaceAll('"', "") ?? undefined;
    const versionId = response.headers.get("x-amz-version-id") ?? undefined;
    return {
      key: normalizedKey,
      bucket: this.config.bucket,
      ...(etag ? { etag } : {}),
      ...(versionId ? { versionId } : {}),
      url: signed.url,
    };
  }

  async getObject(key: string): Promise<B2GetObjectResult> {
    const normalizedKey = normalizeObjectKey(key);
    const { response } = await this.executeSigned({
      operation: "GET",
      method: "GET",
      key: normalizedKey,
    });

    if (!response.ok) {
      const detail = this.redact(await safeText(response));
      throw new BackblazeB2Error("GET", response.status, detail);
    }

    const buffer = new Uint8Array(await response.arrayBuffer());
    const contentType = response.headers.get("content-type") ?? undefined;
    const etag = response.headers.get("etag")?.replaceAll('"', "") ?? undefined;
    const lastModified = response.headers.get("last-modified") ?? undefined;
    return {
      key: normalizedKey,
      bucket: this.config.bucket,
      body: buffer,
      contentLength: buffer.byteLength,
      ...(contentType ? { contentType } : {}),
      ...(etag ? { etag } : {}),
      ...(lastModified ? { lastModified } : {}),
      metadata: extractMetadataHeaders(response.headers),
    };
  }

  async headObject(key: string): Promise<B2HeadObjectResult> {
    const normalizedKey = normalizeObjectKey(key);
    const { response } = await this.executeSigned({
      operation: "HEAD",
      method: "HEAD",
      key: normalizedKey,
    });

    if (response.status === 404) {
      return {
        exists: false,
        key: normalizedKey,
        bucket: this.config.bucket,
        metadata: {},
      };
    }

    if (!response.ok) {
      throw new BackblazeB2Error("HEAD", response.status, `HTTP ${response.status}`);
    }

    const contentLengthHeader = response.headers.get("content-length");
    const contentLength = contentLengthHeader ? Number(contentLengthHeader) : undefined;
    const contentType = response.headers.get("content-type") ?? undefined;
    const etag = response.headers.get("etag")?.replaceAll('"', "") ?? undefined;
    const lastModified = response.headers.get("last-modified") ?? undefined;

    return {
      exists: true,
      key: normalizedKey,
      bucket: this.config.bucket,
      ...(contentType ? { contentType } : {}),
      ...(contentLength !== undefined && Number.isFinite(contentLength) ? { contentLength } : {}),
      ...(etag ? { etag } : {}),
      ...(lastModified ? { lastModified } : {}),
      metadata: extractMetadataHeaders(response.headers),
    };
  }

  async deleteObject(key: string): Promise<B2DeleteObjectResult> {
    const normalizedKey = normalizeObjectKey(key);
    const { response } = await this.executeSigned({
      operation: "DELETE",
      method: "DELETE",
      key: normalizedKey,
    });

    if (!response.ok && response.status !== 404) {
      const detail = this.redact(await safeText(response));
      throw new BackblazeB2Error("DELETE", response.status, detail);
    }

    return {
      key: normalizedKey,
      bucket: this.config.bucket,
      deleted: true,
    };
  }

  async listObjects(options: B2ListObjectsOptions = {}): Promise<B2ListObjectsResult> {
    const query: Record<string, string | undefined> = {
      "list-type": "2",
      ...(options.prefix ? { prefix: options.prefix } : {}),
      ...(options.delimiter ? { delimiter: options.delimiter } : {}),
      ...(options.continuationToken ? { "continuation-token": options.continuationToken } : {}),
      ...(typeof options.maxKeys === "number" && options.maxKeys > 0
        ? { "max-keys": String(Math.floor(options.maxKeys)) }
        : {}),
    };

    const { response } = await this.executeSigned({
      operation: "LIST",
      method: "GET",
      query,
    });

    if (!response.ok) {
      const detail = this.redact(await safeText(response));
      throw new BackblazeB2Error("LIST", response.status, detail);
    }

    const xml = await response.text();
    return parseListObjectsV2Xml(xml, this.config.bucket, options.prefix);
  }
}

async function safeText(response: Response): Promise<string> {
  try {
    return (await response.text()).slice(0, 240);
  } catch {
    return `HTTP ${response.status}`;
  }
}

export function createBackblazeB2StorageAdapter(
  options: BackblazeB2AdapterOptions = {},
): BackblazeB2StorageAdapter {
  return new BackblazeB2StorageAdapter(options);
}
