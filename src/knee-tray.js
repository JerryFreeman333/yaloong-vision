import * as THREE from 'three';
import {openPartInspector} from './part-inspector.js';

// The knee station and its CAD workpieces are in millimetres.
export function createKneeTray(legs, scene, view, onPart, isMoving) {
  const fixture = new THREE.Group();
  const tray = new THREE.Group();
  const steel = new THREE.MeshStandardMaterial({color:0x74878a,metalness:.58,roughness:.42});
  const liner = new THREE.MeshStandardMaterial({color:0x344541,roughness:.94});
  const top = new THREE.MeshStandardMaterial({color:0x63706a,metalness:.18,roughness:.68});
  function box(parent, material, x,y,z, width,height,depth) {
    const mesh=new THREE.Mesh(new THREE.BoxGeometry(width,height,depth),material);
    mesh.position.set(x,y,z);
    mesh.receiveShadow=true;
    parent.add(mesh);
  }
  box(fixture,top,0,-11,0,680,22,860);
  box(tray,steel,0,2,0,480,4,340);
  box(tray,liner,0,4,0,472,2,332);
  for (const x of [-238,238]) box(tray,steel,x,9,0,4,14,340);
  for (const z of [-168,168]) box(tray,steel,0,9,z,472,14,4);
  box(tray,steel,113,7,0,2,6,328);
  fixture.position.set(0,legs.LF.sole.y-.8,195);
  tray.position.z=197;
  fixture.add(tray);
  scene.add(fixture);

  const banks={};
  for (const [side,leg] of Object.entries(legs)) {
    const bank=new THREE.Group();
    const stock=[];
    const piece=(source,id,x,z,tilt)=>{
      const clone=source.clone();
      clone.position.set(0,0,0);
      clone.rotation.set(0,0,tilt);
      clone.visible=true;
      const bounds=new THREE.Box3().setFromObject(clone);
      clone.position.set(x-(bounds.min.x+bounds.max.x)/2,5-bounds.min.y,z-(bounds.min.z+bounds.max.z)/2);
      clone.userData.trayId=id;
      bank.add(clone);
      stock.push(clone);
    };
    piece(leg.body,'leg',-61,0,Math.PI/2);
    piece(leg.motor,'motor',175,-72,Math.PI/2);
    for(let i=0;i<6;i++) piece(leg.holes[i].mesh,'screw',152+(i%2)*37,7+Math.floor(i/2)*32,Math.PI/2);
    bank.visible=false;
    tray.add(bank);
    banks[side]={bank,stock};
  }

  const bar=document.createElement('div');
  bar.className='knee-stock';
  bar.setAttribute('role','group');
  bar.setAttribute('aria-label','待装零件托盘');
  const caption=document.createElement('span');
  caption.textContent='待装件';
  bar.append(caption);
  const buttons=new Map();
  for (const id of ['leg','motor','screw']) {
    const button=document.createElement('button');
    button.type='button';
    button.dataset.trayPart=id;
    button.onclick=()=>inspect(active?.stock.find(item=>item.userData.trayId===id&&item.visible),button);
    buttons.set(id,button);
    bar.append(button);
  }
  const empty=document.createElement('span');
  empty.textContent='料盘已空';
  bar.append(empty);
  view.append(bar);
  let active, labels, closeInspector;

  function update(state) {
    active=banks[state.leg];
    for (const entry of Object.values(banks)) entry.bank.visible=entry===active;
    // Stage "inspect" has a separate blind workpiece. A spare only belongs
    // in the tray after the student diagnoses a missing fastener and starts repair.
    const count=state.phase==='kit'||state.phase==='seat'?6:
      state.phase==='fasten'||state.repairing ? state.holes.filter(value=>value===0).length : 0;
    const counts={leg:Number(state.phase==='kit'),motor:Number(state.phase==='kit'||(state.phase==='seat'&&!state.positioning)),screw:count};
    labels={leg:'大腿组件',motor:state.mode==='exam'&&state.phase==='kit'?'关节电机':'膝关节电机',screw:state.mode==='exam'&&state.phase==='kit'?'紧固螺钉':'M3×8 螺钉'};
    active.stock.forEach((object,index)=>{
      const id=object.userData.trayId;
      object.visible=id==='screw'?index-2<count:counts[id]>0;
    });
    for(const [id,button] of buttons){
      button.hidden=!counts[id];
      button.textContent=labels[id]+' × '+counts[id];
      button.setAttribute('aria-label','查看托盘中的'+labels[id]+'，剩余 '+counts[id]+' 件');
    }
    empty.hidden=Object.values(counts).some(Boolean);
    return counts;
  }

  function inspect(item,trigger) {
    if(!item||isMoving())return;
    const id=item.userData.trayId;
    if(id!=='screw')onPart?.(id);
    closeInspector=openPartInspector({name:labels[id],object:item,trigger,onClose:()=>{closeInspector=null;}});
  }
  function pick(raycaster,workpieceDistance) {
    if(!active)return false;
    const hit=raycaster.intersectObjects(active.stock.filter(item=>item.visible),true)[0];
    if(!hit||hit.distance>=workpieceDistance)return false;
    let object=hit.object;
    while(!object.userData.trayId)object=object.parent;
    inspect(object,buttons.get(object.userData.trayId));
    return true;
  }
  function dispose() {
    closeInspector?.();
    bar.remove();
    scene.remove(fixture);
    for(const {bank} of Object.values(banks))tray.remove(bank);
    fixture.traverse(mesh=>mesh.geometry?.dispose());
    for(const material of [steel,liner,top])material.dispose();
  }
  return {update,pick,dispose,center:()=>tray.getWorldPosition(new THREE.Vector3())};
}
