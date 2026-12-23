'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const corporate=require('../docs/terminal/corporate-evidence.js');
const relationship=require('../docs/workspace/relationship.js');

const profile={cik:'9876543210',company_name:'Synthetic Industrial Example',sic:'3500',industry:'Test equipment'};
const acc=(year,suffix='000001')=>'9876543210-'+String(year).slice(-2)+'-'+suffix;
const filing=(year,amount,options={})=>({
  value:amount,unit:'USD',tag:'Fixture',form:'10-K',accession:acc(year),filed:`${year+1}-02-15`,
  available_at:`${year+1}-02-15T16:30:00Z`,url:'https://www.sec.gov/Archives/edgar/data/9876543210/'+acc(year).replaceAll('-','')+'/fixture.htm',
  ...options
});
function fiscalYear(year,values) {
  return {period_start:`${year}-01-01`,period_end:`${year}-12-31`,
    values:Object.fromEntries(Object.entries(values).map(([key,amount])=>[key,filing(year,amount)]))};
}
const close=(actual,expected)=>assert.ok(Math.abs(actual-expected)<1e-10,`${actual} ≠ ${expected}`);
const annual=()=>({period:'annual',profile,cutoff:'2026-04-01T00:00:00Z',retrieved_at:'2026-04-01T00:00:00Z',statements:[
  fiscalYear(2023,{revenue:100,inventory:10,operating_income:20,net_income:10,capital_expenditure:6,
    operating_cash_flow:15,total_assets:80,total_liabilities:53,cash_and_equivalents:7,total_debt:27}),
  fiscalYear(2024,{revenue:110,inventory:11,operating_income:22,net_income:11,capital_expenditure:7,
    operating_cash_flow:18,total_assets:90,total_liabilities:56,cash_and_equivalents:7,total_debt:25}),
  fiscalYear(2025,{revenue:121,inventory:14,operating_income:25,net_income:15,capital_expenditure:9,
    operating_cash_flow:20,total_assets:100,total_liabilities:58,cash_and_equivalents:10,total_debt:25})
]});

test('ratios match independent arithmetic and omit measurement bases that mix currencies or accessions',()=>{
  const snapshot=annual(), statement=snapshot.statements.at(-1);
  const data=Object.fromEntries(corporate.ratios(statement).map(item=>[item.key,item.value]));
  close(data['operating-margin'],25/121);
  close(data['net-margin'],15/121);
  close(data['debt-to-assets'],.25);
  close(data['cash-to-debt'],.4);
  close(data['cash-conversion'],4/3);
  assert.equal(data['cash-after-capex'],11);
  statement.values.total_debt.unit='EUR';
  statement.values.capital_expenditure.accession=acc(2025,'000055');
  const present=corporate.ratios(statement).map(ratio=>ratio.key);
  assert.ok(!present.includes('debt-to-assets')&&!present.includes('cash-to-debt')&&!present.includes('cash-after-capex'));
});

test('sourced opportunities distinguish observed growth from causal hypotheses',()=>{
  const snapshot=annual(), opportunities=corporate.opportunities(snapshot);
  assert.deepEqual(opportunities.map(item=>item.id),['inventory-sales','capex-sales','income-cash']);
  const inventory=opportunities[0];
  assert.match(inventory.observation,/27.273% versus 10%/);
  assert.equal(inventory.cik,profile.cik);
  assert.deepEqual(inventory.evidence.map(item=>item.value),[11,14,110,121]);
  assert.match(inventory.evidence[0].url,/^https:\/\/www.sec.gov\/Archives\/edgar\/data\//);
  assert.match(inventory.method,/held-out|subsequent/);
  assert.ok(inventory.requiredDatasets.length&&inventory.confounders.length&&inventory.invalidation);
  const edges=corporate.relationships(snapshot,'inventory-sales');
  assert.deepEqual(edges.map(edge=>edge.kind),['documented','documented','proposed']);
  assert.deepEqual(edges.map(edge=>edge.effectiveDate),[null,'2025-12-31',null]);
  assert.equal(edges[0].to.id,'sic:3500');
  assert.equal(edges[2].from.id,edges[1].to.id);
  assert.notEqual(edges[2].evidence.length,0);
});

test('chart and paired evidence carry stable CSV, legitimate zero values and independently known availability',async()=>{
  const snapshot=annual();
  snapshot.statements[0].values.revenue.value=0;
  snapshot.statements[2].values.inventory.available_at=null;
  const data=corporate.chart(snapshot);
  assert.equal(data.columns[0],'Date');
  assert.ok(data.fields.includes('Revenue') && data.fields.includes('Inventory'));
  assert.equal(data.first,'2023-12-31');
  assert.equal(data.last,'2025-12-31');
  assert.match(data.source,/^2023-12-31,0,/m);
  const pairs=corporate.pairs(snapshot,'inventory-sales');
  assert.equal(pairs.rows,1);
  assert.equal(pairs.timeSafe,false);
  const x=await relationship.input(pairs.predictor.source,pairs.predictor.title);
  const y=await relationship.input(pairs.outcome.source,pairs.outcome.title);
  close(x.rows[0].value,14/11-1);
  close(y.rows[0].value,0.1);
  assert.equal(x.rows[0].availability,null);
  assert.equal(y.rows[0].availability,Date.parse('2026-02-15T16:30:00.000Z'));
  assert.throws(()=>relationship.analyze(x,y,{mode:'forecast',lag:1,holdout:30}),/Available At/);
});

test('uncited, malformed, non-comparable and post-cutoff issuer facts cannot create a latest growth opportunity',()=>{
  const missing=annual();
  missing.statements.at(-1).values.inventory.url='https://www.sec.gov.example/Archives/edgar/data/fixture';
  missing.statements.at(-1).values.capital_expenditure.available_at='2026-99-99T12:01:00Z';
  missing.statements.at(-1).values.operating_cash_flow.available_at=missing.cutoff;
  assert.deepEqual(corporate.opportunities(missing),[]);
  const stale=annual();
  stale.statements[2].period_start='2025-06-01';
  assert.deepEqual(corporate.opportunities(stale).map(item=>item.periodEnd),['2024-12-31']);
  const duplicate=annual();
  duplicate.statements.push(structuredClone(duplicate.statements.at(-1)));
  assert.ok(corporate.chart(duplicate).observations.every(row=>row.date!=='2025-12-31'));
  assert.equal(corporate.chart({...duplicate,statements:Array(65).fill(duplicate.statements[0])}),null);
});

test('quarterly growth is based on the prior comparable fiscal quarter and excludes cumulative disclosures',()=>{
  const rows=[];
  for(let index=0;index<12;index++){
    const year=2022+Math.floor(index/4), quarter=index%4;
    const revenue=100+20*quarter+4*index, inventory=100+20*quarter+10*index;
    const iso=date=>date.toISOString().slice(0,10);
    const period_start=iso(new Date(Date.UTC(year,quarter*3,1)));
    const period_end=iso(new Date(Date.UTC(year,quarter*3+3,0)));
    const filed=iso(new Date(Date.UTC(year,quarter*3+4,15)));
    rows.push({period_start,period_end,values:Object.fromEntries(Object.entries({revenue,inventory}).map(([key,value])=>[
      key,filing(year,value,{form:'10-Q',filed,available_at:filed+'T21:05:00.000Z'})
    ]))});
  }
  const snapshot={profile,period:'quarterly',statements:rows,cutoff:'2025-05-01T00:00:00Z'};
  const pairs=corporate.pairs(snapshot,'inventory-sales');
  assert.equal(pairs.rows,8);
  assert.equal(pairs.first,'2023-03-31');
  const [date,value]=pairs.predictor.source.split('\n')[1].split(',');
  assert.equal(date,'2023-03-31');
  close(Number(value),.4);
  snapshot.statements[4].period_start='2022-10-01';
  assert.equal(corporate.pairs(snapshot,'inventory-sales').rows,6);
});
