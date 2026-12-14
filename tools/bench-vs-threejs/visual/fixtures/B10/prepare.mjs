// Run once per benchmark checkout, before either arm is built. No device-dependent resize.
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { NodeIO } from "@gltf-transform/core";
import { ALL_EXTENSIONS } from "@gltf-transform/extensions";
import { simplify, textureCompress, weld } from "@gltf-transform/functions";
import { MeshoptSimplifier } from "meshoptimizer";
import sharp from "sharp";

const source = fileURLToPath(new URL("../../../../../marketing/public/models/vesper-gt/coupe.glb", import.meta.url));
const hash = bytes => createHash("sha256").update(bytes).digest("hex");
export async function prepare(root) {
  const input = await readFile(source);
  if (hash(input) !== "9358bab1416189ab937484fab7b9953cc625e202e19ff6a244c4f65714ae841f") throw new Error("Vesper asset drift");
  const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
  const doc = await io.readBinary(input);
  const names = doc.getRoot().listMaterials().map(m => m.getName());
  await MeshoptSimplifier.ready;
  await doc.transform(
    textureCompress({ encoder: sharp, resize: [1024, 1024], targetFormat: "png" }),
    weld(),
    simplify({ simplifier: MeshoptSimplifier, ratio: 0.4, error: 0.001, lockBorder: true })
  );
  const result = await io.writeBinary(doc);
  const checked = (await io.readBinary(result)).getRoot();
  const slots = checked.listMeshes()[0].listPrimitives().map(p => p.getMaterial().getName());
  if (names.length !== 7 || names.some(name => !slots.includes(name)) ||
    checked.listTextures().some(t => t.getSize().some(v => v !== 1024))) throw new Error("invalid mobile derivative");
  if (result.length >= 5 * 1024 ** 2) throw new Error("mobile model alone exceeds critical transfer");
  const out = join(resolve(root), "models/vesper-gt/coupe-mobile.glb");
  await mkdir(dirname(out), { recursive: true });
  await writeFile(out, result);
  await writeFile(out + ".sha256", hash(result) + "\n");
  return { out, bytes: result.length, sha256: hash(result) };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (!process.argv[2]) throw new Error("prepare.mjs <served public directory>");
  console.log(await prepare(process.argv[2]));
}
