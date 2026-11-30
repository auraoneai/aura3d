import { describe, expect, test } from "vitest";
import { loaderUtils } from "../../../packages/assets/src/index";
import { loaderUtils as browserLoaderUtils } from "../../../packages/assets/src/browser-index";

describe("loaderUtils", () => {
  test("is exported from both package entries as the same object", () => {
    expect(browserLoaderUtils).toBe(loaderUtils);
    expect(Object.keys(loaderUtils).sort()).toEqual(["decodeText", "extractUrlBase", "resolveUrl"]);
  });

  test("decodeText decodes UTF-8 from a buffer or any view, respecting the view's window", () => {
    const bytes = new TextEncoder().encode("xx gélTF ✓ yy");
    expect(loaderUtils.decodeText(bytes)).toBe("xx gélTF ✓ yy");
    expect(loaderUtils.decodeText(bytes.buffer as ArrayBuffer)).toBe("xx gélTF ✓ yy");
    expect(loaderUtils.decodeText(bytes.subarray(3, bytes.length - 3))).toBe("gélTF ✓");
    expect(loaderUtils.decodeText(new DataView(bytes.buffer, 3, 3))).toBe("gé");
    expect(loaderUtils.decodeText(new Uint8Array(0))).toBe("");
    expect(loaderUtils.decodeText(new Uint8Array([0xef, 0xbb, 0xbf, 0x61]))).toBe("a");
    expect(loaderUtils.decodeText(new Uint8Array([0x61, 0xff, 0x62]))).toBe("a\ufffdb");
  });

  test("extractUrlBase returns the directory with its trailing slash", () => {
    expect(loaderUtils.extractUrlBase("https://cdn.example.com/models/robot.gltf")).toBe("https://cdn.example.com/models/");
    expect(loaderUtils.extractUrlBase("/models/sub/robot.gltf")).toBe("/models/sub/");
    expect(loaderUtils.extractUrlBase("models/robot.gltf")).toBe("models/");
    expect(loaderUtils.extractUrlBase("robot.gltf")).toBe("./");
    expect(loaderUtils.extractUrlBase("")).toBe("./");
    expect(loaderUtils.extractUrlBase("/models/")).toBe("/models/");
  });

  test("extractUrlBase ignores slashes in the query string and fragment", () => {
    expect(loaderUtils.extractUrlBase("https://cdn.example.com/models/robot.gltf?redirect=/a/b")).toBe("https://cdn.example.com/models/");
    expect(loaderUtils.extractUrlBase("robot.gltf?path=a/b#c/d")).toBe("./");
  });

  test("resolveUrl appends a relative URL to the base", () => {
    const base = loaderUtils.extractUrlBase("https://cdn.example.com/models/robot.gltf");
    expect(loaderUtils.resolveUrl("robot.bin", base)).toBe("https://cdn.example.com/models/robot.bin");
    expect(loaderUtils.resolveUrl("textures/albedo.png?v=2", base)).toBe("https://cdn.example.com/models/textures/albedo.png?v=2");
    expect(loaderUtils.resolveUrl("robot.bin", "./")).toBe("./robot.bin");
    expect(loaderUtils.resolveUrl("robot.bin", "")).toBe("robot.bin");
  });

  test("resolveUrl joins a root-relative URL to the origin of an http(s) base", () => {
    expect(loaderUtils.resolveUrl("/shared/env.hdr", "https://cdn.example.com/models/deep/")).toBe("https://cdn.example.com/shared/env.hdr");
    expect(loaderUtils.resolveUrl("/shared/env.hdr", "http://localhost:5173/a/")).toBe("http://localhost:5173/shared/env.hdr");
    expect(loaderUtils.resolveUrl("/shared/env.hdr", "/models/")).toBe("/shared/env.hdr");
    expect(loaderUtils.resolveUrl("/shared/env.hdr", "models/")).toBe("/shared/env.hdr");
  });

  test("resolveUrl returns absolute, data and blob URLs unchanged", () => {
    const base = "https://cdn.example.com/models/";
    expect(loaderUtils.resolveUrl("https://other.example.com/a.png", base)).toBe("https://other.example.com/a.png");
    expect(loaderUtils.resolveUrl("HTTP://other.example.com/a.png", base)).toBe("HTTP://other.example.com/a.png");
    expect(loaderUtils.resolveUrl("//other.example.com/a.png", base)).toBe("//other.example.com/a.png");
    expect(loaderUtils.resolveUrl("data:application/octet-stream;base64,AAAA", base)).toBe("data:application/octet-stream;base64,AAAA");
    expect(loaderUtils.resolveUrl("blob:https://app.example.com/6f1c", base)).toBe("blob:https://app.example.com/6f1c");
  });

  test("resolveUrl resolves an empty or non-string URL to an empty string", () => {
    expect(loaderUtils.resolveUrl("", "https://cdn.example.com/models/")).toBe("");
    expect(loaderUtils.resolveUrl(undefined as never, "https://cdn.example.com/models/")).toBe("");
  });
});
