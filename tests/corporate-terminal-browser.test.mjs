import assert from 'node:assert/strict';
import {launchBrowser} from './browser.mjs';
const base=process.env.COMMON_SITE_URL||'http://127.0.0.1:8765/';
const browser=await launchBrowser();
try{
 const page=await browser.newPage({viewport:{width:390,height:844}});
 const problems=[];
 page.on('pageerror',error=>problems.push(error.message));
 if(process.env.COMMON_PLOTLY_FILE)await page.route('https://cdn.plot.ly/plotly-3.3.1.min.js',route=>route.fulfill({
  path:process.env.COMMON_PLOTLY_FILE,contentType:'application/javascript',headers:{'Access-Control-Allow-Origin':'*'}
 }));
 await page.route(url=>url.hostname==='api.fiscaldata.treasury.gov',route=>route.fulfill({status:503,body:'unavailable'}));
 const cik='9876543210', issuer='Fixture Industrial Research';
 const source='https://www.sec.gov/Archives/edgar/data/'+cik+'/987654321025000001/fixture.htm';
 const statements=[2023,2024,2025].map((year,index)=>{
  const values={inventory:[10,11,14][index],revenue:[100,110,121][index],
    operating_income:[20,22,25][index],net_income:[10,11,15][index]};
  return {period_start:year+'-01-01',period_end:year+'-12-31',values:Object.fromEntries(Object.entries(values).map(([key,value])=>[key,
   {value,unit:'USD',form:'10-K',tag:key,filed:(year+1)+'-02-15',available_at:(year+1)+'-02-15T16:30:00Z',
    accession:cik+'-'+String(year).slice(-2)+'-000001',url:source}
  ]))};
 });
 await page.route('**/api/v1/research/companies**',route=>route.fulfill({json:{status:'ok',items:[
  {cik,company_name:issuer,symbol:'FIX',exchange:'Fixture exchange'}
 ]}}));
 await page.route('**/api/v1/research/companies/'+cik+'?*',route=>route.fulfill({json:{
  status:'ok',profile:{cik,company_name:issuer,industry:'Industrial equipment',sic:'3500',symbols:['FIX']},
  statements,period:'annual',retrieved_at:'2026-04-01T00:00:00Z',cutoff:'2026-04-01T00:00:00Z',filings:[
    {form:'10-K',filing_date:'2026-02-15',report_date:'2025-12-31',accepted_at:'2026-02-15T16:30:00Z',accession:cik+'-25-000001',url:source}
  ]
 }}));
 await page.goto(new URL('terminal/#companies',base).href);
 await page.getByRole('heading',{name:'Company research',exact:true}).waitFor();
 await page.getByLabel('Company, ticker or CIK').fill('FIX');
 await page.getByRole('button',{name:'Search companies'}).click();
 await page.getByRole('link',{name:'FIX · '+issuer}).waitFor();
 await page.getByLabel('Company, ticker or CIK').press('ArrowDown');
 await page.keyboard.press('Enter');
 await page.getByRole('heading',{name:issuer}).waitFor();
 await page.getByRole('button',{name:'Pin company',exact:true}).click();
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
 const company=page.url();
 await page.reload();
 await page.getByRole('button',{name:'Unpin company',exact:true}).waitFor();
 await page.getByRole('button',{name:'Financial statements',exact:true}).click();
 await page.getByRole('table',{name:'Reported statement observations'}).waitFor();
 await page.getByRole('button',{name:'Open statements in Canvas'}).click();
 await page.getByRole('button',{name:'Load dataset',exact:true}).click();
 await page.locator('#application-status').filter({hasText:/3 of 3 source rows/}).waitFor();
 await page.setViewportSize({width:1366,height:900});
 await page.goto(company);
 await page.getByRole('button',{name:'Discovery',exact:true}).click();
 const observation=page.locator('article.corporate-hypothesis').filter({hasText:'27.273% versus 10%'});
 await observation.getByRole('button',{name:'Start Research',exact:true}).click();
 await page.getByRole('heading',{name:'Research thesis'}).waitFor();
 assert.match(await page.locator('textarea[name=notes]').inputValue(),/27\.273% versus 10%/);
 await page.getByRole('link',{name:'Relationship tests',exact:true}).click();
 assert.ok(await page.locator('[name=predictor]').inputValue());
 assert.ok(await page.locator('[name=outcome]').inputValue());
 assert.deepEqual(problems,[]);
 console.log('Issuer search, durable links, watchlist, financial Canvas and substantive Workspace handoff passed.');
}finally{await browser.close();}
