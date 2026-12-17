import assert from 'node:assert/strict';
import * as T from 'three';
import {applyFinish,configureFinishQuality,createInspectionFinishes} from '../src/finishes.js';

const workshop=new T.Mesh(new T.BoxGeometry(20,20,320));
configureFinishQuality(true);
applyFinish(workshop,{name:'C2-3-0-018 长梁'});
assert.equal(workshop.material.type,'MeshStandardMaterial');
const occurrence=new T.Mesh(workshop.geometry,workshop.material);
occurrence.scale.setScalar(.0004);
const owned=createInspectionFinishes();
const part=owned.forMesh(occurrence), second=owned.forMesh(occurrence);
assert.equal(part.material.type,'MeshPhysicalMaterial');
assert.notEqual(part.material,workshop.material);
assert.notEqual(part.geometry,workshop.geometry);
assert.equal(workshop.geometry.hasAttribute('finishMm'),false);
assert.ok(part.geometry.hasAttribute('finishMm'));
assert.equal(second.material,part.material);
assert.equal(second.geometry,part.geometry);
const shader=()=>({uniforms:{},vertexShader:'#include <begin_vertex>',
  fragmentShader:'#include <roughnessmap_fragment>\n#include <normal_fragment_maps>'});
const setup=shader();part.material.onBeforeCompile(setup);
assert.equal(setup.uniforms.finishUnitsPerMeter.value,.4);
assert.match(setup.fragmentShader,/float endFace=/);
assert.match(setup.fragmentShader,/float saw=/);
occurrence.scale.setScalar(1);
const knee=owned.forMesh(occurrence),kneeShader=shader();knee.material.onBeforeCompile(kneeShader);
assert.equal(kneeShader.uniforms.finishUnitsPerMeter.value,1000);
assert.notEqual(knee.material,part.material);

const screw=new T.Mesh(new T.CylinderGeometry(2,2,8,40,10));
const original=screw.geometry; applyFinish(screw,{fastener:true,name:'M3×8 内六角螺钉'});
assert.notEqual(screw.geometry,original);
const restored=owned.forMesh(new T.Mesh(screw.geometry,screw.material));
assert.equal(restored.geometry.index.count,original.index.count);
assert.ok(restored.geometry.index.count>screw.geometry.index.count);
for(const [name,signature] of [
  ['C2-3-2-028 铣削件','milled'], ['C2-3-2-033 车削件','turned'],
  ['C1-2-178 Z121M0.5齿圈','steel'], ['C1-2-192 电池透光片','lens'], ['足端软垫','rubber'],
]) {
  const mesh=new T.Mesh(new T.BoxGeometry(28,5,18));
  applyFinish(mesh,{name},{inspection:true,worldUnitsPerMeter:1000,cache:new Map()});
  const copy=owned.forMesh(mesh);
  assert.match(copy.material.customProgramCacheKey(),new RegExp(signature));
  if(signature==='rubber'||signature==='lens')assert.equal(copy.material.metalness,0);
}
const arrow=new T.Mesh(new T.PlaneGeometry(),new T.MeshBasicMaterial());
assert.deepEqual(owned.forMesh(arrow),{geometry:arrow.geometry,material:arrow.material});
let closed=0;part.material.addEventListener('dispose',()=>closed++);part.geometry.addEventListener('dispose',()=>closed++);
let originalDisposed=false;workshop.geometry.addEventListener('dispose',()=>{originalDisposed=true;});
owned.dispose();assert.equal(closed,2);assert.equal(originalDisposed,false);
console.log('PASS BPX 审阅材质分类、毫米尺度、完整螺纹几何、重复组件复用、借用资源与关闭释放');
