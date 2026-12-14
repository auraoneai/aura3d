import * as animation from "./ports.animation.js";
import * as audio from "./ports.audio.js";
import * as buffer from "./ports.buffer.js";
import * as controls from "./ports.controls.js";
import * as formats from "./ports.formats.js";
import * as geo from "./ports.geo.js";
import * as helpers from "./ports.helpers.js";
import * as instance from "./ports.instance.js";
import * as light from "./ports.light.js";
import * as line from "./ports.line.js";
import * as load from "./ports.load.js";
import * as post from "./ports.post.js";
import * as special from "./ports.special.js";
import * as targets from "./ports.targets.js";
import * as texture from "./ports.texture.js";
import * as tracks from "./ports.tracks.js";

interface Port {
  target: string;
  engineImport: string;
  engineImportFrom?: string;
  extraImports?: readonly string[];
  note: string;
}
interface Family {
  ports: Record<string, Port>;
  emitPort(construct: string, args: string): string | null;
}
const families: Record<string, Family> = { animation, audio, buffer, controls, formats, geo, helpers, instance, light, line, load, post, special, targets, texture, tracks };
const byName = new Map<string, { family: string; port: Port; emit: Family["emitPort"] }>();
for (const [family, { ports, emitPort }] of Object.entries(families)) {
  for (const [name, port] of Object.entries(ports)) {
    if (byName.has(name)) throw new Error(`Duplicate migration adapter for ${name}`);
    byName.set(name, { family, port, emit: emitPort });
  }
}
export function constructorPort(construct: string) {
  return byName.get(construct);
}
export function portEntry(construct: string) {
  const adapter = constructorPort(construct);
  if (!adapter) throw new Error(`Missing constructor adapter for ${construct}`);
  return { ...adapter.port, test: `tests/fixtures/migrate-three/cases.${adapter.family}.mjs#${construct}` };
}
