import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {launchBrowser} from './browser.mjs';

const browser=await launchBrowser();
const base=process.env.COMMON_SITE_URL||'http://127.0.0.1:8765/';
try {
  const page=await browser.newPage({viewport:{width:390,height:844}});
  page.setDefaultTimeout(12_000);
  const errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  if(process.env.COMMON_PLOTLY_FILE) await page.route('https://cdn.plot.ly/plotly-3.3.1.min.js',route=>route.fulfill({
    path:process.env.COMMON_PLOTLY_FILE,contentType:'application/javascript',headers:{'Access-Control-Allow-Origin':'*'}
  }));
  const cors={'Access-Control-Allow-Origin':'*'};
  const periods=Array.from({length:43},(_,i)=>i);
  await page.route(url=>url.hostname==='api.fiscaldata.treasury.gov',route=>route.fulfill({json:{
    data:periods.map(i=>({record_date:new Date(Date.UTC(2022,i+1,0)).toISOString().slice(0,10),
      security_desc:'Treasury Bills',avg_interest_rate_amt:(3+i/50+Math.cos(i/5)).toFixed(4)}))
  },headers:cors}));
  await page.route(url=>url.hostname==='api.bls.gov',route=>{
    const seriesID=new URL(route.request().url()).pathname.split('/').at(-1);
    const data=periods.map(i=>({year:String(2022+Math.floor(i/12)),
      period:'M'+String(i%12+1).padStart(2,'0'),value:(100+i*i/35+i%5).toFixed(4)}));
    return route.fulfill({json:{status:'REQUEST_SUCCEEDED',Results:{series:[{seriesID,data}]}},headers:cors});
  });
  await page.route(url=>url.hostname==='api.worldbank.org',route=>route.fulfill({status:429,body:'rate limited',headers:cors}));
  await page.route(url=>url.hostname==='www.ncei.noaa.gov',route=>route.fulfill({status:503,body:'unavailable',headers:cors}));
  await page.goto(new URL('workspace/alpha/',base).href);
  await page.getByRole('button',{name:'Scan available data'}).click();
  await page.locator('#scan-status').filter({hasText:'4 of 6 sources screened'}).waitFor();
  await page.getByRole('button',{name:'Review cross-source hypothesis'}).click();
  await page.locator('#observation').filter({hasText:'across 31 matched months'}).waitFor();
  await page.getByRole('button',{name:'Start Research'}).click();
  const plan=page.locator('textarea[name=notes]');
  assert.match(await plan.inputValue(),/Outcome snapshot SHA-256 [a-f0-9]{64}/);
  await page.getByRole('link',{name:'Relationship tests'}).click();
  const form=page.locator('form[data-form^="relationship-run"]');
  for(const side of ['predictor','outcome']) assert.match(await form.locator('[name='+side+']').inputValue(),/^[a-f0-9]{64}$/);
  assert.equal(await form.locator('[name=calendar]').inputValue(),'month');
  assert.equal(await form.locator('[name=xTransform]').inputValue(),'year-growth');
  assert.equal(await form.locator('[name=yTransform]').inputValue(),'month-change');
  await form.locator('[name=mode]').selectOption('forecast');
  await form.locator('[name=lag]').fill('1');
  await page.getByRole('button',{name:'Run relationship test'}).click();
  await page.locator('#notice').filter({hasText:'require explicit Available At'}).waitFor();
  await form.locator('[name=mode]').selectOption('descriptive');
  await page.getByRole('button',{name:'Run relationship test'}).click();
  await page.getByRole('heading',{name:'Relationship evidence'}).waitFor();
  const reportUrl=page.url();
  const download=page.waitForEvent('download');
  await page.getByRole('button',{name:'Export experiment JSON'}).click();
  const report=JSON.parse(await readFile(await (await download).path(),'utf8'));
  assert.equal(report.mode,'descriptive');
  assert.equal(report.sources[0].provenance.id,'bls:CUUR0000SA0');
  assert.equal(report.sources[1].provenance.id,'treasury:bills');
  assert.ok(report.sources.every(source=>source.sha256===source.id));
  assert.equal(report.points.length,report.testSize);
  assert.ok(report.points.every(point=>point.xAvailable===null&&point.yAvailable===null));
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
  await page.reload();
  await page.getByRole('heading',{name:'Relationship evidence'}).waitFor();
  await page.getByRole('link',{name:/Create linked multi-asset backtest/}).click();
  const strategyUrl=page.url();
  await page.getByRole('heading',{name:'Multi-asset strategy'}).waitFor();
  await page.getByText('Import at least two daily CSV datasets to begin.').waitFor();
  for(const [name,offset] of [['FIX-A',1],['FIX-B',4]]){
    await page.goto(new URL('workspace/#datasets',base).href);
    const rows=Array.from({length:120},(_,index)=>[
      new Date(Date.UTC(2024,0,index+1)).toISOString().slice(0,10),
      (70+offset*index/5+3*Math.sin(index/4)).toFixed(4)
    ].join(','));
    await page.locator('input[name=csv]').setInputFiles({name:name+'.csv',mimeType:'text/csv',
      buffer:Buffer.from('Date,Close\n'+rows.join('\n'))});
    await page.locator('input[name=symbol]').fill(name);
    await page.getByRole('button',{name:'Import and validate'}).click();
    await page.getByRole('heading',{name:name+'.csv',exact:true}).waitFor();
  }
  await page.goto(strategyUrl);
  assert.equal(await page.locator('select[name=evidence]').inputValue(),report.id);
  await page.getByLabel('Strategy asset 1',{exact:true}).selectOption({label:'FIX-A · FIX-A.csv'});
  await page.getByLabel('Strategy asset 2',{exact:true}).selectOption({label:'FIX-B · FIX-B.csv'});
  await page.locator('select[name=rule]').selectOption('both');
  await page.getByRole('button',{name:'Run multi-asset backtest'}).click();
  await page.getByRole('heading',{name:'Multi-asset holdout performance'}).waitFor();
  await page.getByRole('link',{name:'Strategy assumptions'}).click();
  const linked=page.getByRole('link',{name:report.id});
  await linked.click();
  await page.getByRole('link',{name:'Open linked backtest'}).waitFor();

  await page.setViewportSize({width:1366,height:900});
  await page.getByRole('link',{name:/Open experiment in Canvas/}).click();
  await page.getByRole('button',{name:'Load experiment application'}).click();
  await page.locator('#application-status').filter({hasText:report.testSize+' source rows used'}).waitFor();
  assert.equal(await page.locator('#application-panels [data-chart-panel]').count(),3);
  const table=page.locator('#application-panels').getByRole('table');
  assert.match(await table.textContent(),/Predictor.*Observed.*Fitted/);
  assert.equal(await table.locator('tbody tr').count(),report.testSize);
  assert.match(await page.locator('#provenance').textContent(),new RegExp(report.id));
  await page.getByRole('button',{name:'Save application revision'}).click();
  await page.locator('#application-status').filter({hasText:'Application revision saved'}).waitFor();

  const other=await browser.newPage();
  await other.goto(page.url());
  await other.getByRole('button',{name:'Load experiment application'}).click();
  await other.locator('#status').filter({hasText:'Experiment unavailable on this device.'}).waitFor();
  await other.close();

  await page.goto(reportUrl);
  await page.getByRole('button',{name:'Review summary for sharing'}).click();
  const summary=await page.getByLabel('Research summary').inputValue();
  assert.match(summary,/Holdout RMSE/);
  assert.match(summary,new RegExp(report.sources[1].sha256));
  assert.doesNotMatch(summary,/https:|Date,Predictor,Observed,Fitted/);
  await page.getByRole('button',{name:'Continue to Community'}).click();
  await page.waitForURL('**/live/');
  assert.deepEqual(errors,[]);
  console.log('Verified paired Alpha discovery, date gates, persisted relationship results, isolation by browser context, Canvas and reviewed community handoff.');
} finally { await browser.close(); }
