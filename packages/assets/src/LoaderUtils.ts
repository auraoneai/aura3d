/**
 * URL and text helpers for code that writes its own loader (three.js `LoaderUtils`).
 * They are pure functions: no fetch, no global state.
 */

/**
 * Decode bytes as UTF-8 text. Invalid sequences become U+FFFD, and a leading byte-order mark is kept out of the result.
 *
 * @example
 * import { loaderUtils } from "@aura3d/assets";
 *
 * const text = loaderUtils.decodeText(new Uint8Array([0x67, 0x6c, 0x54, 0x46])); // "glTF"
 */
export function decodeText(bytes: ArrayBuffer | ArrayBufferView): string {
  const view = bytes instanceof ArrayBuffer
    ? new Uint8Array(bytes)
    : new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return new TextDecoder("utf-8").decode(view);
}

/**
 * The directory part of a URL, with its trailing slash: everything up to and including the last `/` of the path.
 * A query string or fragment is not part of the path. A URL with no `/` has the base `"./"`.
 *
 * @example
 * import { loaderUtils } from "@aura3d/assets";
 *
 * const withQuery = "https://cdn.example.com/models/robot.gltf" + "?v=2";
 * loaderUtils.extractUrlBase(withQuery); // "https://cdn.example.com/models/"
 * loaderUtils.extractUrlBase("robot.gltf"); // "./"
 */
export function extractUrlBase(url: string): string {
  if (typeof url !== "string") return "./";
  const path = url.split(/[?#]/, 1)[0] ?? "";
  const slash = path.lastIndexOf("/");
  return slash === -1 ? "./" : path.slice(0, slash + 1);
}

/**
 * Resolve a URL found inside a document against the directory of that document.
 *
 * - An absolute URL (`https://...`, `//host/...`), a `data:` URL and a `blob:` URL are returned unchanged.
 * - A root-relative URL (`/x`) is joined to the origin of `basePath` when `basePath` is an http(s) URL.
 * - Anything else is appended to `basePath`.
 * - An empty or non-string URL resolves to `""`.
 *
 * @example
 * import { loaderUtils } from "@aura3d/assets";
 *
 * const base = loaderUtils.extractUrlBase("https://cdn.example.com/models/robot.gltf");
 * loaderUtils.resolveUrl("textures/albedo.png", base); // "https://cdn.example.com/models/textures/albedo.png"
 * loaderUtils.resolveUrl("/shared/env.hdr", base);     // "https://cdn.example.com/shared/env.hdr"
 */
export function resolveUrl(url: string, basePath: string): string {
  if (typeof url !== "string" || url === "") return "";
  if (/^(?:[a-z][a-z\d+.-]*:)?\/\//i.test(url) || /^(?:data|blob):/i.test(url)) return url;
  const base = typeof basePath === "string" ? basePath : "";
  if (url.startsWith("/")) {
    const origin = /^https?:\/\/[^/]+/i.exec(base)?.[0];
    return origin ? `${origin}${url}` : url;
  }
  return `${base}${url}`;
}

/**
 * `decodeText`, `extractUrlBase` and `resolveUrl` as one object, for code ported from three.js `LoaderUtils`.
 *
 * @example
 * import { loaderUtils } from "@aura3d/assets";
 *
 * const base = loaderUtils.extractUrlBase("/models/robot.gltf");
 * const bufferUrl = loaderUtils.resolveUrl("robot.bin", base); // "/models/robot.bin"
 */
export const loaderUtils = { decodeText, extractUrlBase, resolveUrl } as const;
