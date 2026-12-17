import * as THREE from 'three';
import {OrbitControls} from 'three/addons/controls/OrbitControls.js';
import {createRenderer, failureMessage} from './graphics-failure.js';
import {createInspectionFinishes} from './finishes.js';
import {loadStationPanorama, stationReflections} from './station-reflections.js';
import styles from './part-inspector.css?inline';

let studio, closeCurrent;

function getStudio() {
  studio ??= loadStationPanorama().then(panorama => {
    const renderer = createRenderer(THREE.WebGLRenderer, {antialias:true, alpha:true, powerPreference:'low-power'});
    try {
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
      renderer.setClearColor(0x000000, 0);
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1.08;
      const scene = new THREE.Scene();
      scene.environment = stationReflections(renderer, panorama).texture;
      const key = new THREE.DirectionalLight(0xfff2df, 1.05);
      key.position.set(2, 4, -1);
      const fill = new THREE.DirectionalLight(0xf0f5ff, .85);
      fill.position.set(-.6, 1.7, 3.5);
      scene.add(key, fill, new THREE.HemisphereLight(0xe9f0f3, 0x938b82, 1.08));
      return {renderer, scene};
    } catch (error) {
      renderer.dispose();
      renderer.forceContextLoss();
      throw error;
    }
  }).catch(error => { studio = null; throw error; });
  return studio;
}

function copyPart(object, part, finishes) {
  object.updateWorldMatrix(true, true);
  object.traverseVisible(node => {
    if (!node.isMesh) return;
    const {geometry, material} = finishes.forMesh(node);
    const copy = new THREE.Mesh(geometry, material);
    copy.matrixAutoUpdate = false;
    copy.matrix.copy(node.matrixWorld);
    part.add(copy);
  });
  part.updateMatrixWorld(true);
}

function mountPart(stage, object, dialog, {renderer, scene}) {
  const part = new THREE.Group(), finishes = createInspectionFinishes();
  const canvas = renderer.domElement;
  // OrbitControls attaches listeners to the canvas's current ownerDocument.
  stage.replaceChildren(canvas);
  const camera = new THREE.PerspectiveCamera(35);
  const controls = new OrbitControls(camera, canvas);
  const observer = new ResizeObserver(resize);
  const home = new THREE.Vector3(1.1, .72, 1.35).normalize();
  const render = () => renderer.render(scene, camera);
  let radius;
  function fit() {
    const angle = Math.atan(Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * Math.min(1, camera.aspect));
    return radius * 1.1 / Math.sin(angle);
  }
  function reset() {
    camera.position.copy(home).multiplyScalar(fit());
    controls.update();
    render();
  }
  function resize() {
    if (!stage.clientWidth || !stage.clientHeight) return;
    const oldFit = fit();
    camera.aspect = stage.clientWidth / stage.clientHeight;
    camera.updateProjectionMatrix();
    camera.position.multiplyScalar(fit() / oldFit);
    controls.maxDistance = fit() * 4;
    renderer.setSize(stage.clientWidth, stage.clientHeight, false);
    render();
  }
  function unmount() {
    observer.disconnect();
    controls.removeEventListener('change', render);
    controls.dispose();
    canvas.onkeydown = null;
    canvas.remove();
    scene.remove(part);
    renderer.renderLists.dispose();
    finishes.dispose();
  }
  try {
    copyPart(object, part, finishes);
    const bounds = new THREE.Box3().setFromObject(part);
    if (bounds.isEmpty()) throw new Error('零件模型为空');
    bounds.getCenter(part.position).negate();
    radius = Math.max(bounds.getSize(new THREE.Vector3()).length() / 2, .00001);
    camera.near = radius / 100;
    camera.far = radius * 150;
    controls.enablePan = false;
    controls.minDistance = radius * .55;
    scene.add(part);
    resize();
    reset();
    observer.observe(stage);
    controls.addEventListener('change', render);
  } catch (error) {
    unmount();
    throw error;
  }
  const zoomIn = () => controls.dollyIn(.8), zoomOut = () => controls.dollyOut(.8);
  dialog.querySelector('[data-zoom-in]').onclick = zoomIn;
  dialog.querySelector('[data-zoom-out]').onclick = zoomOut;
  dialog.querySelector('[data-reset]').onclick = reset;
  canvas.tabIndex = 0;
  canvas.setAttribute('aria-label', '三维零件，方向键旋转，加减键缩放，Home 键复位');
  const keys = {
    ArrowLeft:() => controls.rotateLeft(Math.PI / 12), ArrowRight:() => controls.rotateLeft(-Math.PI / 12),
    ArrowUp:() => controls.rotateUp(Math.PI / 12), ArrowDown:() => controls.rotateUp(-Math.PI / 12),
    '+':zoomIn, '=':zoomIn, '-':zoomOut, Home:reset,
  };
  canvas.onkeydown = event => {
    if (!Object.hasOwn(keys, event.key)) return;
    event.preventDefault();
    keys[event.key]();
  };
  canvas.focus({preventScroll:true});
  return unmount;
}

export function openPartInspector({name, object, onClose, trigger = document.activeElement}) {
  closeCurrent?.();
  // Embedded BPX workstations share an origin with the outer lesson. Present
  // the modal there so the surrounding work-order actions also become inert.
  const host = document.fullscreenElement || window.frameElement?.ownerDocument.body || document.body;
  const dialog = host.ownerDocument.createElement('dialog');
  dialog.className = 'bpx-part-inspector';
  dialog.setAttribute('aria-labelledby', 'bpx-inspected-part');
  dialog.innerHTML = `<header><div><small>零件单独查看</small><h2 id="bpx-inspected-part"></h2></div>
    <button type="button" data-close>返回装配</button></header>
    <div class="part-inspector-stage"><span role="status">正在加载零件…</span></div>
    <footer inert><span>拖动旋转 · 滚轮或双指缩放</span><div>
    <button type="button" data-zoom-out>缩小</button><button type="button" data-zoom-in>放大</button>
    <button type="button" data-reset>复位</button></div></footer>`;
  const style = host.ownerDocument.createElement('style');
  style.textContent = styles;
  dialog.append(style);
  dialog.querySelector('h2').textContent = name;
  const stage = dialog.querySelector('.part-inspector-stage');
  let unmount;
  function close() {
    if (closeCurrent !== close) return;
    closeCurrent = null;
    window.removeEventListener('pagehide', close);
    unmount?.();
    dialog.close();
    dialog.remove();
    if (trigger?.isConnected) trigger.focus?.({preventScroll:true});
    onClose?.();
  }
  dialog.querySelector('[data-close]').onclick = close;
  dialog.addEventListener('cancel', event => { event.preventDefault(); close(); });
  dialog.addEventListener('close', close);
  window.addEventListener('pagehide', close, {once:true});
  closeCurrent = close;
  host.append(dialog);
  dialog.showModal();
  getStudio().then(ready => {
    if (closeCurrent !== close) return;
    unmount = mountPart(stage, object, dialog, ready);
    dialog.querySelector('footer').inert = false;
  }).catch(error => {
    if (closeCurrent !== close) return;
    stage.textContent = failureMessage(error);
    stage.setAttribute('role', 'alert');
    dialog.querySelector('footer').hidden = true;
    dialog.querySelector('[data-close]').focus();
  });
  return close;
}
