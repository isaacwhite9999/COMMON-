'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const engine = require('../docs/workspace/canvas/application.js');
const {csv} = require('../docs/workspace/canvas/engine.js');
const source = csv('Date,Value\n2025-01-01,10\n2025-01-02,20\n2025-01-03,30');

test('scenario panels and linked tables use one transformed and filtered snapshot', () => {
  const spec = {...engine.template('scenario','Date','Value'),
    filter:{field:'Scenario value',input:'Multiplier',op:'gte'}};
  let rendered = engine.evaluate(spec,source,{Multiplier:2});
  assert.deepEqual(rendered.panels[0].trace.y,[10,20,30]);
  assert.deepEqual(rendered.panels[1].trace.y,[20,40,60]);
  assert.deepEqual(rendered.panels[2].rows.at(-1),['2025-01-03','30','60']);
  spec.inputs.push({name:'Floor',min:0,max:100,initial:25,step:1});
  spec.filter.input='Floor';
  rendered=engine.evaluate(spec,source,{Multiplier:2,Floor:31});
  assert.deepEqual(rendered.panels[0].trace.y,[20,30]);
  assert.deepEqual(rendered.panels[1].trace.y,[40,60]);
  assert.equal(rendered.panels[2].rows.length,2);
  assert.equal(engine.evaluate(spec,source,{Multiplier:2,Floor:90}).panels[0].kind,'empty');
  assert.throws(() => engine.evaluate(spec,source,{Multiplier:4}),/outside/);
  assert.throws(() => engine.evaluate(spec,source,{random:0}),/unsupported/i);
});

test('trailing signals are invariant to future perturbation and require unique chronology', () => {
  const spec=engine.template('trailing','Date','Value');
  const values=engine.evaluate(spec,source).panels[1].trace.y;
  assert.deepEqual(values,[10,15,20]);
  const perturbed=csv('Date,Value\n2025-01-01,10\n2025-01-02,20\n2025-01-03,9000');
  assert.deepEqual(engine.evaluate(spec,perturbed).panels[1].trace.y.slice(0,2),values.slice(0,2));
  assert.throws(() => engine.evaluate(spec,csv('Date,Value\n2025-01-01,10\n2025-01-01,20')),/strictly/);
  assert.throws(() => engine.evaluate(spec,csv('Date,Value\n2025-02-30,10\n2025-03-02,20')),/strictly/);
});

test('unknown fields, executable expressions, reference cycles and division by zero are unusable', () => {
  const spec=engine.template('scenario','Date','Value');
  assert.throws(() => engine.evaluate({...spec,script:'location.href="https://example.test"'},source),/unsupported/i);
  assert.throws(() => engine.evaluate({...spec,calculations:[{name:'New',field:'New',op:'add',constant:1}]},source),/known/);
  assert.throws(() => engine.evaluate({...spec,calculations:[{name:'Scenario value',field:'Value',op:'divide',constant:0}]},source),/nonfinite/);
});

test('strategy adapter pairs the dated equity samples and retains the original report identity', () => {
  const { strategyReports, strategySeries } = require('../docs/workspace/canvas/sources.js');
  const report = { id:'1a5f78eb-62bb-4c8f-a47f-30ac054c2dec', version:'common-multiasset-sma-v1',
    testDates:['2026-01-01','2026-01-02'], metrics:{curve:[1,1,1.1]}, benchmark:{curve:[1,0.9,0.8]} };
  const [entry]=strategyReports({projects:[{name:'Simulated project',multiAssetRuns:[report]}]});
  const result=strategySeries(entry);
  assert.equal(result.provenance.reportId,report.id);
  assert.deepEqual(csv(result.source).rows,[['2026-01-01','1','0.9'],['2026-01-02','1.1','0.8']]);
  assert.throws(() => strategySeries({...entry,run:{...report,testDates:report.testDates.slice().reverse()}}),/out of order/);
  assert.throws(() => strategySeries({...entry,run:{...report,metrics:{curve:[1,1]}}}),/aligned/);
});
