import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {launchBrowser} from './browser.mjs';
const base=process.env.COMMON_SITE_URL||'http://127.0.0.1:8765/';
const browser=await launchBrowser();
try{
 const page=await browser.newPage({viewport:{width:390,height:844}});
 const errors=[];
 page.on('pageerror',error=>errors.push(error.message));
 await page.goto(new URL('workspace/#research',base).href);
 await page.getByLabel('Project name').fill('Declarative fixture');
 await page.getByRole('button',{name:'Create project'}).click();
 await page.getByRole('heading',{name:'Research thesis'}).waitFor();
 const project=await page.evaluate(()=>location.hash.split('/')[1]);
 for(const [index,name] of ['FIRST','SECOND'].entries()){
  await page.goto(new URL('workspace/#datasets',base).href);
  const rows=Array.from({length:70},(_,i)=>[new Date(Date.UTC(2024,0,i+1)).toISOString().slice(0,10),
    (100+i*(index+.2)+Math.sin(i/3)*9).toFixed(3),1000].join(','));
  await page.getByLabel('CSV source').setInputFiles({name:name+'.csv',mimeType:'text/csv',buffer:Buffer.from('Date,Close,Volume\n'+rows.join('\n'))});
  await page.getByLabel('Optional symbol label').fill(name);
  await page.getByRole('button',{name:'Import and validate'}).click();
  await page.getByRole('heading',{name:'Observation summary'}).waitFor();
 }
 await page.goto(new URL('workspace/#research/'+project+'/multiasset',base).href);
 const form=page.locator('form[data-form^=multiasset-run]');
 await form.locator('[name=rule]').selectOption('custom');
 await page.getByLabel('Entry indicator 2').selectOption('sma-spread');
 await page.getByLabel('Previous-close volume cap (%)').fill('12');
 await page.getByLabel('Additional impact (bps per side)').fill('7');
 await page.getByRole('button',{name:'Save specification to project'}).click();
 await page.getByRole('status').filter({hasText:'Strategy specification saved to the project.'}).waitFor();
 await form.locator('[name=rule]').selectOption('custom');
 await page.getByLabel('Saved strategy specification').selectOption({label:'strategies/daily-rules.json'});
 await page.getByLabel('Strategy asset 1',{exact:true}).selectOption({label:'FIRST · FIRST.csv'});
 await page.getByLabel('Strategy asset 2',{exact:true}).selectOption({label:'SECOND · SECOND.csv'});
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
 await page.getByRole('button',{name:'Run multi-asset backtest'}).click();
 await page.getByRole('heading',{name:'Multi-asset holdout performance'}).waitFor();
 await page.setViewportSize({width:1366,height:900});
 await page.getByRole('link',{name:'Validation checks'}).click();
 await page.getByRole('heading',{name:'Cost sensitivity'}).waitFor();
 await page.getByRole('row').filter({hasText:'Final cash plus marked positions'}).getByText('Passed').waitFor();
 await page.getByRole('link',{name:'Strategy assumptions'}).click();
 const download=page.waitForEvent('download');
 await page.getByRole('button',{name:'Export strategy specification'}).click();
 const spec=JSON.parse(await readFile(await (await download).path(),'utf-8'));
 assert.equal(spec.impactBps,7);
 assert.equal(spec.participation,.12);
 assert.equal(spec.entry.conditions.length,2);
 await page.reload();
 await page.getByRole('heading',{name:'Strategy assumptions and provenance'}).waitFor();
 await page.getByRole('link',{name:/Open equity in Canvas/}).click();
 await page.getByRole('button',{name:'Load strategy equity'}).click();
 await page.locator('#provenance').filter({hasText:'common-multiasset-declarative-v3'}).waitFor();
 assert.deepEqual(errors,[]);
 console.log('Declarative strategy builder, saved specification, validation, export and Canvas passed.');
}finally{await browser.close();}
