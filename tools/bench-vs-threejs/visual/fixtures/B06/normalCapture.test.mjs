import assert from "node:assert/strict";
import { test } from "node:test";
import { comparatorNormals } from "./normalCapture.mjs";

function fixture() {
  const source={side:2,alphaTest:0.5,map:{id:"locks"},opacity:1};
  const node={isMesh:true,material:source};
  const world={background:"studio",traverse:f=>f(node)};
  let disposed=0;
  const T={
    WebGLRenderTarget:class {
      constructor(w,h,options) {this.options=options;}
      setSize(w,h) {this.size=[w,h];}
      dispose(){disposed++;}
    },
    MeshStandardMaterial:class {
      constructor(settings){Object.assign(this,settings);}
      dispose(){disposed++;}
    },
    Color:class {}
  };
  const renderer={
    shadowMap:{enabled:true}, autoClear:true, alpha:0.7, target:"previous", color:"paper",
    getClearColor(){return {clone:()=>this.color};}, getClearAlpha(){return this.alpha;},
    setClearColor(color,alpha){this.color=color;this.alpha=alpha;},
    getRenderTarget(){return this.target;}, setRenderTarget(t){this.target=t;},
    getContext(){return {isContextLost:()=>false,getError:()=>0,NO_ERROR:0};}, clear(){},
    render(){
      assert.equal(world.background,null);
      assert.equal(this.shadowMap.enabled,false);
      assert.equal(this.target.options.internalFormat,"RGBA32F");
      assert.equal(this.target.options.samples,0);
      assert.equal(node.material.map,source.map);
      assert.equal(node.material.alphaTest,0.5);
      assert.equal(node.material.side,2);
      const shader={fragmentShader:"#include <alphatest_fragment>\n#include <normal_fragment_begin>"};
      node.material.onBeforeCompile(shader);
      assert.match(shader.fragmentShader,/normalize\(normal \* mat3\(viewMatrix\)\)/);
      assert.throws(()=>node.material.onBeforeCompile({fragmentShader:""}),/lacks/);
    },
    readRenderTargetPixels(target,x,y,w,h,data){
      assert.deepEqual(target.size,[1,2]);
      data.set([-1,0,0,1, 0,1,0,1]);
    }
  };
  const reader=comparatorNormals(T,renderer,world,{});
  function check(){
    assert.equal(node.material,source);
    assert.equal(world.background,"studio");
    assert.equal(renderer.shadowMap.enabled,true);
    assert.equal(renderer.target,"previous");
    assert.equal(renderer.autoClear,true);
    assert.equal(renderer.alpha,0.7);
    assert.equal(renderer.color,"paper");
  }
  return {reader,renderer,check,disposed:()=>disposed};
}

test("B06 normal control reads top-left signed XYZ and restores the active scene",()=>{
  const {reader,renderer,check,disposed}=fixture();
  assert.deepEqual(reader.read(1,2),Float32Array.of(0,1,0,-1,0,0));
  check();
  renderer.readRenderTargetPixels=()=>{throw new Error("device loss");};
  assert.throws(()=>reader.read(1,2),/device loss/);
  check();
  reader.dispose();
  assert.equal(disposed(),2);
});
