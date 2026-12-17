// Observe the real Three.js render camera in an isolated browser and operate the normal course UI.
import assert from 'node:assert/strict';
import {chromium, expect} from '@playwright/test';

const base = process.argv[2] || 'http://127.0.0.1:5318/';
const browser = await chromium.launch({channel:'chrome', args:['--enable-gpu', '--enable-unsafe-swiftshader']});

function observeCamera() {
  if (window === top) return;
  window.__THREE_DEVTOOLS__ = new EventTarget();
  window.__THREE_DEVTOOLS__.addEventListener('observe', ({detail: scene}) => {
    if (!scene.isScene) return;
    const original = scene.onAfterRender;
    scene.onAfterRender = function(renderer, rendered, camera, ...rest) {
      original.call(this, renderer, rendered, camera, ...rest);
      if (renderer.domElement.id === 'viewport') {
        window.courseCamera = camera;
        window.courseRender = {scene, camera, renderer};
      }
    };
  });
}

async function visibleScrewPixels(frame, id) {
  return frame.evaluate(id => {
    const {scene, camera, renderer} = window.courseRender;
    let screw;
    scene.traverseVisible(mesh => {
      if (mesh.userData.trayStock === id || mesh.userData.instanceId === id) screw = mesh;
    });
    if (!screw) return 0;
    const image = document.createElement('canvas');
    image.width = renderer.domElement.width;
    image.height = renderer.domElement.height;
    const ctx = image.getContext('2d', {willReadFrequently:true});
    function snapshot() {
      renderer.render(scene, camera);
      ctx.drawImage(renderer.domElement, 0, 0);
      return ctx.getImageData(0, 0, image.width, image.height).data;
    }
    // Isolate the real part's contribution to the image, keeping the same
    // occluders, cutaway materials, shadows, camera, lighting, and overlays.
    const shown = snapshot();
    let hidden;
    try {
      screw.visible = false;
      hidden = snapshot();
    } finally {
      screw.visible = true;
      renderer.render(scene, camera);
    }
    let pixels = 0;
    for (let i=0; i<shown.length; i+=4) {
      if (Math.abs(shown[i]-hidden[i]) + Math.abs(shown[i+1]-hidden[i+1]) +
          Math.abs(shown[i+2]-hidden[i+2]) >= 6) pixels++;
    }
    return pixels;
  }, id);
}

async function pose(frame) {
  await frame.waitForFunction(() => !!window.courseCamera);
  const stable = await frame.waitForFunction(() => {
    const matrix = window.courseCamera.matrixWorld.toArray();
    if (!window.lastMatrix || matrix.some((value,i) => Math.abs(value-window.lastMatrix[i]) > .00002)) {
      window.lastMatrix = matrix;
      window.lastMoved = performance.now();
    }
    return performance.now() - window.lastMoved > 200 ? matrix : false;
  });
  return stable.jsonValue();
}

async function markerCenter(locator) {
  await locator.scrollIntoViewIfNeeded();
  const reachable = await locator.evaluate(pin => {
    const r = pin.getBoundingClientRect(), canvas = document.querySelector('#viewport').getBoundingClientRect();
    return r.left >= canvas.left && r.right <= canvas.right && r.top >= canvas.top &&
      r.bottom <= canvas.bottom && document.elementFromPoint(r.x + r.width/2, r.y + r.height/2) === pin;
  });
  assert(reachable, 'Assembly marker must be fully visible and reachable inside the canvas');
  const r = await locator.boundingBox();
  return {x:r.x + r.width/2, y:r.y + r.height/2};
}

async function exercise(viewport, touch) {
  const page = await browser.newPage({viewport, hasTouch:touch});
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.setDefaultTimeout(45000);
  await page.addInitScript(observeCamera);
  await page.goto(base);
  await page.locator('#hero-course').click();
  const work = page.frameLocator('iframe');
  const pick = work.locator('.bench-pick'), place = work.locator('.bench-place');
  const progress = length => expect(page.locator('.wc-cellfoot')).toContainText('本章已完成 ' + length + ' /');
  await pick.waitFor();
  const frame = page.frames().find(f => f.url().includes('feature=whole-course'));
  const initial = await pose(frame);
  await markerCenter(pick);
  await (touch ? pick.tap() : pick.click());
  await place.waitFor();
  const detail = await pose(frame);
  assert(Math.hypot(...detail.slice(12,15).map((v,i) => v-initial[12+i])) > .02, 'Taking the rail should reframe its installation');
  await markerCenter(place);
  await (touch ? place.tap() : place.click());
  await progress(1);

  // Hold the second rail while checking the camera and its projected drop target.
  await pose(frame);
  const start = await markerCenter(pick);
  const beforeDrag = await frame.evaluate(() => window.courseCamera.matrixWorld.toArray());
  const session = await page.context().newCDPSession(page);
  async function pointer(type, point) {
    if (touch) {
      await session.send('Input.dispatchTouchEvent', {type, touchPoints:point ? [point] : []});
    } else if (type === 'touchStart') {
      await page.mouse.move(point.x, point.y);
      await page.mouse.down();
    } else if (type === 'touchMove') await page.mouse.move(point.x, point.y);
    else await page.mouse.up();
  }
  await pointer('touchStart',start);
  await pointer('touchMove',{x:start.x+14,y:start.y});
  await place.waitFor();
  const duringDrag = await pose(frame);
  assert(duringDrag.every((v,i) => Math.abs(v-beforeDrag[i]) < .001), 'Camera moved under the held pointer');
  await pointer('touchMove',await markerCenter(place));
  await pointer('touchEnd');
  await progress(2);

  await pose(frame);
  const canvas = work.locator('#viewport');
  await canvas.scrollIntoViewIfNeeded();
  const box = await canvas.boundingBox();
  const from = {x:box.x + box.width*.5, y:box.y + box.height*.6};
  const beforeOrbit = await frame.evaluate(() => window.courseCamera.matrixWorld.toArray());
  await pointer('touchStart',from);
  for (let i=1; i<=5; i++) await pointer('touchMove',{x:from.x + i*12,y:from.y});
  await pointer('touchEnd');
  const manual = await pose(frame);
  assert(manual.some((v,i) => Math.abs(v-beforeOrbit[i]) > .015), 'User orbit should change the camera');
  await page.waitForTimeout(450);
  const later = await pose(frame);
  assert(later.every((v,i) => Math.abs(v-manual[i]) < .001), 'User orbit should persist until the next operation');

  const screw = 'bpx1_1_2_bolt3'; // A bottom-frame screw that a taller stock part can hide.
  const nextStock = work.getByRole('combobox',{name:'托盘待装零件'}).locator('option').first();
  let completed = 2;
  while (await nextStock.getAttribute('value') !== screw && completed < 8) {
    await work.locator('.guide-targets button').first().click();
    await work.locator('#next-step').click();
    await progress(++completed);
  }
  assert.equal(await nextStock.getAttribute('value'), screw);
  await pose(frame);
  await markerCenter(pick);
  const pickupPixels = await visibleScrewPixels(frame, screw);
  assert(pickupPixels > 0, 'The screw itself is hidden on the tray');
  await (touch ? pick.tap() : pick.click());
  await pose(frame);
  await markerCenter(place);
  const seatPixels = await visibleScrewPixels(frame, screw);
  assert(seatPixels > 0, 'The screw itself is hidden at the installation site');
  assert.deepEqual(errors, []);
  console.log('PASS', viewport.width, touch ? '触控' : '鼠标', '首件自动取景、第二件拖放时镜头稳定、手动旋转',
    '底框螺钉取件/安装实物像素', pickupPixels, seatPixels);
  await page.close();
}

try {
  await exercise({width:1366,height:850}, false);
  await exercise({width:390,height:844}, true);
} finally {
  await browser.close();
}
