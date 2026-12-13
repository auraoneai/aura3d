# Remote diagnostic sources

Use an isolated remote GPU runner with public test content only. These are diagnostic listings. Record the actual backend, capture method and build provenance as specified in the [plan](../PR-1414-FULL-PARITY-AND-PRODUCTION.md). The route scripts print chunked screenshots separately.

## glass.mjs

```js
import {createAuraApp,scene,lights,camera,material,primitives} from '@aura3d/engine'
const [backend,kind,t,d]=location.search.slice(1).split(',')
const world=scene().background('#363951').camera(camera.perspective({position:[0,0,4],target:[0,0,0],fov:38})).add(lights.ambient({intensity:1}))
for(let i=-8;i<=8;i++)world.add(primitives.box({name:'line'+(i+8),size:[.35,4,.04],material:material.basic({color:i%2?'#fcfcfc':'#102545'})}).position(i*.35,0,-1.3))
world.add(primitives.sphere({name:'test',size:2,material:material[kind]({color:'#ffffff',roughness:.09,ior:1.5,transmission:+t,thickness:1.2,dispersion:+d})}))
let app=createAuraApp('#app',{scene:world,renderer:{backend,allowFallback:false},autoStart:false})
app.ready().then(async()=>{
 let times=[],frames=[],last=performance.now(),g=[],draw=[]
 for(let i=0;i<72;i++){
 await new Promise(requestAnimationFrame)
 let now=performance.now();frames.push(now-last);last=now;app.step(1/60);times.push(performance.now()-now)
 let x=app.diagnostics();g.push(x.renderer?.frameTiming?.gpuMs);draw.push(x.drawCalls)
 }
 let x=app.diagnostics();window.r={backend:x.renderer?.backend,draw,times,frames,g,elapsed:performance.now(),messages:x.messages?.length}
}).catch(e=>window.r={error:e.message})
```

## glass.cjs

```js
const {chromium}=require('playwright-core'),fs=require('fs'),http=require('http')
const html='<!doctype html><style>*{margin:0}#app{display:block;width:640px;height:360px}</style><canvas id=app width=640 height=360></canvas><script type=module src="/bundle.js"></script>'
const s=http.createServer((req,res)=>{let js=req.url==='/bundle.js';res.setHeader('Content-Type',js?'text/javascript':'text/html');res.end(js?fs.readFileSync('bundle.js'):html)}).listen(8789,'127.0.0.1')
;(async()=>{
const b=await chromium.launch({ignoreDefaultArgs:['--enable-unsafe-swiftshader','--disable-features'],executablePath:'/tmp/chrome-linux64/chrome',args:['--headless=new','--no-sandbox','--disable-dev-shm-usage','--enable-gpu','--ignore-gpu-blocklist','--enable-unsafe-webgpu','--enable-features=Vulkan','--use-angle=vulkan','--disable-vulkan-surface','--use-webgpu-adapter=default']})
for(let a of ['webgl2','webgpu'])for(let k of ['physical','studioGlass','glass'])for(let o of ['0,0','1,0','1,8']){
 let id=[a,k,o].join(','),p=await b.newPage({viewport:{width:640,height:360}}),errs=[]
 p.on('pageerror',e=>errs.push(e.message.slice(0,200)));p.on('console',e=>{if(e.type()==='error'||e.type()==='warning')errs.push(e.text().slice(0,180))})
 try{
 await p.goto('http://127.0.0.1:8789/?'+id,{timeout:40000})
 let adapter=await p.evaluate(async()=>{let gl=document.createElement('canvas').getContext('webgl2'),e=gl?.getExtension('WEBGL_debug_renderer_info'),gpu=await navigator.gpu?.requestAdapter();return [gl&&e&&gl.getParameter(e.UNMASKED_RENDERER_WEBGL),gpu?.info.vendor,gpu?.info.architecture,gpu?.info.isFallbackAdapter]})
 await p.waitForFunction(()=>window.r,null,{timeout:40000});let r=await p.evaluate(()=>window.r);await p.screenshot({path:id+'.png',timeout:12000})
 console.log(JSON.stringify({id,adapter,...r,errs:errs.slice(0,5)}))
 }catch(e){console.log(JSON.stringify({id,error:e.message.slice(0,170),errs:errs.slice(0,4)}));if(errs.length&&errs[0].includes('not a function'))break}
 await p.close()
}
await b.close();s.close()
})().catch(e=>{console.log(e.message);process.exit(1)})
```

## snap.mjs

```js
import {createAuraApp,scene,lights,camera,material,primitives} from '@aura3d/engine'
const [backend,kind,t,d]=location.search.slice(1).split(',')
const world=scene().background('#363951').camera(camera.perspective({position:[0,0,4],target:[0,0,0],fov:38})).add(lights.ambient({intensity:1}))
for(let i=-8;i<=8;i++)world.add(primitives.box({name:'line'+(i+8),size:[.35,4,.04],material:material.basic({color:i%2?'#fcfcfc':'#102545'})}).position(i*.35,0,-1.3))
world.add(primitives.sphere({name:'test',size:2,material:material[kind]({color:'#ffffff',roughness:.09,ior:1.5,transmission:+t,thickness:1.2,dispersion:+d})}))
let app=createAuraApp('#app',{scene:world,renderer:{backend,allowFallback:false},autoStart:false})
app.ready().then(async()=>{
 let times=[],frames=[],last=performance.now(),g=[],draw=[]
 for(let i=0;i<35;i++){
 await new Promise(requestAnimationFrame)
 let now=performance.now();frames.push(now-last);last=now;app.step(1/60);times.push(performance.now()-now)
 let x=app.diagnostics();g.push(x.renderer?.frameTiming?.gpuMs);draw.push(x.drawCalls)
 }
 let x=app.diagnostics();window.r={pic:document.querySelector("canvas").toDataURL(),backend:x.renderer?.backend,draw,times,frames,g,elapsed:performance.now(),messages:x.messages?.length}
}).catch(e=>window.r={error:e.message})
```

## snap.cjs

```js
const {chromium}=require('playwright-core'),fs=require('fs'),http=require('http')
const html='<!doctype html><style>*{margin:0}#app{display:block;width:640px;height:360px}</style><canvas id=app width=640 height=360></canvas><script type=module src="/bundle.js"></script>'
const s=http.createServer((req,res)=>{let js=req.url==='/bundle.js';res.setHeader('Content-Type',js?'text/javascript':'text/html');res.end(js?fs.readFileSync('bundle.js'):html)}).listen(8789,'127.0.0.1')
;(async()=>{
const b=await chromium.launch({ignoreDefaultArgs:['--enable-unsafe-swiftshader','--disable-features'],executablePath:'/tmp/chrome-linux64/chrome',args:['--headless=new','--no-sandbox','--disable-dev-shm-usage','--enable-gpu','--ignore-gpu-blocklist','--enable-unsafe-webgpu','--enable-features=Vulkan','--use-angle=vulkan','--disable-vulkan-surface','--use-webgpu-adapter=default']})
for(let a of ['webgpu'])for(let k of ['physical','studioGlass','glass'])for(let o of ['0,0','1,0','1,8']){
 let id=[a,k,o].join(','),p=await b.newPage({viewport:{width:640,height:360}}),errs=[]
 p.on('pageerror',e=>errs.push(e.message.slice(0,200)));p.on('console',e=>{if(e.type()==='error'||e.type()==='warning')errs.push(e.text().slice(0,1800))})
 try{
 await p.goto('http://127.0.0.1:8789/?'+id,{timeout:40000})
 let adapter=await p.evaluate(async()=>{let gl=document.createElement('canvas').getContext('webgl2'),e=gl?.getExtension('WEBGL_debug_renderer_info'),gpu=await navigator.gpu?.requestAdapter();return [gl&&e&&gl.getParameter(e.UNMASKED_RENDERER_WEBGL),gpu?.info.vendor,gpu?.info.architecture,gpu?.info.isFallbackAdapter]})
 await p.waitForFunction(()=>window.r,null,{timeout:40000});let r=await p.evaluate(()=>window.r);fs.writeFileSync(id+'.png',Buffer.from(r.pic.split(',')[1],'base64'));delete r.pic
 console.log(JSON.stringify({id,adapter,...r,errs:errs.slice(0,5)}))
 }catch(e){console.log(JSON.stringify({id,error:e.message.slice(0,170),errs:errs.slice(0,4)}));if(errs.length&&errs[0].includes('not a function'))break}
 await p.close()
}
await b.close();s.close()
})().catch(e=>{console.log(e.message);process.exit(1)})
```

## paired.mjs

```js
import {createAuraApp,scene,lights,camera,material,primitives} from '@aura3d/engine'
const [backend,kind,t,d]=location.search.slice(1).split(',')
const world=scene().background('#363951').camera(camera.perspective({position:[0,0,4],target:[0,0,0],fov:38})).add(lights.ambient({intensity:1}))
for(let i=-8;i<=8;i++)world.add(primitives.box({name:'line'+(i+8),size:[.35,4,.04],material:material.basic({color:i%2?'#fcfcfc':'#102545'})}).position(i*.35,0,-1.3))
world.add(primitives.sphere({name:'test',size:2,material:material[kind]({color:'#ffffff',roughness:.09,ior:1.5,transmission:+t,thickness:+t?1.2:0,dispersion:+d})}))
let app=createAuraApp('#app',{scene:world,renderer:{backend,allowFallback:false},autoStart:false})
app.ready().then(async()=>{
 let times=[],frames=[],last=performance.now(),g=[],draw=[]
 for(let i=0;i<35;i++){
 await new Promise(requestAnimationFrame)
 let now=performance.now();frames.push(now-last);last=now;app.step(1/60);times.push(performance.now()-now)
 let x=app.diagnostics();g.push(x.renderer?.frameTiming?.gpuMs);draw.push(x.drawCalls)
 }
 let x=app.diagnostics();window.r={pic:document.querySelector("canvas").toDataURL(),backend:x.renderer?.backend,draw,times,frames,g,elapsed:performance.now(),messages:x.messages?.length}
}).catch(e=>window.r={error:e.message})
```

## paired.cjs

```js
const {chromium}=require('playwright-core'),fs=require('fs'),http=require('http')
const html='<!doctype html><style>*{margin:0}#app{display:block;width:640px;height:360px}</style><canvas id=app width=640 height=360></canvas><script type=module src="/bundle.js"></script>'
const s=http.createServer((req,res)=>{let js=req.url==='/bundle.js';res.setHeader('Content-Type',js?'text/javascript':'text/html');res.end(js?fs.readFileSync('bundle.js'):html)}).listen(8789,'127.0.0.1')
;(async()=>{
const b=await chromium.launch({ignoreDefaultArgs:['--enable-unsafe-swiftshader','--disable-features'],executablePath:'/tmp/chrome-linux64/chrome',args:['--headless=new','--no-sandbox','--disable-dev-shm-usage','--enable-gpu','--ignore-gpu-blocklist','--enable-unsafe-webgpu','--enable-features=Vulkan','--use-angle=vulkan','--disable-vulkan-surface','--use-webgpu-adapter=default']})
for(let a of ['webgl2','webgpu'])for(let k of ['physical','studioGlass','glass'])for(let o of ['0,0','1,0','1,8']){
 if(a==='webgpu'&&o!=='0,0')continue; let id=[a,k,o].join(','),p=await b.newPage({viewport:{width:640,height:360}}),errs=[]
 p.on('pageerror',e=>errs.push(e.message.slice(0,200)));p.on('console',e=>{if(e.type()==='error'||e.type()==='warning')errs.push(e.text().slice(0,1800))})
 try{
 await p.goto('http://127.0.0.1:8789/?'+id,{timeout:40000})
 let adapter=await p.evaluate(async()=>{let gl=document.createElement('canvas').getContext('webgl2'),e=gl?.getExtension('WEBGL_debug_renderer_info'),gpu=await navigator.gpu?.requestAdapter();return [gl&&e&&gl.getParameter(e.UNMASKED_RENDERER_WEBGL),gpu?.info.vendor,gpu?.info.architecture,gpu?.info.isFallbackAdapter]})
 await p.waitForFunction(()=>window.r,null,{timeout:40000});let r=await p.evaluate(()=>window.r);fs.writeFileSync(id+'.png',Buffer.from(r.pic.split(',')[1],'base64'));delete r.pic
 console.log(JSON.stringify({id,adapter,...r,errs:errs.slice(0,5)}))
 }catch(e){console.log(JSON.stringify({id,error:e.message.slice(0,170),errs:errs.slice(0,4)}));if(errs.length&&errs[0].includes('not a function'))break}
 await p.close()
}
await b.close();s.close()
})().catch(e=>{console.log(e.message);process.exit(1)})
```

## omit.mjs

```js
import {createAuraApp,scene,lights,camera,material,primitives} from '@aura3d/engine'
const [backend,kind,t,d]=location.search.slice(1).split(',')
const world=scene().background('#363951').camera(camera.perspective({position:[0,0,4],target:[0,0,0],fov:38})).add(lights.ambient({intensity:1}))
for(let i=-8;i<=8;i++)world.add(primitives.box({name:'line'+(i+8),size:[.35,4,.04],material:material.basic({color:i%2?'#fcfcfc':'#102545'})}).position(i*.35,0,-1.3))
world.add(primitives.sphere({name:'test',size:2,material:material[kind]({color:'#ffffff',roughness:.09,ior:1.5,transmission:+t,dispersion:+d})}))
let app=createAuraApp('#app',{scene:world,renderer:{backend,allowFallback:false},autoStart:false})
app.ready().then(async()=>{
 let times=[],frames=[],last=performance.now(),g=[],draw=[]
 for(let i=0;i<12;i++){
 await new Promise(requestAnimationFrame)
 let now=performance.now();frames.push(now-last);last=now;app.step(1/60);times.push(performance.now()-now)
 let x=app.diagnostics();g.push(x.renderer?.frameTiming?.gpuMs);draw.push(x.drawCalls)
 }
 let x=app.diagnostics();window.r={pic:document.querySelector("canvas").toDataURL(),backend:x.renderer?.backend,draw,times,frames,g,elapsed:performance.now(),messages:x.messages?.length}
}).catch(e=>window.r={error:e.message})
```

## omit.cjs

```js
const {chromium}=require('playwright-core'),fs=require('fs'),http=require('http')
const html='<!doctype html><style>*{margin:0}#app{display:block;width:640px;height:360px}</style><canvas id=app width=640 height=360></canvas><script type=module src="/bundle.js"></script>'
const s=http.createServer((req,res)=>{let js=req.url==='/bundle.js';res.setHeader('Content-Type',js?'text/javascript':'text/html');res.end(js?fs.readFileSync('bundle.js'):html)}).listen(8789,'127.0.0.1')
;(async()=>{
const b=await chromium.launch({ignoreDefaultArgs:['--enable-unsafe-swiftshader','--disable-features'],executablePath:'/tmp/chrome-linux64/chrome',args:['--headless=new','--no-sandbox','--disable-dev-shm-usage','--enable-gpu','--ignore-gpu-blocklist','--enable-unsafe-webgpu','--enable-features=Vulkan','--use-angle=vulkan','--disable-vulkan-surface','--use-webgpu-adapter=default']})
for(let a of ['webgpu'])for(let k of ['physical','studioGlass','glass'])for(let o of ['0,0']){
 let id=[a,k,o].join(','),p=await b.newPage({viewport:{width:640,height:360}}),errs=[]
 p.on('pageerror',e=>errs.push(e.message.slice(0,200)));p.on('console',e=>{if(e.type()==='error'||e.type()==='warning')errs.push(e.text().slice(0,1800))})
 try{
 await p.goto('http://127.0.0.1:8789/?'+id,{timeout:40000})
 let adapter=await p.evaluate(async()=>{let gl=document.createElement('canvas').getContext('webgl2'),e=gl?.getExtension('WEBGL_debug_renderer_info'),gpu=await navigator.gpu?.requestAdapter();return [gl&&e&&gl.getParameter(e.UNMASKED_RENDERER_WEBGL),gpu?.info.vendor,gpu?.info.architecture,gpu?.info.isFallbackAdapter]})
 await p.waitForFunction(()=>window.r,null,{timeout:40000});let r=await p.evaluate(()=>window.r);fs.writeFileSync(id+'.png',Buffer.from(r.pic.split(',')[1],'base64'));delete r.pic
 console.log(JSON.stringify({id,adapter,...r,errs:errs.slice(0,5)}))
 }catch(e){console.log(JSON.stringify({id,error:e.message.slice(0,170),errs:errs.slice(0,4)}));if(errs.length&&errs[0].includes('not a function'))break}
 await p.close()
}
await b.close();s.close()
})().catch(e=>{console.log(e.message);process.exit(1)})
```

## real.cjs

```js
const {chromium}=require('playwright-core'), cp=require('child_process'),fs=require('fs'),crypto=require('crypto');
function rec(k,v){console.log('A14 '+k+' '+JSON.stringify(v))}
async function main(){
const routes=['vesper-gt','showcase-vault-breakers','showcase-bunker-zero','showcase-aura-links-3d','showcase-tidebound','ember-courier','showcase-heatsink','showcase-iron-crown','showcase-cross-hop','showcase-pips-big-leap']
const base='https://aura3d.auraone.ai/apps/'
let b
for(let a of [['--enable-features=Vulkan','--use-angle=vulkan','--disable-vulkan-surface','--use-webgpu-adapter=default']]){
 try{
 b=await chromium.launch({ignoreDefaultArgs:['--enable-unsafe-swiftshader','--disable-features'],executablePath:'/tmp/chrome-linux64/chrome',args:['--headless=new','--no-sandbox','--disable-dev-shm-usage','--enable-gpu','--ignore-gpu-blocklist','--enable-unsafe-webgpu',...a]})
 let p=await b.newPage();await p.goto('https://aura3d.auraone.ai/robots.txt',{timeout:15000})
 let info=await p.evaluate(async()=>{let gl=document.createElement('canvas').getContext('webgl2'),e=gl?.getExtension('WEBGL_debug_renderer_info'),gpu=await navigator.gpu?.requestAdapter();return [gl&&e&&gl.getParameter(e.UNMASKED_RENDERER_WEBGL),gpu?.info.vendor,gpu?.info.architecture,gpu?.info.isFallbackAdapter]})
 rec('hardware',[b.version(),a,info]);await p.close()
 if(info[1]==="nvidia"&&/nvidia/i.test(info[0])&&!/swiftshader/i.test(info[0]))break
 }catch(e){rec('err',e.message.slice(0,220))}
 await b?.close();b=null;
}
if(!b)return
for(let [i,r] of routes.concat(['showcase-iron-crown','showcase-tidebound']).entries()){
 let width=i===9?390:960,height=i===9?844:540,p=await b.newPage({viewport:{width,height},deviceScaleFactor:1}),err=[],failed=[],url=base+r+'/'+(i>9?'?backend=webgl2':'')
 try{
 const c=await p.context().newCDPSession(p); await c.send('Performance.enable')
 p.on('pageerror',e=>err.push(String(e.message).slice(0,130)));p.on('response',x=>{if(x.status()>=400)failed.push(x.status()+':'+x.url().split('?')[0].slice(-65))})
 await p.addInitScript(()=>{
 const m=window.__a14={calls:0,gl:0,w:0,gpu:[],firstDraw:0,adapter:[],back:[]};
 for(let [obj,methods,key] of [[globalThis.WebGL2RenderingContext,['drawArrays','drawElements','drawArraysInstanced','drawElementsInstanced'],'gl'],[globalThis.GPURenderPassEncoder,['draw','drawIndexed','drawIndirect','drawIndexedIndirect'],'w']]){
 if(obj)for(let k of methods){const f=obj.prototype[k];obj.prototype[k]=function(...a){m.firstDraw ||= performance.now();m.calls++;m[key]++;return f.apply(this,a)}}}
 const orig=HTMLCanvasElement.prototype.getContext; HTMLCanvasElement.prototype.getContext=function(...a){const ctx=orig.apply(this,a);if(ctx&&['webgpu','webgl2'].includes(a[0])&&!m.back.includes(a[0]))m.back.push(a[0]);return ctx}
 if(globalThis.GPU){let fn=GPU.prototype.requestAdapter;GPU.prototype.requestAdapter=async function(...a){let x=await fn.apply(this,a);if(x)m.adapter.push([x.info.vendor,x.info.architecture,x.info.isFallbackAdapter]);return x}}
 })
 let res=await p.goto(url,{waitUntil:'domcontentloaded',timeout:30000});let sha=crypto.createHash('sha256').update(await res.body()).digest('hex')
 await p.waitForFunction(()=>window.__a14.calls>0,null,{timeout:17000}).catch(()=>{});await p.waitForTimeout(5500)
 if(i===7||i===10)await p.getByText('Quick Bout',{exact:true}).first().click({timeout:2000}).catch(()=>{})
 const get=async()=>Object.fromEntries((await c.send('Performance.getMetrics')).metrics.map(x=>[x.name,x.value]))
 let x=await get(),nv=cp.spawn('nvidia-smi',['--query-gpu=utilization.gpu,memory.used','--format=csv,noheader,nounits','-lms','250']),samples='';nv.stdout.on('data',d=>samples+=d)
 let probe=await p.evaluate(async()=>{
 let m=window.__a14,t=[],calls=[],last=m.calls,start=performance.now()
 await new Promise(done=>{function go(ts){t.push(ts);calls.push(m.calls-last);last=m.calls;if(t.length>=121||performance.now()-start>6000)done();else requestAnimationFrame(go)}requestAnimationFrame(go)})
 return {...m,interval:t.slice(1).map((v,i)=>Math.round((v-t[i])*10)/10),draws:calls.slice(1),js:[...document.scripts].filter(x=>x.type==='module').map(x=>x.src.split('/').pop()),load:performance.getEntriesByType('navigation')[0]?.loadEventEnd,bytes:performance.getEntriesByType('resource').reduce((s,v)=>s+v.transferSize,0),canvas:[...document.querySelectorAll('canvas')].map(c=>[c.width,c.height])}
 })
 nv.kill();let y=await get()
 rec('sample',{i,r,url,width,height,sha,final:p.url(),...probe,taskMs:(y.TaskDuration-x.TaskDuration)*1000,elapsedMs:(y.Timestamp-x.Timestamp)*1000,heap:y.JSHeapUsedSize,nv:samples.trim(),err:err.slice(0,4),failed:failed.slice(0,4)})
 for(let j=0;j<2;j++){
 let jpg=await p.screenshot({type:'jpeg',quality:90,timeout:20000});let t=jpg.toString('base64');for(let k=0;k<t.length;k+=900)console.log('PIC'+i+'_'+j+' '+k+' '+t.slice(k,k+900));await p.waitForTimeout(350)
 }
 }catch(e){rec('fail',[i,e.message.slice(0,260)])}
 await p.close({runBeforeUnload:false})
}
await b.close()
}
main().then(()=>process.exit(0)).catch(e=>{console.log('exception',e.message);process.exit(1)})
```

## fast.cjs

```js
const {chromium}=require('playwright-core'), cp=require('child_process'),fs=require('fs'),crypto=require('crypto');
function rec(k,v){console.log('A14 '+k+' '+JSON.stringify(v))}
async function main(){
const routes=['vesper-gt','showcase-vault-breakers','showcase-bunker-zero','showcase-aura-links-3d','showcase-tidebound','ember-courier','showcase-heatsink','showcase-iron-crown','showcase-cross-hop','showcase-pips-big-leap']
const base='https://aura3d.auraone.ai/apps/'
let b
for(let a of [['--enable-features=Vulkan','--use-angle=vulkan','--disable-vulkan-surface','--use-webgpu-adapter=default']]){
 try{
 b=await chromium.launch({ignoreDefaultArgs:['--enable-unsafe-swiftshader','--disable-features'],executablePath:'/tmp/chrome-linux64/chrome',args:['--headless=new','--no-sandbox','--disable-dev-shm-usage','--enable-gpu','--ignore-gpu-blocklist','--enable-unsafe-webgpu',...a]})
 let p=await b.newPage();await p.goto('https://aura3d.auraone.ai/robots.txt',{timeout:15000})
 let info=await p.evaluate(async()=>{let gl=document.createElement('canvas').getContext('webgl2'),e=gl?.getExtension('WEBGL_debug_renderer_info'),gpu=await navigator.gpu?.requestAdapter();return [gl&&e&&gl.getParameter(e.UNMASKED_RENDERER_WEBGL),gpu?.info.vendor,gpu?.info.architecture,gpu?.info.isFallbackAdapter]})
 rec('hardware',[b.version(),a,info]);await p.close()
 if(info[1]==="nvidia"&&/nvidia/i.test(info[0])&&!/swiftshader/i.test(info[0]))break
 }catch(e){rec('err',e.message.slice(0,220))}
 await b?.close();b=null;
}
if(!b)return
for(let [i,r] of routes.concat(['showcase-iron-crown','showcase-tidebound']).entries()){
 if(![9,2,3,4,7,6,8].includes(i))continue; let width=i===9?390:960,height=i===9?844:540,p=await b.newPage({viewport:{width,height},deviceScaleFactor:1}),err=[],failed=[],url=base+r+'/'+(i>9?'?backend=webgl2':'')
 try{
 const c=await p.context().newCDPSession(p); await c.send('Performance.enable')
 p.on('pageerror',e=>err.push(String(e.message).slice(0,130)));p.on('response',x=>{if(x.status()>=400)failed.push(x.status()+':'+x.url().split('?')[0].slice(-65))})
 await p.addInitScript(()=>{
 Object.defineProperty(Navigator.prototype,"gpu",{get(){return undefined},configurable:true}); const m=window.__a14={calls:0,gl:0,w:0,gpu:[],firstDraw:0,adapter:[],back:[]};
 for(let [obj,methods,key] of [[globalThis.WebGL2RenderingContext,['drawArrays','drawElements','drawArraysInstanced','drawElementsInstanced'],'gl'],[globalThis.GPURenderPassEncoder,['draw','drawIndexed','drawIndirect','drawIndexedIndirect'],'w']]){
 if(obj)for(let k of methods){const f=obj.prototype[k];obj.prototype[k]=function(...a){m.firstDraw ||= performance.now();m.calls++;m[key]++;return f.apply(this,a)}}}
 const orig=HTMLCanvasElement.prototype.getContext; HTMLCanvasElement.prototype.getContext=function(...a){const ctx=orig.apply(this,a);if(ctx&&['webgpu','webgl2'].includes(a[0])&&!m.back.includes(a[0]))m.back.push(a[0]);return ctx}
 if(globalThis.GPU){let fn=GPU.prototype.requestAdapter;GPU.prototype.requestAdapter=async function(...a){let x=await fn.apply(this,a);if(x)m.adapter.push([x.info.vendor,x.info.architecture,x.info.isFallbackAdapter]);return x}}
 })
 let res=await p.goto(url,{waitUntil:'domcontentloaded',timeout:30000});let sha=crypto.createHash('sha256').update(await res.body()).digest('hex')
 await p.waitForFunction(()=>window.__a14.calls>0,null,{timeout:17000}).catch(()=>{});await p.waitForTimeout(1800)
 if(i===7||i===10)await p.getByText('Quick Bout',{exact:true}).first().click({timeout:2000}).catch(()=>{})
 const get=async()=>Object.fromEntries((await c.send('Performance.getMetrics')).metrics.map(x=>[x.name,x.value]))
 let x=await get(),nv=cp.spawn('nvidia-smi',['--query-gpu=utilization.gpu,memory.used','--format=csv,noheader,nounits','-lms','250']),samples='';nv.stdout.on('data',d=>samples+=d)
 let probe=await p.evaluate(async()=>{
 let m=window.__a14,t=[],calls=[],last=m.calls,start=performance.now()
 await new Promise(done=>{function go(ts){t.push(ts);calls.push(m.calls-last);last=m.calls;if(t.length>=45||performance.now()-start>3500)done();else requestAnimationFrame(go)}requestAnimationFrame(go)})
 return {...m,interval:t.slice(1).map((v,i)=>Math.round((v-t[i])*10)/10),draws:calls.slice(1),js:[...document.scripts].filter(x=>x.type==='module').map(x=>x.src.split('/').pop()),load:performance.getEntriesByType('navigation')[0]?.loadEventEnd,bytes:performance.getEntriesByType('resource').reduce((s,v)=>s+v.transferSize,0),canvas:[...document.querySelectorAll('canvas')].map(c=>[c.width,c.height])}
 })
 nv.kill();let y=await get()
 rec('sample',{i,r,url,width,height,sha,final:p.url(),...probe,taskMs:(y.TaskDuration-x.TaskDuration)*1000,elapsedMs:(y.Timestamp-x.Timestamp)*1000,heap:y.JSHeapUsedSize,nv:samples.trim(),err:err.slice(0,4),failed:failed.slice(0,4)})
 for(let j=0;j<2;j++){
 let jpg=await p.screenshot({type:'jpeg',quality:90,timeout:20000});let t=jpg.toString('base64');for(let k=0;k<t.length;k+=900)console.log('PIC'+i+'_'+j+' '+k+' '+t.slice(k,k+900));await p.waitForTimeout(350)
 }
 }catch(e){rec('fail',[i,e.message.slice(0,260)])}
 await p.close({runBeforeUnload:false})
}
await b.close()
}
main().then(()=>process.exit(0)).catch(e=>{console.log('exception',e.message);process.exit(1)})
```

## mobile.cjs

```js
const {chromium}=require('playwright-core'), cp=require('child_process'),fs=require('fs'),crypto=require('crypto');
function rec(k,v){console.log('A14 '+k+' '+JSON.stringify(v))}
async function main(){
const routes=['vesper-gt','showcase-vault-breakers','showcase-bunker-zero','showcase-aura-links-3d','showcase-tidebound','ember-courier','showcase-heatsink','showcase-iron-crown','showcase-cross-hop','showcase-pips-big-leap']
const base='https://aura3d.auraone.ai/apps/'
let b
for(let a of [['--enable-features=Vulkan','--use-angle=vulkan','--disable-vulkan-surface','--use-webgpu-adapter=default']]){
 try{
 b=await chromium.launch({ignoreDefaultArgs:['--enable-unsafe-swiftshader','--disable-features'],executablePath:'/tmp/chrome-linux64/chrome',args:['--headless=new','--no-sandbox','--disable-dev-shm-usage','--enable-gpu','--ignore-gpu-blocklist','--enable-unsafe-webgpu',...a]})
 let p=await b.newPage();await p.goto('https://aura3d.auraone.ai/robots.txt',{timeout:15000})
 let info=await p.evaluate(async()=>{let gl=document.createElement('canvas').getContext('webgl2'),e=gl?.getExtension('WEBGL_debug_renderer_info'),gpu=await navigator.gpu?.requestAdapter();return [gl&&e&&gl.getParameter(e.UNMASKED_RENDERER_WEBGL),gpu?.info.vendor,gpu?.info.architecture,gpu?.info.isFallbackAdapter]})
 rec('hardware',[b.version(),a,info]);await p.close()
 if(info[1]==="nvidia"&&/nvidia/i.test(info[0])&&!/swiftshader/i.test(info[0]))break
 }catch(e){rec('err',e.message.slice(0,220))}
 await b?.close();b=null;
}
if(!b)return
for(let [i,r] of routes.concat(['showcase-iron-crown','showcase-tidebound']).entries()){
 if(![9].includes(i))continue; let width=i===9?390:960,height=i===9?844:540,p=await b.newPage({viewport:{width,height},deviceScaleFactor:1}),err=[],failed=[],url=base+r+'/'+(i>9?'?backend=webgl2':'')
 try{
 const c=await p.context().newCDPSession(p); await c.send('Performance.enable')
 p.on('pageerror',e=>err.push(String(e.message).slice(0,130)));p.on('response',x=>{if(x.status()>=400)failed.push(x.status()+':'+x.url().split('?')[0].slice(-65))})
 await p.addInitScript(()=>{
 Object.defineProperty(Navigator.prototype,"gpu",{get(){return undefined},configurable:true}); const m=window.__a14={calls:0,gl:0,w:0,gpu:[],firstDraw:0,adapter:[],back:[]};
 for(let [obj,methods,key] of [[globalThis.WebGL2RenderingContext,['drawArrays','drawElements','drawArraysInstanced','drawElementsInstanced'],'gl'],[globalThis.GPURenderPassEncoder,['draw','drawIndexed','drawIndirect','drawIndexedIndirect'],'w']]){
 if(obj)for(let k of methods){const f=obj.prototype[k];obj.prototype[k]=function(...a){m.firstDraw ||= performance.now();m.calls++;m[key]++;return f.apply(this,a)}}}
 const orig=HTMLCanvasElement.prototype.getContext; HTMLCanvasElement.prototype.getContext=function(...a){const ctx=orig.apply(this,a);if(ctx&&['webgpu','webgl2'].includes(a[0])&&!m.back.includes(a[0]))m.back.push(a[0]);return ctx}
 if(globalThis.GPU){let fn=GPU.prototype.requestAdapter;GPU.prototype.requestAdapter=async function(...a){let x=await fn.apply(this,a);if(x)m.adapter.push([x.info.vendor,x.info.architecture,x.info.isFallbackAdapter]);return x}}
 })
 let res=await p.goto(url,{waitUntil:'domcontentloaded',timeout:30000});let sha=crypto.createHash('sha256').update(await res.body()).digest('hex')
 await p.waitForFunction(()=>window.__a14.calls>0,null,{timeout:9000}).catch(()=>{});await p.waitForTimeout(1800)
 if(i===7||i===10)await p.getByText('Quick Bout',{exact:true}).first().click({timeout:2000}).catch(()=>{})
 const get=async()=>Object.fromEntries((await c.send('Performance.getMetrics')).metrics.map(x=>[x.name,x.value]))
 let x=await get(),nv=cp.spawn('nvidia-smi',['--query-gpu=utilization.gpu,memory.used','--format=csv,noheader,nounits','-lms','250']),samples='';nv.stdout.on('data',d=>samples+=d)
 let probe=await p.evaluate(async()=>{
 let m=window.__a14,t=[],calls=[],last=m.calls,start=performance.now()
 await new Promise(done=>{function go(ts){t.push(ts);calls.push(m.calls-last);last=m.calls;if(t.length>=45||performance.now()-start>3500)done();else requestAnimationFrame(go)}requestAnimationFrame(go)})
 return {...m,interval:t.slice(1).map((v,i)=>Math.round((v-t[i])*10)/10),draws:calls.slice(1),js:[...document.scripts].filter(x=>x.type==='module').map(x=>x.src.split('/').pop()),load:performance.getEntriesByType('navigation')[0]?.loadEventEnd,bytes:performance.getEntriesByType('resource').reduce((s,v)=>s+v.transferSize,0),canvas:[...document.querySelectorAll('canvas')].map(c=>[c.width,c.height])}
 })
 nv.kill();let y=await get()
 rec('sample',{i,r,url,width,height,sha,final:p.url(),...probe,taskMs:(y.TaskDuration-x.TaskDuration)*1000,elapsedMs:(y.Timestamp-x.Timestamp)*1000,heap:y.JSHeapUsedSize,nv:samples.trim(),err:err.slice(0,4),failed:failed.slice(0,4)})
 for(let j=0;j<2;j++){
 let jpg=await p.screenshot({type:'jpeg',quality:90,timeout:8000});let t=jpg.toString('base64');for(let k=0;k<t.length;k+=900)console.log('PIC'+i+'_'+j+' '+k+' '+t.slice(k,k+900));await p.waitForTimeout(350)
 }
 }catch(e){rec('fail',[i,e.message.slice(0,260)])}
 await p.close({runBeforeUnload:false})
}
await b.close()
}
main().then(()=>process.exit(0)).catch(e=>{console.log('exception',e.message);process.exit(1)})
```
