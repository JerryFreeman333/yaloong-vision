// Run against the unpacked BPX + wrist classroom site.
import assert from 'node:assert/strict';
import {chromium} from '@playwright/test';

const base = new URL(process.argv[2] || 'http://127.0.0.1:5318/');
const pages = [
  ['bpx/simulator.html?feature=battery', '#system-state.ready'],
  ['bpx/assembly.html', '.wc-sim-box iframe'],
  ['bpx/stations.html#station/frame/frame-03-frameBase', '.ps-canvas iframe'],
  ['bpx/knee.html', '.bpx-knee-vp canvas'],
  ['wrist/', 'body[data-ready="true"]']
];
const mode = process.argv[3] || 'retry';
assert(['retry','disabled'].includes(mode));
const args = mode === 'disabled' ? ['--disable-webgl'] : ['--enable-unsafe-swiftshader'];
const browser = await chromium.launch({channel:'chrome',args});
try {
  const context = await browser.newContext({viewport:{width:1280,height:800}});
  const errors = [];
  context.on('page', page => page.on('pageerror', error => errors.push(error.message)));
  if (mode === 'retry') {
    // Unlike a process flag, this lets the same student and tab regain its renderer on retry.
    await context.addInitScript(() => {
      const getContext=HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext=function(type,...options) {
        return type==='webgl2' && sessionStorage.getItem('graphics-enabled')!=='yes' ?
          null : getContext.call(this,type,...options);
      };
    });
  }
  for (const [route,ready] of pages) {
    const page=await context.newPage();
    await page.goto(new URL(route,base).href);
    page.setDefaultTimeout(15000);
    const retry=page.getByRole('button',{name:'重试三维工位',exact:true});
    await retry.waitFor();
    await page.getByText(/WebGL 2 三维视图未能启动/).first().waitFor();
    if (route.includes('simulator')) {
      const drawing=page.getByRole('link',{name:/查看本地工艺图/});
      const [image]=await Promise.all([page.waitForEvent('popup'),drawing.click()]);
      await image.locator('img').evaluate(img=>img.decode());
      await image.close();
    } else if (route.startsWith('wrist')) {
      for (const name of ['查看腕部工艺卡','观看就位图解']) {
        await page.getByRole('button',{name,exact:true}).click();
        await page.getByRole('dialog').locator('canvas').waitFor();
        await page.getByRole('button',{name:'关闭工艺资料'}).click();
      }
    } else {
      await page.getByRole('button',{name:'查看本地工艺图',exact:true}).click();
      await page.getByRole('dialog').locator('img').first().evaluate(img=>img.decode());
      await page.keyboard.press('Escape');
    }
    if(mode==='retry'){
      await page.evaluate(()=>sessionStorage.setItem('graphics-enabled','yes'));
      await retry.click();
      await page.locator(ready).waitFor({timeout:60000});
      if (route.includes('assembly')||route.includes('stations')) {
        await page.locator('.wc-veil').waitFor({state:'hidden',timeout:60000});
      }
    } else {
      const back=route.startsWith('wrist')?page.locator('.startup-failure a'):page.getByRole('link',{name:'返回功能图库'});
      await back.click();
      assert.equal(new URL(page.url()).pathname,route.startsWith('wrist')?base.pathname:new URL('bpx/',base).pathname);
    }
    await page.close();
    console.log('PASS',mode,route);
  }
  if(mode==='retry'){
    const page=await context.newPage();
    await page.goto(new URL('bpx/',base).href);
    await page.evaluate(()=>sessionStorage.setItem('graphics-enabled','yes'));
    await page.route('**/bpx-runtime.glb', route=>route.fulfill({status:404,body:''}));
    await page.goto(new URL('bpx/simulator.html',base).href);
    await page.getByText(/模型或课程数据未能载入/).waitFor();
    await page.unroute('**/bpx-runtime.glb');
    await page.getByRole('button',{name:'重试三维工位'}).click();
    await page.locator('#system-state.ready').waitFor({timeout:60000});
    console.log('PASS model resource failure and retry');
  }
  assert.deepEqual(errors,[]);
} finally {
  await browser.close();
}
