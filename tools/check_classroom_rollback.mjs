// Check either two extracted releases on one port, or a legacy build and a running candidate.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {createServer} from 'node:net';
import {setTimeout as delay} from 'node:timers/promises';
import {access, readFile} from 'node:fs/promises';
import path from 'node:path';
import {chromium} from '@playwright/test';
import {buildProcessCatalog} from '../src/process-catalog.js';

const args = process.argv.slice(2);
const releases = args[0] === '--releases';
const [previousDir, nextInput, address] = releases ? args.slice(1) : args;
if (!previousDir || !nextInput) {
  throw new Error('Usage: check_classroom_rollback.mjs --releases <previous release dir> <new release dir> [free port], or <legacy BPX dist> <legacy wrist HTML> [candidate URL]');
}
const baseline = path.resolve(previousDir, releases ? 'site/bpx' : '.');
const wristFile = releases ? path.resolve(previousDir, 'site/wrist/index.html') : nextInput;
const roots = releases ? [previousDir, nextInput, previousDir].map(dir => path.resolve(dir)) : [];
const versions = await Promise.all(roots.map(async dir =>
  JSON.parse(await readFile(path.join(dir, 'manifest.json'), 'utf8'))
));
let origin;
if (releases) {
  assert.notEqual(versions[0].release_id, versions[1].release_id, 'Use two different classroom releases');
  const probe = createServer();
  probe.listen(Number(address ?? 0), '127.0.0.1');
  await once(probe, 'listening');
  origin = 'http://127.0.0.1:' + probe.address().port;
  await new Promise((resolve,reject) => probe.close(error => error ? reject(error) : resolve()));
} else {
  const url = new URL(address || 'http://127.0.0.1:5318/');
  assert.equal(url.hostname, '127.0.0.1');
  origin = url.origin;
}
const processAssets = await Promise.all(['assembly','procedures','fasteners'].map(async name =>
  JSON.parse(await readFile(path.join(baseline, 'assets', name + '.json'), 'utf8'))
));
const screw = buildProcessCatalog(...processAssets)[0].steps.find(step => step.id === 'frame-03-frameBase');
await Promise.all([access(path.join(baseline, 'whole.html')), access(wristFile)]);
const browser = await chromium.launch({channel:'chrome', args:['--enable-unsafe-swiftshader']});

let child;
function terminateTestServer() {
  if (child?.pid && child.exitCode === null && child.signalCode === null) child.kill();
}
process.on('exit', terminateTestServer);

async function stopRelease() {
  if (child?.pid && child.exitCode === null && child.signalCode === null) {
    const ended = once(child, 'exit');
    terminateTestServer();
    await ended;
  }
  child = null;
}

async function startRelease(phase) {
  const dir = roots[phase];
  const python = process.platform === 'win32' ? path.join(dir, 'launcher/python/python.exe') : (process.env.PYTHON || 'python3');
  const bootstrap = [
    'import pathlib,runpy,sys', 'root=pathlib.Path(sys.argv[1])',
    'run=runpy.run_path(str(root / "launcher" / "serve.py"))["run"]',
    'sys.exit(run(root,no_browser=True,port=int(sys.argv[2])))'
  ].join(';');
  child = spawn(python, ['-I', '-B', '-c', bootstrap, dir, new URL(origin).port], {stdio:'inherit'});
  await once(child, 'spawn');
  for (let i=0; i<200; ++i) {
    assert.equal(child.exitCode, null, 'Test launcher exited while starting');
    let response;
    try { response = await fetch(origin + '/__classroom/status', {signal:AbortSignal.timeout(1000)}); }
    catch { await delay(100); continue; }
    assert.equal(response.status, 200);
    const identity = await response.json();
    assert.equal(identity.product, 'yalong-offline-classroom');
    assert.equal(identity.release_id, versions[phase].release_id);
    assert.equal(identity.version, versions[phase].version);
    return;
  }
  throw new Error('Timed out starting ' + dir);
}

try {
  const context = await browser.newContext({viewport:{width:1366,height:850}, serviceWorkers:'block'});
  let labels = versions.map(v => '课堂版 ' + v.version);
  if (!releases) {
    const status = await context.request.get(origin + '/__classroom/status');
    assert.equal(status.status(), 200);
    const release = await status.json();
    assert.equal(release.product, 'yalong-offline-classroom');
    labels = ['升级前课程', '课堂版 ' + release.version, '回退后课程'];
  }
  const page = await context.newPage();
  page.setDefaultTimeout(60000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  let previous = true;
  if (releases) {
    // Keeping routing off exercises the browser's normal HTTP cache across versions.
    context.on('request', request => {
      if (/^https?:/.test(request.url()) && new URL(request.url()).origin !== origin) {
        errors.push('Unexpected request ' + request.url());
      }
    });
  } else await context.route(/^https?:/, async route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) {
      errors.push('Unexpected request ' + url.href);
      return route.abort();
    }
    if (!previous) return route.continue();
    if (url.pathname === '/wrist/') return route.fulfill({path:wristFile, contentType:'text/html;charset=utf-8'});
    if (url.pathname.startsWith('/bpx/')) {
      const file = path.resolve(baseline, decodeURIComponent(url.pathname.slice(5) || 'index.html'));
      if (file.startsWith(baseline + path.sep)) return route.fulfill({path:file});
    }
    return route.fulfill({status:404, body:''});
  });
  await context.addInitScript(() => {
    window.addEventListener('message', event => {
      if (event.origin !== location.origin || event.source !== document.querySelector('iframe')?.contentWindow) return;
      if (event.data?.channel === 'bpx-whole-v1' && event.data.type === 'progress') window.guideProgress = event.data;
    });
  });
  const go = route => page.goto(origin + route);
  const button = name => page.getByRole('button', {name, exact:true});
  const choose = id => page.locator('[data-choice="' + id + '"]').click();
  const heading = name => page.getByRole('heading', {name, exact:true}).waitFor();
  const getRecord = key => page.evaluate(k => JSON.parse(localStorage.getItem(k)), key);
  let wholeID, kneeID, wristID, completedReport;

  async function whole(phase) {
    await go('/bpx/whole.html#chapter/frame');
    const frame = page.frameLocator('iframe');
    const waitCount = count => page.waitForFunction(n => window.guideProgress?.history.length === n, count);
    await waitCount(phase);
    if (phase === 0) {
      await frame.locator('.bench-pick').click();
      await frame.locator('.bench-place').click();
    } else if (phase === 1) {
      if ((await page.evaluate(() => window.guideProgress.targetIds)).length) {
        await frame.locator('.guide-targets button').first().click();
      }
      await frame.locator('#next-step').click();
    }
    if (phase < 2) await waitCount(phase + 1);
    // The simulator finishes its animation before the parent saves the order under its cross-tab lock.
    const expected = Math.min(phase + 1, 2);
    await page.waitForFunction(n =>
      JSON.parse(localStorage.getItem('bpx.whole-course.v1'))?.chapters.frame.history.length === n,
    expected);
    const record = await getRecord('bpx.whole-course.v1');
    if (!phase) wholeID = record.id;
    assert.equal(record.id, wholeID);
    assert.equal(record.chapters.frame.history.length, expected);
  }

  async function station(phase) {
    await go('/bpx/stations.html#station/frame/frame-03-frameBase');
    await heading('三维操作');
    await page.locator('.ps-canvas .wc-veil').waitFor({state:'hidden'});
    const count = n => page.locator('.ps-counts b').first().filter({hasText:new RegExp('^' + n + ' /')}).waitFor();
    await count(phase);
    if (phase === 2) return;
    const target = page.getByLabel('操作对象');
    await target.selectOption(screw.roots[phase]);
    await page.getByLabel('手工具').selectOption('hex');
    await button('预装所选螺钉').click();
    await count(phase + 1);
  }

  async function knee(phase) {
    await go('/bpx/knee.html');
    if (phase === 0) {
      await page.getByPlaceholder('输入姓名或学号').fill('课堂回退验收');
      await button('开始引导练习').click();
      for (const id of ['side-L', 'motor-KNEE', 'spec-M3×8']) await choose(id);
      await page.getByLabel('领用数量').fill('6');
      await page.getByRole('button', {name:/提交领料单/}).click();
      await heading('定向入座');
    } else if (phase === 1) {
      await heading('定向入座');
      await choose('face-arrow');
      await choose('slot-lower');
      await page.getByRole('button', {name:/沿导向入座/}).click();
    }
    if (phase) await heading('预装与终紧');
    const record = await getRecord('bpx.knee.draft.v1');
    if (!phase) kneeID = record.id;
    assert.equal(record.id, kneeID);
    assert.equal(record.student, '课堂回退验收');
  }

  async function wrist(phase) {
    await go('/wrist/');
    await page.locator('body[data-ready="true"]').waitFor();
    const key = id => page.locator('[data-wc-key="' + id + '"]');
    const press = async (...ids) => { for (const id of ids) await key(id).click(); };
    await press('mode-exam');
    if (phase === 0) {
      await press('part-servo');
      await key('count').selectOption('4');
      await press('confirm');
      await heading('基准与朝向');
    } else if (phase === 1) {
      await heading('基准与朝向');
      await press('face-mount','orientation-forward','confirm','depth-1','depth-2','depth-3','confirm');
      for (const i of [0,1,2,3]) await press('selectHole-' + i, 'place', 'tool-hex', 'tighten');
      await press('confirm','prediction-output','jog','observation-fixed','confirm');
      for (const i of [0,1,2,3]) {
        await press('selectHole-' + i, 'inspect');
        if (await key('selectHole-' + i).getAttribute('data-state') === 'placed') break;
      }
      await press('basis-loose','diagnose','tighten','reinspect','confirm');
    }
    const record = await getRecord('axis-lab/wt01/1/exam');
    if (!phase) wristID = record.id;
    assert.equal(record.id, wristID);
    if (phase) {
      await heading('考核通过');
      const [download] = await Promise.all([page.waitForEvent('download'), key('export-complete').click()]);
      const report = await readFile(await download.path(), 'utf8');
      assert.ok(report.includes(wristID) && report.includes('100 / 100'));
      if (phase === 1) completedReport = report;
      if (phase === 2) assert.equal(report, completedReport);
    }
  }

  for (const [phase, label] of labels.entries()) {
    if (releases) {
      await page.goto('about:blank');
      await stopRelease();
      await startRelease(phase);
    }
    previous = phase !== 1;
    await go('/bpx/');
    await page.locator('.feature-card').first().waitFor();
    assert.equal(await page.getByRole('link', {name:'返回课堂首页',exact:true}).count(), releases || phase === 1 ? 1 : 0);
    for (const run of [whole, station, knee, wrist]) {
      await run(phase);
      console.log('PASS', label, run.name);
    }
  }
  assert.deepEqual(errors, []);
  console.log('Same-origin course drafts survived both directions. Completed wrist report matched byte for byte.');
} finally {
  try { await stopRelease(); } finally { await browser.close(); }
}
