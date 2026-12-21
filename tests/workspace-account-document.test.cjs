'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const D=require('../docs/workspace/account-document.js');
const F=require('../docs/workspace/files.js');
const N=require('../docs/workspace/notebook.js');
const M=require('../docs/workspace/model.js');
const R=require('../docs/workspace/relationship.js');

test('account snapshots preserve project source identities, revisions, and notebook inputs only',()=>{
  let project=F.write(M.project('Private research'),'src/returns.py','print(2)');
  project=F.write(project,'src/returns.py','print(3)',project.files[0].id);
  project=N.write(project,{kind:'python',title:'Compute',text:'print(8)'});
  project.notebook[0].output={text:'unreviewed runtime output'};
  project.researchSources={predictor:'a'.repeat(64),calendar:'month',lag:0};
  project.alphaHypothesis='pair:cpi-bill/2024-01';
  project.pythonRuns=[{output:'unreviewed execution record'}];
  project.runs=[{result:'unreviewed simulation record'}];
  const saved=D.snapshot(project,false);
  assert.deepEqual(saved.files,project.files);
  assert.equal(saved.notebook[0].text,'print(8)');
  assert.equal(saved.notebook[0].output,null);
  assert.ok(!JSON.stringify(saved).includes('unreviewed'));
  const accountId=crypto.randomUUID();
  const reopened=D.project(accountId,saved);
  assert.equal(reopened.id,accountId);
  assert.equal(reopened.notebook[0].id,project.notebook[0].id);
  assert.deepEqual(reopened.researchSources,project.researchSources);
});

test('experiment import keeps actual holdout evidence behind an explicit include decision',async()=>{
  const input=async multiple=>R.input('Date,Value\n'+Array.from({length:30},(_,index)=>[
    new Date(Date.UTC(2025,0,index+1)).toISOString().slice(0,10),multiple*index
  ].join(',')).join('\n'),'Observations');
  const inputs=await Promise.all([input(1),input(3)]);
  const project=M.project('Relationship');
  project.relationshipRuns=[{id:crypto.randomUUID(),at:new Date().toISOString(),
    ...R.analyze(...inputs,{mode:'descriptive',lag:1,holdout:30})}];
  assert.deepEqual(D.snapshot(project,false).relationshipRuns,[]);
  const [experiment]=D.snapshot(project,true).relationshipRuns;
  assert.equal(experiment.rmse,0);
  assert.equal(experiment.points.length,9);
  assert.equal(experiment.sources[0].sha256,inputs[0].sha256);
  assert.match(R.canvasSource(experiment),/2025-01-22,20,63,63/);
});

test('reject unsupported document versions, malformed references, duplicate files and oversized text',()=>{
  const project=F.write(M.project('Limits'),'example.py','print(1)');
  const clean=D.snapshot(project,false);
  assert.throws(()=>D.read({...clean,version:2}),/unsupported/);
  assert.throws(()=>D.read({...clean,notes:'x'.repeat(550_000)}),/unsupported/);
  assert.throws(()=>D.read({...clean,sourceRefs:{predictor:'not a digest'}}),/unsupported/);
  assert.throws(()=>D.read({...clean,files:[...clean.files,...clean.files]}),/unsupported/);
});
