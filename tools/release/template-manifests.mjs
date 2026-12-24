import { existsSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';

/** Every template manifest in the repository, published or not: none may stay on an older Aura3D version. */
export function templateManifests(root) {
  return ['packages/create-aura3d/templates', 'templates'].flatMap((dir) => (existsSync(resolve(root, dir)) ? readdirSync(resolve(root, dir)) : []).sort()
    .map((name) => `${dir}/${name}/package.json`)
    .filter((path) => existsSync(resolve(root, path))));
}
