// Guest games are site releases, separate from the source examples published to npm.
// Seed a release with AURA3D_SUPER_DARIO_DIR. Later builds can recover the same
// bytes from the site's published release. Never execute downloaded game code.
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
const marketing=dirname(dirname(fileURLToPath(import.meta.url)));
const route="apps/showcase-super-dario/";
const base="https://aura3d.pages.dev/"+route;
const target=join(marketing,"dist",route);
const input=process.env.AURA3D_SUPER_DARIO_DIR;
const files=JSON.parse(await readFile(join(marketing,"featured/super-dario.json"),"utf8"));
const sha256=b=>createHash("sha256").update(b).digest("hex");
async function published(file){
  const url=base+(file==="index.html"?"":file);
  for(let attempt=1;attempt<=3;attempt++){
    try{
      const res=await fetch(url,{signal:AbortSignal.timeout(90000),redirect:"error"});
      if(!res.ok)throw Error(url+" returned "+res.status);
      return Buffer.from(await res.arrayBuffer());
    }catch(error){
      if(attempt===3)throw error;
      await new Promise(resolve=>setTimeout(resolve,1000*attempt));
    }
  }
}
const staged=await Promise.all(Object.entries(files).map(async ([name,hash])=>{
  if(!/^[\w.-]+$/.test(name)||name.startsWith("."))throw Error("Invalid guest asset name");
  const data=input?await readFile(join(input,name)):await published(name);
  if(sha256(data)!==hash)throw Error("Super Dario asset mismatch for "+name);
  return [name,data];
}));
await mkdir(target,{recursive:true});
for(const [name,data] of staged)await writeFile(join(target,name),data);
console.log("Staged "+staged.length+" verified Super Dario files at "+route);
