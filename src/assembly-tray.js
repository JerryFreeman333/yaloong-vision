import {Box3, Group, Mesh, Vector3} from 'three';
import {partsTray} from './bench.js';
import {layoutTray} from './tray-layout.js';
import {openPartInspector} from './part-inspector.js';

const supplies = step => step.stage || (step.role === 'battery' && step.effect?.batteryOut === false);

// CAD component trees can contain fasteners that the manual installs separately.
// Give each mesh to the most specific supplied occurrence, including kit accessories.
export function chapterSupplies(chapter, leavesFor) {
  const rows = chapter.steps.flatMap((step,index)=>supplies(step)
    ? step.roots.map(id=>({id,index,leaves:[...new Set(leavesFor(id))]})) : []);
  const owners = new Map();
  for (const row of rows) for (const id of row.leaves) {
    const previous = owners.get(id);
    if (!previous || id === row.id || row.leaves.length < previous.leaves.length) owners.set(id,row);
  }
  return rows.map(row=>({...row,leaves:row.leaves.filter(id=>owners.get(id)===row)}));
}

export function waitingOnTray(row, guide, job) {
  if (job) return row.index === guide.chapter.steps.indexOf(job.step) &&
    !job.preloaded.has(row.id) && !job.history.includes(row.id);
  return row.index > guide.index || (row.index === guide.index && guide.targetRootIds.includes(row.id));
}

export function createAssemblyTray({scene,frame,entries,names,leavesFor,openHandle,isBusy}) {
  const shelf = new Group();
  scene.add(shelf);
  const objects = new Map(), displayedLeaves = new Set(), pickables = [];
  const sceneHost = document.querySelector('#scene');
  const controls = document.createElement('div');
  controls.className='assembly-tray-controls';
  controls.hidden=true;
  const list=document.createElement('select'), inspect=document.createElement('button');
  list.setAttribute('aria-label','托盘待装零件');
  inspect.type='button';inspect.textContent='查看零件';
  controls.append(list,inspect);
  sceneHost.querySelector('.view-controls').after(controls);
  let chapter=null, scope=null, handleOpen=false, visibleKey='', closeInspector=null;
  const bounds = {...partsTray,width:partsTray.width-.014,length:partsTray.length-.014};

  function open(id,trigger) {
    const stock=objects.get(id);
    if (!stock?.group.visible || isBusy()) return;
    closeInspector?.();
    closeInspector = openPartInspector({name:stock.name,object:stock.group,trigger,
      onClose(){closeInspector=null;}});
  }
  inspect.onclick=()=>open(list.value,inspect);

  function rebuild(nextChapter,stationStep,nextHandleOpen) {
    closeInspector?.();
    chapter=nextChapter;scope=stationStep;handleOpen=nextHandleOpen;
    shelf.clear();objects.clear();visibleKey=null;
    if (!chapter) return;
    const rows=chapterSupplies(chapter,leavesFor);
    const items=[];
    const labels=new Map();
    for (const row of rows) {
      if (scope && chapter.steps[row.index]!==scope) continue;
      const group=new Group(),box=new Box3();
      for (const leaf of row.leaves) {
        const e=entries.get(leaf);
        if (!e) continue;
        const copy=new Mesh(e.mesh.geometry,e.mesh.material);
        copy.matrixAutoUpdate=false;copy.matrix.copy(e.base);
        if(handleOpen && e.battery.handle)copy.matrix.premultiply(openHandle);
        copy.castShadow=true;copy.receiveShadow=true;
        copy.userData.trayStock=row.id;
        group.add(copy);
        if (!copy.geometry.boundingBox) copy.geometry.computeBoundingBox();
        box.union(copy.geometry.boundingBox.clone().applyMatrix4(copy.matrix));
      }
      if (box.isEmpty()) continue;
      const center=box.getCenter(new Vector3()), size=box.getSize(new Vector3());
      for (const mesh of group.children) {
        mesh.matrix.elements[12]-=center.x;mesh.matrix.elements[13]-=box.min.y;mesh.matrix.elements[14]-=center.z;
      }
      const label=names(row.id);
      const number=(labels.get(label)||0)+1;
      labels.set(label,number);
      const stock={...row,group,name:label,number,centerY:size.y/2};
      objects.set(row.id,stock);shelf.add(group);
      items.push({id:row.id,width:Math.max(.001,size.x*.001),depth:Math.max(.001,size.z*.001)});
    }
    for (const {id,x,z,scale} of layoutTray(items,bounds)) {
      const stock=objects.get(id);
      stock.group.position.set(x,.0072,z);stock.group.scale.setScalar(.001*scale);
      if(labels.get(stock.name)>1)stock.name+=' · '+stock.number;
    }
  }

  function update(guide, job, held) {
    const next=guide?.chapter||null,step=job?.step||null;
    const nextHandleOpen=Boolean(next?.id==='battery' && guide.visual.handleOpen);
    if (next!==chapter || step!==scope || nextHandleOpen!==handleOpen) rebuild(next,step,nextHandleOpen);
    displayedLeaves.clear();pickables.length=0;
    const visible=[];
    for (const stock of objects.values()) {
      stock.group.visible=waitingOnTray(stock,guide,job) && !held.has(stock.id);
      if (!stock.group.visible) continue;
      visible.push(stock);
      pickables.push(...stock.group.children);
      stock.leaves.forEach(id=>displayedLeaves.add(id));
    }
    const key=visible.map(s=>s.id).join('|');
    if(key!==visibleKey){
      const chosen=list.value;
      list.replaceChildren(...visible.map(s=>new Option(s.name,s.id)));
      if (visible.some(s=>s.id===chosen)) list.value=chosen;
      controls.hidden=!visible.length;
      visibleKey=key;
    }
    shelf.updateWorldMatrix(true,true);
  }
  function stockFor(id) {
    const stock=objects.get(id);
    if(stock?.group.visible) return stock;
    return [...objects.values()].find(item=>item.group.visible && item.leaves.includes(id));
  }
  function worldBounds(id) {
    const stock=stockFor(id);
    return stock ? new Box3().setFromObject(stock.group) : null;
  }
  function obstaclesExcept(id) {
    const target=stockFor(id);
    return pickables.filter(mesh=>mesh.parent!==target?.group);
  }
  function anchor(id) {
    const stock=stockFor(id);
    if(!stock?.group.visible)return null;
    return frame.worldToLocal(stock.group.localToWorld(new Vector3(0,stock.centerY,0)));
  }
  return {update,displayedLeaves,pickables,anchor,worldBounds,obstaclesExcept,open,contains:id=>Boolean(objects.get(id)?.group.visible)};
}
