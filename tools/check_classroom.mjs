// Exercise an already running, unpacked release. Pass its root and (optionally) the test server URL.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import path from 'node:path';
import {chromium} from '@playwright/test';

const [folder, address = 'http://127.0.0.1:5318/'] = process.argv.slice(2);
if (!folder) throw new Error('用法：node tools/check_classroom.mjs <含 manifest.json 的解压目录> [课堂地址]');
const base = new URL(address);
assert.equal(base.hostname, '127.0.0.1');
assert.equal(base.protocol, 'http:');
const manifest = JSON.parse(await readFile(path.join(folder, 'manifest.json'), 'utf8'));
const get = relative => fetch(new URL(relative, base));
const status = await (await get('__classroom/status')).json();
assert.equal(status.product, 'yalong-offline-classroom');
assert.equal(status.release_id, manifest.release_id, '服务须对应当前解压的 ZIP');

const site = manifest.files.filter(file => file.path.startsWith('site/'));
const types = {'.glb':'model/gltf-binary', '.woff2':'font/woff2', '.woff':'font/woff', '.gz':'application/gzip'};
for (const file of site) {
  const response = await get(file.path.slice('site/'.length));
  assert.equal(response.status, 200, file.path);
  if (types[path.extname(file.path)]) assert.equal(response.headers.get('content-type'), types[path.extname(file.path)]);
  assert.equal(response.headers.get('content-encoding'), null, file.path);
  const data = Buffer.from(await response.arrayBuffer());
  assert.equal(data.length, file.size, file.path);
  assert.equal(createHash('sha256').update(data).digest('hex'), file.sha256, file.path);
}
for (const hidden of ['manifest.json', 'launcher/serve.py', 'bpx/assets/bpx.glb']) {
  assert.equal((await get(hidden)).status, 404, hidden);
}

const browser = await chromium.launch({channel:'chrome', args:['--enable-unsafe-swiftshader','--use-angle=swiftshader']});
try {
  const context = await browser.newContext({viewport:{width:1280,height:800}, serviceWorkers:'block'});
  const errors = [], external = [], missing = [];
  await context.route(/^https?:/, async route => {
    if (new URL(route.request().url()).origin === base.origin) return route.continue();
    external.push(route.request().url());
    return route.abort();
  });
  context.on('response', response => {
    if (response.status() >= 400) missing.push(response.status()+' '+response.url());
  });
  const page = await context.newPage();
  page.setDefaultTimeout(90000);
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(base.href);
  assert((await page.locator('header').innerText()).includes(manifest.version));
  await page.locator('.course img').evaluateAll(images => Promise.all(images.map(image => image.decode())));
  await page.setViewportSize({width:360,height:740});
  assert(await page.evaluate(() => document.documentElement.scrollWidth === innerWidth));
  await page.setViewportSize({width:1280,height:800});
  await page.getByRole('link', {name:'BPX 机器狗实训'}).click();
  await page.locator('#hero-course').click();
  await page.getByRole('button', {name:'当前工艺图'}).click();
  await page.getByRole('dialog').locator('img').evaluate(image => image.decode());
  await page.getByRole('button', {name:'关闭工艺图'}).click();
  const work = page.frameLocator('iframe');
  const inventory = work.getByRole('combobox', {name:'托盘待装零件'});
  await inventory.waitFor();
  const firstPart = await inventory.locator('option:checked').textContent();
  await work.getByRole('button', {name:'查看零件'}).click();
  const inspector = page.getByRole('dialog', {name:firstPart});
  const canvas = inspector.locator('canvas');
  const imageHash = async () => createHash('sha256').update(await canvas.screenshot()).digest('hex');
  await canvas.press('Home');
  const front = await imageHash();
  await canvas.press('ArrowRight');
  const turned = await imageHash();
  assert.notEqual(turned, front, '旋转应改变零件图像');
  await canvas.press('=');
  assert.notEqual(await imageHash(), turned, '放大应改变零件图像');
  await inspector.getByRole('button', {name:'返回装配'}).click();
  assert.equal(await inventory.locator('option:checked').textContent(), firstPart);
  await page.locator('.wc-cellfoot').getByText(/本章已完成 0 \/ /).waitFor();
  await work.locator('.bench-pick').click();
  await work.locator('.bench-place').click();
  const progress = page.locator('.wc-cellfoot').getByText(/本章已完成 1 \/ /);
  await progress.waitFor();
  await page.goto(new URL('bpx/whole.html', base).href);
  await progress.waitFor();
  await page.locator('.wc-veil').waitFor({state:'hidden'});
  await page.getByRole('link', {name:'返回图库'}).click();
  await page.getByRole('link', {name:'返回课堂首页'}).click();
  await page.getByRole('link', {name:'AX-25 腕部装配实训'}).click();
  await page.locator('body[data-ready="true"]').waitFor();
  assert.equal(await page.locator('#export').count(), 0);
  const key = name => page.locator('[data-wc-key="'+name+'"]');
  await key('part-servo').click();
  await key('count').selectOption('4');
  await key('confirm').click();
  const step = page.getByRole('heading', {name:'基准与朝向',exact:true});
  await step.waitFor();
  await page.getByRole('link', {name:'返回课堂首页'}).click();
  await page.getByRole('link', {name:'AX-25 腕部装配实训'}).click();
  await step.waitFor();
  for (const [entry,selector] of [['stations.html','.wc-hero'],['knee.html','.work-card'],['simulator.html','#system-state.ready']]) {
    await page.goto(new URL('bpx/'+entry, base).href);
    await page.locator(selector).first().waitFor();
  }
  assert.deepEqual(errors, []);
  assert.deepEqual(external, []);
  assert.deepEqual(missing, []);
  console.log('PASS · '+status.version+' · '+site.length+' 个站点文件逐项通过 HTTP 哈希校验，六个 BPX 入口、两课往返、工艺图、托盘零件旋转缩放、首件安装、腕部续做均通过。课程外部请求 0，HTTP 错误 0。');
} finally {
  await browser.close();
}
