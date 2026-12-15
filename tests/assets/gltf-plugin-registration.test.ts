import { expect, it, vi } from "vitest";
import { GLTFLoader } from "../../packages/assets/src/GLTFLoader";
import { LoadContext } from "../../packages/assets/src/LoadContext";

const url = "data:model/gltf+json;base64," + Buffer.from(JSON.stringify({
  asset: { version: "2.0" },
  extensionsRequired: ["VENDOR_test"], extensionsUsed: ["VENDOR_test"],
  extensions: { VENDOR_test: { values: [77] } },
  nodes: [0, 0].map((index) => ({ extensions: { VENDOR_test: { index } } }))
})).toString("base64");

it("resolves a required extension once per document and isolates loader registrations", async () => {
  const loader = new GLTFLoader();
  const read = vi.fn((value: number) => ({ value }));
  const events: string[] = [];
  const unregister = loader.registerExtension("VENDOR_test", (parser) => ({
    async parse(payload) {
      events.push("test");
      expect(parser.results.get("VENDOR_base")).toBe(8);
      return Promise.all(parser.json.nodes!.map((node) => {
        const { index } = (node.extensions as { VENDOR_test: { index: number } }).VENDOR_test;
        return parser.resolve(String(index), () => read((payload as { values: number[] }).values[index]!));
      }));
    },
    afterLoad(asset) { expect(asset.extensionResults?.get("VENDOR_test")).toEqual([{ value: 77 }, { value: 77 }]); },
    dispose() { events.push("-test"); }
  }), { dependencies: ["VENDOR_base", "VENDOR_early"], order: -10 });
  for (const [name, order] of [["base", 1], ["early", 0]] as const) {
    loader.registerExtension("VENDOR_" + name, () => ({
      parse() { events.push(name); return 8; },
      dispose() { events.push("-" + name); }
    }), { order });
  }
  const asset = await loader.load({ url }, new LoadContext());
  expect(read).toHaveBeenCalledTimes(1);
  expect(asset.loaderDiagnostics?.extensionSupport?.unsupportedRequired).toEqual([]);
  unregister();
  unregister();
  loader.dispose(asset);
  loader.dispose(asset);
  expect(events).toEqual(["early", "base", "test", "-test", "-base", "-early"]);
  for (const instance of [loader, new GLTFLoader()]) {
    await expect(instance.load({ url }, new LoadContext())).rejects.toThrow(/Unsupported required/);
  }
});

it("releases pending plugins exactly once on abort", async () => {
  const controller = new AbortController();
  const dispose = vi.fn();
  const loader = new GLTFLoader();
  loader.registerExtension("VENDOR_test", () => ({
    parse() { queueMicrotask(() => controller.abort()); return new Promise(() => {}); },
    dispose
  }));
  await expect(loader.load({ url, signal: controller.signal }, new LoadContext())).rejects.toMatchObject({ name: "AbortError" });
  expect(dispose).toHaveBeenCalledOnce();
});

it("rejects missing dependencies and cycles before parsing", async () => {
  const loader = new GLTFLoader();
  const parse = vi.fn();
  loader.registerExtension("VENDOR_test", () => ({ parse }), { dependencies: ["OTHER"] });
  await expect(loader.load({ url }, new LoadContext())).rejects.toThrow(/Missing glTF plugin dependency/);
  loader.registerExtension("OTHER", () => ({ parse }), { dependencies: ["VENDOR_test"] });
  await expect(loader.load({ url }, new LoadContext())).rejects.toThrow(/Circular/);
  expect(parse).not.toHaveBeenCalled();
});
