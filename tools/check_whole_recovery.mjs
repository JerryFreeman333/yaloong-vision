// Browser-level regression for shared work orders and a blocked primary store.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {chromium,expect} from '@playwright/test';

const address = new URL('whole.html', process.argv[2] || 'http://127.0.0.1:5318/bpx/').href;
const browser = await chromium.launch({channel:'chrome', args:['--enable-unsafe-swiftshader','--use-angle=swiftshader']});
const orderKey = 'bpx.whole-course.v1';
const errors = [];

async function enter(context) {
  const page = await context.newPage();
  page.setDefaultTimeout(60000);
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(address);
  await ready(page);
  return page;
}
async function ready(page) {
  await page.locator('.wc-cellfoot').waitFor();
  await page.locator('.wc-veil').waitFor({state:'hidden'});
}
async function count(page, n) {
  await page.locator('.wc-cellfoot').getByText(new RegExp('本章已完成 ' + n + ' /')).waitFor();
  await ready(page);
}
async function firstPart(page) {
  const frame = page.frameLocator('iframe');
  await frame.locator('.bench-pick').click();
  await frame.locator('.bench-place').click();
}
async function nextPart(page) {
  const frame = page.frameLocator('iframe');
  await frame.locator('.guide-targets button').first().click();
  await frame.locator('#next-step').click();
}
async function download(page) {
  const [file] = await Promise.all([
    page.waitForEvent('download'), page.getByRole('button',{name:'下载进度草稿'}).click(),
  ]);
  return readFile(await file.path());
}
async function importFile(page, buffer) {
  await page.locator('input[type=file]').setInputFiles({name:'草稿.json', mimeType:'application/json', buffer});
}
async function holdWrites(page) {
  await page.evaluate(key=>new Promise(ready=>{
    navigator.locks.request(key,()=>{
      ready();
      return new Promise(release=>{ window.releaseTestLock = release; });
    });
  }),orderKey);
}
async function queued(page,n) {
  await expect.poll(()=>page.evaluate(async key=>{
    const locks = await navigator.locks.query();
    return locks.pending.filter(lock=>lock.name === key).length;
  },orderKey),{timeout:30000}).toBeGreaterThanOrEqual(n);
}
async function confirmCount(page,n) {
  // Let React paint while the lock still holds. Both the student's label and disk must agree.
  await page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done))));
  assert.match(await page.locator('.wc-cellfoot').innerText(),new RegExp('本章已完成 '+n+' /'));
}
async function shared() {
  const context = await browser.newContext();
  let a = await enter(context);
  const b = await enter(context);
  await holdWrites(b);
  await firstPart(a);
  await queued(b,1);
  await confirmCount(a,0);
  assert.equal(await b.evaluate(k=>localStorage.getItem(k),orderKey),null);
  await b.evaluate(()=>window.releaseTestLock());
  await count(a,1);
  await a.close();
  a = await enter(context);
  await count(a,1);
  await count(b,1);
  await nextPart(b);
  await count(a,2);
  const before = await a.evaluate(k=>JSON.parse(localStorage.getItem(k)), orderKey);
  // Undo in A is a new revision even though its history is shorter.
  await a.frameLocator('iframe').locator('[data-step=prev]').click();
  await count(b,1);
  const after = await b.evaluate(k=>JSON.parse(localStorage.getItem(k)), orderKey);
  assert.equal(before.id,after.id);
  assert.equal(after.revision,before.revision+1);

  // Hold the write lock until both a new order and an old simulator commit are queued.
  await holdWrites(a);
  await a.getByRole('button',{name:'从头装配'}).click();
  await a.getByRole('button',{name:'开始新工单'}).click();
  await queued(a,1);
  await nextPart(b);
  await queued(a,2);
  await confirmCount(b,1);
  await a.evaluate(()=>window.releaseTestLock());
  await Promise.all([count(a,0), count(b,0)]);
  const fresh = await a.evaluate(k=>JSON.parse(localStorage.getItem(k)), orderKey);
  assert.notEqual(fresh.id,after.id);
  assert.deepEqual(fresh.chapters.frame.history,[]);
  await context.close();
  console.log('PASS 提交落盘后显示完成数、立即关页续做、双页同步装配和撤销、换新工单时拒绝旧动作');
}

async function recovery(blockSession) {
  const context = await browser.newContext({acceptDownloads:true});
  await context.addInitScript(blockSession=>{
    const write = Storage.prototype.setItem;
    Storage.prototype.setItem = function(...args) {
      if (this === localStorage || blockSession) throw new DOMException('quota','QuotaExceededError');
      return write.apply(this,args);
    };
  },blockSession);
  let page = await enter(context);
  await firstPart(page);
  const warning = blockSession ? '浏览器无法保存进度' : '进度暂存于本标签页';
  await page.locator('.wc-notice').filter({hasText:new RegExp(warning)}).waitFor();
  const draft = await download(page);
  if (!blockSession) {
    await page.reload();
    await count(page,1);
    await page.locator('.wc-notice').filter({hasText:new RegExp(warning)}).waitFor();
  }
  await page.close();
  page = await enter(context);
  await count(page,0);
  await importFile(page,Buffer.from('{}'));
  await page.getByText(/无法读取整机进度草稿/).waitFor();
  const invalidPart = JSON.parse(draft);
  invalidPart.chapters.frame.history = ['unknown-part'];
  await importFile(page,Buffer.from(JSON.stringify(invalidPart)));
  await page.getByText(/零件或工序与当前课程不符/).waitFor();
  await count(page,0);
  await importFile(page,draft);
  await count(page,1);
  await nextPart(page);
  await count(page,2);
  const continued = JSON.parse(await download(page));
  assert.equal(continued.id,JSON.parse(draft).id);
  assert.equal(continued.chapters.frame.history.length,2);
  await context.close();
  console.log('PASS',blockSession ? '两种存储均禁用，文件恢复并续做' : '主存储禁用，同标签刷新及关闭重开后文件恢复并续做');
}

try {
  await shared();
  await recovery(false);
  await recovery(true);
  assert.deepEqual(errors,[]);
} finally { await browser.close(); }
