'use strict';
const assert=require('node:assert/strict');
const test=require('node:test');
const data=require('../docs/shared/financial-data.js');
const alpha=require('../docs/workspace/alpha/engine.js');
const bill='treasury:bills';
const weather='noaa:cag:110:tavg';
const construction='bls:CES2000000001';
const payload=(n=16,missing=-1)=>({data:Array.from({length:n},(_,index)=>({
  record_date:new Date(Date.UTC(2024,index,1)).toISOString().slice(0,10),security_desc:'Treasury Bills',
  avg_interest_rate_amt:String(index===n-1?20:index%3)
})).filter((_,i)=>i!==missing).reverse()});

test('provider snapshots preserve null values and reject malformed or duplicate provider responses',()=>{
  const wb=(date,value)=>({indicator:{id:'FP.CPI.TOTL.ZG'},countryiso3code:'USA',date,value});
  const observed=data.normalize('worldbank:USA:FP.CPI.TOTL.ZG',[
    {page:'1',pages:'1',total:2},[wb('2024',null),wb('2023',2.1)]
  ]);
  assert.deepEqual(observed.observations.map(x=>x.value),['2.1',null]);
  assert.equal(observed.provenance.missing,1);
  assert.match(observed.source,/2023-01-01,2.1,worldbank/);
  assert.ok(observed.observations.every(item=>item.availableAt===null));
  assert.throws(()=>data.normalize(bill,{data:Array(2).fill(payload().data[0])}),/duplicate/);
  assert.throws(()=>data.normalize(bill,payload(),{from:'2025-02-30'}),/valid ascending/);
  assert.throws(()=>data.normalize(bill,payload(),{from:'2025-06-01'}),/No observations/);
});

test('robust screening compares only prior changes and never bridges a missing month',()=>{
  const source=data.normalize(bill,payload());
  const r=alpha.discover(source);
  assert.equal(r.latest.change,18);
  assert.equal(r.baseline.size,12);
  assert.ok(r.baseline.last<r.latest.date);
  assert.equal(r.baseline.center,1);
  assert.equal(r.baseline.mad,0);
  assert.equal(r.unusual,false);
  assert.equal(alpha.discover(data.normalize(bill,payload(16,14))).latest.date,'2025-02-01');
  assert.match(alpha.plan(r,'abc'),/Source vintage timestamps are required/);
  const varied=payload();
  varied.data.slice(1).forEach((item,index)=>{item.avg_interest_rate_amt=String(index%2);});
  const finite=alpha.discover(data.normalize(bill,varied));
  assert.equal(finite.baseline.mad,1);
  assert.ok(finite.unusual);
  assert.throws(()=>alpha.discover(data.normalize(bill,payload(2,0))),/no comparable/);
});

test('BLS yearly comparison aligns exact calendar months and preserves unadjusted units',()=>{
  const rows=Array.from({length:26},(_,i)=>({year:String(2023+Math.floor(i/12)),
    period:'M'+String(i%12+1).padStart(2,'0'),value:String(100+i)}));
  const p={status:'REQUEST_SUCCEEDED',Results:{series:[{seriesID:'CUUR0000SA0',data:rows}]}};
  const result=alpha.discover(data.normalize('bls:CUUR0000SA0',p));
  assert.ok(Math.abs(result.latest.change-100*(125/113-1))<1e-10);
  assert.match(result.provenance.title,/unadjusted/);
});

test('shared retrieval coalesces requests, updates on refresh and rejects unregistered sources',async()=>{
  let calls=0;
  const c=data.client(async()=>{calls++;return Response.json(payload());},()=>Date.UTC(2025,5,1));
  await Promise.all([c.load(bill),c.load(bill,{from:'2025-01-01'})]);
  assert.equal(calls,1);
  const scoped=await c.load(bill,{through:'2024-06-01'});
  assert.equal(scoped.observations.length,6);
  assert.equal(calls,1);
  await c.load(bill,{refresh:true});
  assert.equal(calls,2);
  await assert.rejects(c.load('https://example.test'),/catalog/);
});

test('catalog scan independently screens reviewed series, groups candidates, and preserves failures',async()=>{
  const b=data.catalog[1].id,w=data.catalog[2].id;
  const varied=payload();
  varied.data.slice(1).forEach((item,index)=>{item.avg_interest_rate_amt=String(index%2);});
  const treasury=data.normalize(bill,varied);
  const rows=Array.from({length:26},(_,i)=>({year:String(2023+Math.floor(i/12)),
    period:'M'+String(i%12+1).padStart(2,'0'),value:'100'}));
  const cpi=data.normalize(b,{status:'REQUEST_SUCCEEDED',Results:{series:[{seriesID:'CUUR0000SA0',data:rows}]}});
  const calls=[];
  const result=await alpha.scan([...data.catalog,{id:'unreviewed',title:'No rule'}],async id=>{
    calls.push(id);
    if(id===bill)return treasury;
    if(id===b)return cpi;
    throw Error('Provider limit reached.');
  });
  assert.deepEqual(calls,[bill,b,w,'bls:CES0000000001',construction,weather]);
  assert.deepEqual(result.map(r=>r.category),['unusual','unscored','unavailable','unavailable','unavailable','unavailable']);
  assert.equal(result[0].snapshot,treasury);
  assert.equal(result[1].hypothesis.provenance.id,b);
  assert.equal(result[2].message,'Provider limit reached.');
  assert.equal(result[2].snapshot,undefined);
  await assert.rejects(alpha.scan([data.catalog[0],data.catalog[0]],()=>{throw Error('must not load');}),/distinct/);
  const wrong=await alpha.scan([data.catalog[1]],async()=>treasury);
  assert.equal(wrong[0].category,'unavailable');
  assert.match(wrong[0].message,/identity/);
});

test('screening tolerates a complete source outage without inventing a hypothesis',async()=>{
  const result=await alpha.scan(data.catalog,async()=>{throw Error('Offline');});
  assert.equal(result.length,6);
  assert.ok(result.every(item=>item.category==='unavailable'&&!item.hypothesis));
});

test('payroll adapter preserves source identity, unit, missing data and timing limits',()=>{
  const id='bls:CES0000000001';
  const dataRows=[{year:'2025',period:'M03',value:'159099'},{year:'2025',period:'M02',value:'158999'},
    {year:'2025',period:'M01',value:'-'},{year:'2025',period:'M13',value:'90000'}];
  const response={status:'REQUEST_SUCCEEDED',Results:{series:[{seriesID:'CES0000000001',data:dataRows}]}};
  const snapshot=data.normalize(id,response);
  assert.equal(snapshot.provenance.unit,'thousands of jobs');
  assert.equal(snapshot.provenance.missing,1);
  assert.ok(snapshot.observations.every(item=>item.availableAt===null));
  assert.equal(alpha.discover(snapshot).latest.change,100);
  assert.throws(()=>data.normalize('bls:CUUR0000SA0',response),/Unexpected BLS series/);
});

test('construction employment has a distinct series identity and jobs-based change',()=>{
  const response={status:'REQUEST_SUCCEEDED',Results:{series:[{seriesID:'CES2000000001',data:[
    {year:'2025',period:'M01',value:'8300'},{year:'2025',period:'M02',value:'8308'}
  ]}]}};
  const snapshot=data.normalize(construction,response);
  const result=alpha.discover(snapshot);
  assert.deepEqual(result.latest,{date:'2025-02-01',change:8});
  assert.equal(result.rule.changeUnit,'thousand jobs');
  assert.match(result.provenance.limitations,/may be preliminary or revised/);
  assert.throws(()=>data.normalize('bls:CES0000000001',response),/Unexpected BLS series/);
});

test('NOAA temperature uses matched summer months and absolute Fahrenheit differences',()=>{
  const year=new Date().getUTCFullYear()-1;
  const archive={description:{title:'Contiguous U.S. Average Temperature',units:'Degrees Fahrenheit'},data:{
    [year+'09']:{value:100},[year+'08']:{value:70},[year+'07']:{value:78},
    [year+'06']:{value:80},
    [(year-1)+'09']:{value:60},[(year-1)+'08']:{value:null},[(year-1)+'07']:{value:75},
    [(year-1)+'06']:{value:78}
  }};
  const snapshot=data.normalize(weather,archive);
  const result=alpha.discover(snapshot);
  assert.deepEqual(result.latest,{date:year+'-07-01',change:3});
  assert.equal(snapshot.provenance.missing,1);
  assert.ok(snapshot.observations.every(record=>record.availableAt===null));
  assert.doesNotMatch(snapshot.source,new RegExp((year-1)+'-08-01'));
  assert.match(alpha.plan(result,'digest'),/3 °F from the same month a year earlier/);
  assert.match(alpha.plan(result,'digest'),/National monthly averages obscure regional extremes/);
  assert.throws(()=>data.normalize(weather,{...archive,description:{...archive.description,units:'Celsius'}}),/Unexpected NOAA temperature series/);
  assert.throws(()=>data.normalize(weather,{...archive,data:{[year+'13']:{value:70}}}),/Unexpected NOAA observation month/);
  assert.throws(()=>data.normalize(weather,{...archive,data:{[year+'08']:{value:-999}}}),/Unexpected NOAA temperature value/);
  assert.throws(()=>data.normalize(weather,{...archive,data:{[year+'08']:{value:'75'}}}),/Unexpected NOAA temperature value/);
  assert.throws(()=>data.normalize(weather,archive,{from:year+'-10-01'}),/No observations/);
});
