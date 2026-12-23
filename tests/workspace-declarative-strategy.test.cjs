'use strict';
const assert=require('node:assert/strict');
const test=require('node:test');
const S=require('../docs/workspace/strategy.js');
const E=require('../docs/lab/research-engine.js');
const condition={indicator:'return',period:2,operator:'above',threshold:0};
const spec={version:1,entry:{match:'all',conditions:[condition]},exit:{match:'any',conditions:[]},trailingStop:.1,participation:.1,impactBps:100};
const config={rule:'custom',spec,fast:2,slow:10,holdout:.3,capital:10000,size:.5,commissionBps:100,slippageBps:0,stopLoss:0,takeProfit:0};
const day=i=>new Date(Date.UTC(2024,0,i+1)).toISOString().slice(0,10);
const a=Array.from({length:50},(_,i)=>({date:day(i),close:i<36?100+i:i===36?120:i===38?112:110,volume:i===36?20:100}));
const b=a.map(bar=>({...bar,close:100}));
const assets=[{id:'actual-a',bars:a,adjustedClose:false},{id:'actual-b',bars:b,adjustedClose:false}];
const close=(actual,expected)=>assert.ok(Math.abs(actual-expected)<1e-8,actual+' versus '+expected);

test('cash reconciliation, prior-volume partial fills and next-close trailing exits',()=>{
 const report=S.run(assets,config);
 assert.equal(report.version,S.CUSTOM_VERSION);
 assert.equal(report.testFrom,day(35));
 const [buy,first,second]=report.tradeLog;
 assert.equal(report.tradeLog.length,3);
 assert.deepEqual([buy.units,buy.signalDate,buy.executionDate],[10,day(34),day(35)]);
 assert.deepEqual([first.units,first.reason,first.signalDate,first.executionDate],[2,'trailing-stop',day(36),day(37)]);
 assert.deepEqual([second.units,second.signalDate,second.executionDate],[8,day(36),day(38)]);
 close(report.finalCash,9716.6566);
 close(report.finalCash,report.finalEquity);
 assert.equal(report.liquidity.limitedExits,1);
 assert.equal(report.liquidity.unfilledExits,0);
 assert.equal(report.assets[0].units,0);
 const validation=S.validateRun(report);
 assert.ok(validation.markReconciled&&validation.normalizedEquityReconciled&&validation.chronologicalTrades);
 assert.deepEqual(validation,S.validateRun(S.run(assets,JSON.parse(JSON.stringify(config)))));
});

test('Boolean entry uses only previously observed closes and volume',()=>{
 const both={...config,spec:{...spec,entry:{match:'all',conditions:[condition,{...condition,threshold:.5}]}}};
 assert.equal(S.run(assets,both).tradeLog.length,0);
 const either={...both,spec:{...both.spec,entry:{...both.spec.entry,match:'any'}}};
 const first=S.run(assets,either).tradeLog[0];
 const revised=assets.map(asset=>({...asset,bars:asset.bars.map((row,i)=>i>35?{...row,close:1,volume:0}:row)}));
 assert.deepEqual(S.run(revised,either).tradeLog[0],first);
});

test('unsupported data and malformed strategies are rejected',()=>{
 assert.throws(()=>S.specification({...spec,script:'unexpected'}),/version 1/);
 assert.throws(()=>S.specification({...spec,entry:{match:'all',conditions:[]}}),/Boolean/);
 assert.throws(()=>S.specification({...spec,entry:{match:'all',conditions:[{...condition,period:Infinity}]}}),/supported indicators/);
 const missing=assets.map(asset=>({...asset,bars:asset.bars.map(row=>({...row,volume:undefined}))}));
 assert.throws(()=>S.run(missing,config),/integer share volume/);
 assert.throws(()=>S.run([{...assets[0],adjustedClose:true},assets[1]],config),/unadjusted/);
 const weekly=assets.map(asset=>({...asset,bars:asset.bars.map((row,i)=>({...row,date:day(i*7)}))}));
 assert.throws(()=>S.run(weekly,config),/Weekly/);
 const intraday='Date,Close\n'+a.map(row=>row.date+'T15:30:00Z,'+row.close).join('\n');
 assert.throws(()=>E.parseCsv(intraday,{dailyOnly:true}),/date-only/);
});

test('benchmark risk matches independent two-period results',()=>{
 const risk=S.benchmarkRisk([1,1.01,1.01*.98],[1,1.02,1.02*.96]);
 close(risk.beta,.5);
 close(risk.annualAlpha,0);
 close(risk.downsideDeviation,Math.sqrt(.0004/2*252));
 close(risk.trackingError,Math.sqrt((.015**2+.015**2)*252));
 close(risk.informationRatio,.005*Math.sqrt(252)/Math.sqrt(.015**2+.015**2));
 const flat=S.benchmarkRisk([1,1,1],[1,1,1]);
 assert.equal(flat.sortino,null);
 assert.equal(flat.beta,null);
 assert.equal(flat.informationRatio,null);
});
