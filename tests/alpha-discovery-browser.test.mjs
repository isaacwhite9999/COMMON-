import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {launchBrowser} from './browser.mjs';

const browser=await launchBrowser();
try {
  const page=await browser.newPage({viewport:{width:390,height:844}});
  page.setDefaultTimeout(10_000);
  const errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  const base=process.env.COMMON_SITE_URL||'http://127.0.0.1:8765/';
  let requests=0;
  let blsRequests=0,wbRequests=0,noaaRequests=0;
  await page.route(url=>url.hostname==='api.fiscaldata.treasury.gov',route=>{
    requests++;
    const data=Array.from({length:17},(_,i)=>({record_date:new Date(Date.UTC(2024,i,1)).toISOString().slice(0,10),
      security_desc:'Treasury Bills',avg_interest_rate_amt:String(i===16?16:4+i%2)})).reverse();
    return route.fulfill({json:{data},headers:{'Access-Control-Allow-Origin':'*'}});
  });
  await page.route(url=>url.hostname==='api.bls.gov',route=>{
    if(/CES(?:0000000001|2000000001)$/.test(route.request().url()))return route.fulfill({status:429,body:'rate limited',headers:{'Access-Control-Allow-Origin':'*'}});
    blsRequests++;
    const data=Array.from({length:26},(_,i)=>({year:String(2023+Math.floor(i/12)),
      period:'M'+String(i%12+1).padStart(2,'0'),value:'100'}));
    return route.fulfill({json:{status:'REQUEST_SUCCEEDED',Results:{series:[{seriesID:'CUUR0000SA0',data}]}},
      headers:{'Access-Control-Allow-Origin':'*'}});
  });
  await page.route(url=>url.hostname==='api.worldbank.org',route=>{
    wbRequests++;
    return route.fulfill({status:429,body:'rate limited',headers:{'Access-Control-Allow-Origin':'*'}});
  });
  const weatherYear=new Date().getUTCFullYear()-1;
  await page.route(url=>url.hostname==='www.ncei.noaa.gov',route=>{
    noaaRequests++;
    return route.fulfill({json:{
      description:{title:'Contiguous U.S. Average Temperature',units:'Degrees Fahrenheit'},
      data:{[(weatherYear-1)+'08']:{value:73},[weatherYear+'08']:{value:77},[weatherYear+'09']:{value:92}}
    },headers:{'Access-Control-Allow-Origin':'*'}});
  });
  await page.goto(new URL('workspace/#research',base).href);
  await page.getByRole('link',{name:/Open Alpha Discovery/}).click();
  await page.getByRole('heading',{name:'Alpha Discovery'}).waitFor();
  assert.equal(requests,0);
  assert.equal(blsRequests+wbRequests+noaaRequests,0);
  await page.getByRole('button',{name:'Scan available data'}).click();
  await page.locator('#scan-status').filter({hasText:'3 of 6 sources screened'}).waitFor();
  assert.equal(requests,1);
  assert.equal(blsRequests,1);
  assert.equal(wbRequests,1);
  assert.match(await page.locator('#scan-results').textContent(),/Provider limit reached/);
  assert.equal(await page.getByRole('button',{name:'Review hypothesis'}).count(),3);
  const weatherCandidate=page.locator('#scan-results article').filter({hasText:'Contiguous U.S. monthly average temperature'});
  await weatherCandidate.getByRole('button',{name:'Review hypothesis'}).click();
  await page.locator('#observation').filter({hasText:'4.0000 °F from the same month a year earlier'}).waitFor();
  assert.match(await page.locator('#question').textContent(),/higher U.S. electricity demand/);
  assert.equal(noaaRequests,1,'weather briefing reuses its screened snapshot');
  const candidate=page.locator('#scan-results article').filter({hasText:'Treasury bill average interest rate'});
  await candidate.getByRole('button',{name:'Review hypothesis'}).click();
  await page.locator('#status').filter({hasText:'Briefing generated'}).waitFor();
  assert.equal(requests,1,'briefing reuses screened snapshot');
  assert.equal(await page.locator('#question').textContent(),'Do changes in Treasury bill funding rates precede changes in short-term financing activity?');
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
  await page.getByRole('button',{name:'Generate briefing'}).click();
  const status=page.locator('#status');
  await status.filter({hasText:'Briefing generated'}).waitFor();
  assert.equal(requests,1);
  await page.getByRole('heading',{name:/Do changes in Treasury bill funding rates/}).waitFor();
  await page.getByRole('button',{name:'Save hypothesis'}).click();
  await status.filter({hasText:'Hypothesis saved'}).waitFor();
  await page.reload();
  assert.match(await page.locator('#history').textContent(),/Saved/);
  await page.getByRole('button',{name:'Generate briefing'}).click();
  await status.filter({hasText:'Briefing generated'}).waitFor();
  const download=page.waitForEvent('download');
  await page.getByRole('button',{name:'Export evidence JSON'}).click();
  const report=JSON.parse(await readFile(await (await download).path(),'utf8'));
  assert.ok(report.observations.every(row=>row.availableAt===null));
  assert.match(report.sha256,/^[a-f0-9]{64}$/);
  await page.getByRole('button',{name:'Start Research'}).click();
  await page.getByRole('link',{name:'Research notebook',exact:true}).waitFor();
  assert.match(await page.locator('textarea[name=notes]').inputValue(),/Freeze lag and controls/);
  await page.getByRole('link',{name:'Backtest',exact:true}).click();
  await page.getByLabel('Saved dataset').waitFor();
  assert.equal(await page.getByLabel('Saved dataset').locator('option').count(),1);
  await page.goto(new URL('workspace/alpha/',base).href);
  await page.getByRole('button',{name:'Mark completed'}).click();
  assert.match(await page.locator('#history').textContent(),/Completed/);
  await page.getByRole('button',{name:'Generate briefing'}).click();
  await status.filter({hasText:'Briefing generated'}).waitFor();
  await page.getByRole('button',{name:'Save dataset and open Canvas'}).click();
  await page.getByRole('button',{name:'Load dataset',exact:true}).click();
  await page.locator('#source').filter({hasText:'Treasury bill average interest rate'}).waitFor();
  await page.getByRole('link',{name:'Official series'}).waitFor();
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
  assert.deepEqual(errors,[]);
  console.log('Alpha briefing, explicit retrieval, persistence, project creation, price isolation and Canvas handoff passed.');
} finally { await browser.close(); }
