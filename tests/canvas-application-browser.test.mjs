import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {launchBrowser} from './browser.mjs';

const browser=await launchBrowser();
try {
  const page=await browser.newPage({viewport:{width:390,height:844}});
  page.setDefaultTimeout(12_000);
  const errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  if(process.env.COMMON_PLOTLY_FILE) await page.route('https://cdn.plot.ly/plotly-3.3.1.min.js',route=>route.fulfill({
    path:process.env.COMMON_PLOTLY_FILE,contentType:'application/javascript',headers:{'Access-Control-Allow-Origin':'*'}
  }));
  const base=process.env.COMMON_SITE_URL || 'http://127.0.0.1:8765/';
  await page.goto(new URL('workspace/canvas/',base).href);
  const source='Date,Value\n2025-01-01,10\n2025-01-02,20\n2025-01-03,30';
  const status=page.locator('#application-status');
  async function upload(text) {
    await page.getByLabel('Upload CSV').setInputFiles({name:'scenario-test.csv',mimeType:'text/csv',buffer:Buffer.from(text)});
    await status.filter({hasText:'Source ready'}).waitFor();
  }
  await upload(source);
  await page.getByLabel('Horizontal or order column').selectOption('Date');
  await page.getByLabel('Value column',{exact:true}).selectOption('Value');
  await page.getByRole('button',{name:'Run template'}).click();
  await status.filter({hasText:'3 of 3 source rows'}).waitFor();
  assert.equal(await page.locator('[data-chart-panel]').count(),2);
  const slider=page.getByRole('slider',{name:'Multiplier'});
  await slider.focus();
  await slider.press('End');
  await page.getByRole('button',{name:'Apply inputs'}).click();
  const table=page.locator('#application-panels').getByRole('table');
  await table.getByText('90',{exact:true}).waitFor();
  await page.getByRole('button',{name:'Save application revision'}).click();
  await status.filter({hasText:'Application revision saved'}).waitFor();
  const downloaded=page.waitForEvent('download');
  await page.getByRole('button',{name:'Export application JSON'}).click();
  const packet=JSON.parse(await readFile(await (await downloaded).path(),'utf8'));
  assert.equal(packet.values.Multiplier,3);
  assert.deepEqual(Object.keys(packet).sort(),['digest','spec','values']);
  assert.ok(!JSON.stringify(packet).includes('2025-01-01'));
  await page.reload();
  await upload(source.replace(',30',',31'));
  await page.getByRole('button',{name:'Open application revision'}).click();
  await status.filter({hasText:'Load the matching source CSV'}).waitFor();
  await upload(source);
  await page.getByRole('button',{name:'Open application revision'}).click();
  await table.getByText('90',{exact:true}).waitFor();
  await page.getByRole('button',{name:'Duplicate application'}).click();
  await status.filter({hasText:'Application duplicated'}).waitFor();
  assert.equal(await page.getByRole('button',{name:'Open application revision'}).count(),2);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
  assert.deepEqual(errors,[]);
  console.log('Canvas linked application, slider, worker, persistence, digest, export and mobile passed.');
} finally {
  await browser.close();
}
