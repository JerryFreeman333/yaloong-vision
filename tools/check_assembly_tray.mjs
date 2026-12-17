// Exercise actual course entry points. The bench marker's stem points at the first waiting CAD occurrence.
import assert from 'node:assert/strict';
import {chromium,expect} from '@playwright/test';

const base=new URL(process.argv[2]||'http://127.0.0.1:5318/bpx/');
const browser=await chromium.launch({channel:'chrome',args:['--enable-unsafe-swiftshader','--use-angle=swiftshader']});
const page=await browser.newPage({viewport:{width:1440,height:900}});
const errors=[];
page.on('pageerror',error=>errors.push(error.message));
page.setDefaultTimeout(50000);
const go=route=>page.goto(new URL(route,base).href);
const station=()=>page.frameLocator('iframe');
const stock=scope=>scope.getByRole('combobox',{name:'托盘待装零件'}).locator('option');
const options=async(scope,n)=>expect(stock(scope)).toHaveCount(n,{timeout:50000});
const progress=n=>expect(page.locator('.wc-cellfoot')).toContainText('本章已完成 '+n+' /');
const modal=()=>page.getByRole('dialog');
async function inspectKeyboard(scope, pattern){
  const list=scope.getByRole('combobox',{name:'托盘待装零件'});
  const choice=await list.locator('option').evaluateAll((nodes,pattern)=>{
    const option=nodes.find(n=>new RegExp(pattern).test(n.textContent));
    return option && {id:option.value,label:option.textContent};
  },pattern);
  assert.ok(choice);
  await list.selectOption(choice.id);
  await scope.getByRole('button',{name:'查看零件'}).press('Enter');
  await expect(modal().getByRole('heading')).toHaveText(choice.label);
  await modal().getByRole('button',{name:'放大'}).click();
  await modal().locator('canvas').press('ArrowRight');
  await modal().getByRole('button',{name:'返回装配'}).click();
}
try{
  await go('whole.html');
  const frame=station();
  await options(frame,41);
  await inspectKeyboard(frame,'M6');
  await progress(0);
  const marker=frame.locator('.bench-pick');
  await marker.scrollIntoViewIfNeeded();
  let box=await marker.boundingBox();
  const x=box.x+box.width/2+7,y=box.y+box.height+12;
  await page.mouse.click(x,y);
  await expect(modal()).toBeVisible();
  await modal().getByRole('button',{name:'返回装配'}).click();
  await progress(0);await options(frame,41);
  box=await marker.boundingBox();
  await page.mouse.move(box.x+box.width/2,box.y+box.height/2);await page.mouse.down();
  await page.mouse.move(box.x+box.width/2+12,box.y+box.height/2);
  const seat=frame.locator('.bench-place');await expect(seat).toBeVisible();
  const drop=await seat.boundingBox();
  await page.mouse.move(drop.x+drop.width/2,drop.y+drop.height/2,{steps:5});await page.mouse.up();
  await progress(1);await options(frame,40);
  await page.reload();await progress(1);await options(frame,40);
  await frame.locator('[data-step=prev]').click();await progress(0);await options(frame,41);
  console.log('PASS 整机 41 件、托盘 CAD 实点查看、键盘选螺钉、首件拖放、刷新与撤销');

  await go('stations.html#station/frame/frame-03-frameBase');
  await options(frame,4);
  await inspectKeyboard(frame,'M6');
  const target=page.getByLabel('操作对象');
  const id=await stock(frame).first().getAttribute('value');
  await target.selectOption(id);await page.getByLabel('手工具').selectOption('hex');
  await page.getByRole('button',{name:'预装所选螺钉'}).click();
  await expect(page.locator('.ps-counts b').first()).toHaveText('1 / 4');
  await options(frame,3);
  await page.reload();await options(frame,3);
  await go('stations.html#station/battery/battery-01');
  await page.locator('.ps-canvas .wc-veil').waitFor({state:'hidden'});
  await options(frame,0);
  await go('stations.html#station/battery/battery-04');
  await options(frame,1);
  await inspectKeyboard(frame,'电池');
  await options(frame,1);
  const packId=await stock(frame).first().getAttribute('value');
  await page.reload();await options(frame,1);
  await target.selectOption(packId);await options(frame,0);
  await page.getByRole('button',{name:'推入电池'}).click();
  await expect(page.getByRole('heading',{name:'质量交检'})).toBeVisible({timeout:25000});
  await page.reload();
  await expect(page.getByRole('heading',{name:'质量交检'})).toBeVisible();
  await options(frame,0);
  await page.getByRole('button',{name:'撤销',exact:true}).click();
  await expect(page.getByRole('heading',{name:'三维操作'})).toBeVisible();
  await options(frame,1);
  await inspectKeyboard(frame,'电池');
  console.log('PASS 单项预装、纯操作空盘、电池开把手备料、查看、取用、推入与撤销恢复');

  await go('simulator.html?feature=assembly');
  await options(page,41);
  const chapters=page.getByRole('combobox',{name:'选择装配章节'});
  await chapters.selectOption('legs');await options(page,84);
  await inspectKeyboard(page,'电机');await chapters.selectOption('mount');await options(page,34);
  await inspectKeyboard(page,'腿');await chapters.selectOption('battery');await options(page,1);
  await inspectKeyboard(page,'电池');
  console.log('PASS 独立装配章节库存、已拼装腿组件、电池整体');
  assert.deepEqual(errors,[]);
}finally{await browser.close();}
