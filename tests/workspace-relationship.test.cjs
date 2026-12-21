'use strict';
const assert=require('node:assert/strict');
const test=require('node:test');
const relationship=require('../docs/workspace/relationship.js');

const type='Date,Value,Available At\n';
const day=i=>new Date(Date.UTC(2024,0,i+1)).toISOString().slice(0,10);
const timestamp=i=>day(i)+'T01:00:00Z';
const csv=(value,released)=>type+Array.from({length:30},(_,i)=>
  [day(i),value(i),released(i)].join(',')).join('\n');
const pair=(value=i=>3*i+2,xReleased=timestamp,yReleased=timestamp)=>Promise.all([
  relationship.input(csv(i=>i,xReleased),'Predictor'),relationship.input(csv(value,yReleased),'Outcome')
]);
const config={mode:'forecast',lag:1,holdout:30};
const near=(actual,expected)=>assert.ok(Math.abs(actual-expected)<1e-10,actual+' versus '+expected);

test('known slope, intercept, zero holdout error and input fingerprints',async()=>{
  const [x,y]=await pair();
  const result=relationship.analyze(x,y,config);
  near(result.model.slope,3);
  near(result.model.intercept,5);
  near(result.rmse,0);
  assert.ok(result.baselineRmse>30);
  assert.equal(result.trainSize,20);
  assert.equal(result.testSize,9);
  assert.equal(result.points[0].xDate,day(20));
  assert.equal(result.points[0].date,day(21));
  assert.deepEqual(result.sources.map(source=>source.sha256),[x.sha256,y.sha256]);
  assert.match(relationship.canvasSource(result),/^Date,Predictor,Observed,Fitted\n2024-01-22,20,65,65/);
});

test('late predictors and outcomes known at decision are omitted. Delayed training labels cannot feed the model',async()=>{
  const [x,y]=await pair(undefined,i=>timestamp(i===4?i+2:i),i=>i===8?day(i)+'T00:00:00Z':timestamp(i===9?25:i));
  const result=relationship.analyze(x,y,config);
  assert.equal(result.excludedTiming,2);
  assert.equal(result.excludedTrain,1);
  near(result.model.slope,3);
  near(result.rmse,0);
});

test('future outcome perturbation changes errors and leaves fitted parameters frozen',async()=>{
  const [x,y]=await pair(i=>3*i+2+(i>=21?500:0));
  const result=relationship.analyze(x,y,config);
  near(result.model.slope,3);
  near(result.model.intercept,5);
  near(result.rmse,500);
});

test('validates distinct CSV identities, release timestamps and minimum holdout',async()=>{
  const [x,y]=await pair(undefined,()=> '');
  assert.throws(()=>relationship.analyze(x,y,config),/require explicit Available At/);
  assert.throws(()=>relationship.analyze(x,x,{...config,mode:'descriptive'}),/distinct input/);
  assert.throws(()=>relationship.analyze(x,y,{...config,lag:0}),/positive lag/);
  await assert.rejects(relationship.input(type+'2024-02-30,1,\n','Bad'),/unique ISO/);
  await assert.rejects(relationship.input(type+'2024-01-01,1,2024-01-01T04:00:00-05:00','Bad'),/UTC timestamp/);
  await assert.rejects(relationship.input(type+'2024-02-01,1,\n2024-02-01,2,','Bad'),/unique ISO/);
  await assert.rejects(relationship.input(type+'2024-01-01,Infinity,','Bad'),/finite observations/);
  const short = await relationship.input(type+'2024-01-02,1,','Short');
  assert.throws(()=>relationship.analyze(x,short,{...config,mode:'descriptive'}),/Insufficient matched/);
});

test('monthly joins different observation days and transformations retain the latest release of component values',async()=>{
  const months=Array.from({length:36},(_,i)=>new Date(Date.UTC(2023,i,1)).toISOString().slice(0,7));
  const [x,y]=await Promise.all([
    relationship.input('Date,Value\n'+months.map((month,i)=>month+'-01,'+(100+i*i)).join('\n'),'CPI'),
    relationship.input('Date,Value\n'+months.map((month,i)=>month+'-28,'+(1+i*i)).join('\n'),'Bills')
  ]);
  const options={mode:'descriptive',lag:0,holdout:30,xTransform:'year-growth',yTransform:'month-change'};
  assert.throws(()=>relationship.analyze(x,y,options),/Insufficient matched/);
  const result=relationship.analyze(x,y,{...options,calendar:'month'});
  assert.equal(result.overlap,24);
  assert.equal(result.trainSize,16);
  assert.equal(result.testSize,8);
  assert.equal(result.points[0].xDate,months[28]+'-01');
  assert.equal(result.points[0].date,months[28]+'-28');
  const [changed]=relationship.transform([
    {date:'2024-01-01',value:100,availability:300},
    {date:'2024-02-01',value:110,availability:200},
    {date:'2024-04-01',value:140,availability:400}
  ],'month-change');
  assert.deepEqual(changed,{date:'2024-02-01',value:10,availability:300});
});

test('independent holdout checks identify inconsistent predictions, dates, errors and timing',async()=>{
  const result=relationship.analyze(...await pair(),config);
  assert.deepEqual(relationship.verify(result),{rows:9,rmse:0,baselineRmse:result.baselineRmse,
    predictions:true,ordered:true,errors:true,releaseTimes:true,beatsBaseline:true});
  const damaged=structuredClone(result);
  damaged.points[0].fitted+=1;
  damaged.points[0].yAvailable=damaged.points[0].xAvailable;
  damaged.rmse+=1;
  damaged.testLast=damaged.points[0].date;
  const report=relationship.verify(damaged);
  for(const key of ['predictions','ordered','errors','releaseTimes'])assert.equal(report[key],false);
});
