(function (root, factory) {
  const api = factory(typeof module === 'object' && module.exports ?
    [require('./files.js'), require('./notebook.js'), require('./model.js')] :
    [root.CommonFiles, root.CommonNotebook, root.CommonModel]);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.CommonWorkspaceDocument = api;
})(globalThis, function (modules) {
  'use strict';
  const [files, notebook, model] = modules;
  const LIMIT = 550_000;
  const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
  const SHA = /^[0-9a-f]{64}$/;
  const METHODS = ['level','month-change','year-growth'];
  const size = value => new TextEncoder().encode(JSON.stringify(value)).length;

  function bad() { throw Error('This project has an invalid or unsupported account document.'); }
  function time(value) {
    if (typeof value !== 'string' || !Number.isFinite(Date.parse(value)) ||
        new Date(value).toISOString() !== value) bad();
    return value;
  }
  function text(value, length) {
    if (typeof value !== 'string' || value.length > length || value.includes('\0')) bad();
    return value;
  }
  function records(array, limit, map) {
    if (!Array.isArray(array) || array.length > limit) bad();
    const result = array.map(map);
    if (new Set(result.map(item => item.id)).size !== result.length) bad();
    return result;
  }
  function sourceFile(file) {
    if (!UUID.test(file?.id)) bad();
    const revision = value => ({path:files.path(value.path),content:text(value.content,40000),at:time(value.at)});
    if (!Array.isArray(file.revisions) || file.revisions.length > 4) bad();
    return {id:file.id,path:files.path(file.path),content:text(file.content,40000),updated:time(file.updated),
      revisions:file.revisions.map(revision)};
  }
  function cell(value) {
    if (!UUID.test(value?.id)) bad();
    const config = value.config || {};
    const normalized = notebook.clean({kind:value.kind,title:value.title,text:value.text,dataset:value.dataset,
      fast:config.fast,slow:config.slow,fee:config.fee,holdout:config.holdout});
    return {...normalized,id:value.id,updated:time(value.updated),output:null};
  }
  function refs(value) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) bad();
    const result = {};
    for (const name of ['predictor','outcome']) {
      if (value[name] === undefined) continue;
      if (typeof value[name] !== 'string' || !SHA.test(value[name])) bad();
      result[name] = value[name];
    }
    for (const [name, allowed] of [['calendar',['date','month']],['xTransform',METHODS],['yTransform',METHODS]]) {
      if (value[name] === undefined) continue;
      if (!allowed.includes(value[name])) bad();
      result[name] = value[name];
    }
    if (value.lag !== undefined) {
      if (!Number.isInteger(value.lag) || value.lag < 0 || value.lag > 12) bad();
      result.lag = value.lag;
    }
    return result;
  }
  function finite(value, nullable = false) {
    if (nullable && value === null) return null;
    if (!Number.isFinite(value)) bad();
    return value;
  }
  function day(value) {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) bad();
    time(value+'T00:00:00.000Z');
    return value;
  }
  function experiment(run) {
    if (!UUID.test(run?.id) || run.version !== 'common-relationship-v1' ||
        !['descriptive','forecast'].includes(run.mode) || !Number.isInteger(run.holdout) ||
        run.holdout < 20 || run.holdout > 50 || !Number.isInteger(run.testSize) ||
        !Array.isArray(run.points) || run.testSize !== run.points.length ||
        run.points.length < 5 || run.points.length > 1000 || !Array.isArray(run.sources) ||
        run.sources.length !== 2) bad();
    const counts = ['trainSize','testSize','excludedTrain','overlap','excludedTiming'];
    const dates = ['split','trainFirst','trainLast','testLast'];
    const model = Object.fromEntries(['slope','intercept','mean','correlation'].map(key=>[key,finite(run.model?.[key])]));
    const diagnostics = Object.fromEntries(['trainDifferenceCorrelation','firstHalf','secondHalf']
      .map(key=>[key,finite(run.diagnostics?.[key],true)]));
    return {id:run.id,at:time(run.at),version:run.version,mode:run.mode,holdout:run.holdout,
      ...refs({calendar:run.calendar,xTransform:run.xTransform,yTransform:run.yTransform,lag:run.lag}),
      ...Object.fromEntries(counts.map(key=>[key,finite(run[key])])),
      ...Object.fromEntries(dates.map(key=>[key,day(run[key])])),
      hypothesis:run.hypothesis==null?null:text(run.hypothesis,160),
      rmse:finite(run.rmse),baselineRmse:finite(run.baselineRmse),holdoutCorrelation:finite(run.holdoutCorrelation,true),
      model,diagnostics,points:run.points.map(point=>({date:day(point.date),xDate:day(point.xDate),
        xAvailable:finite(point.xAvailable,true),yAvailable:finite(point.yAvailable,true),
        x:finite(point.x),y:finite(point.y),fitted:finite(point.fitted)})),
      sources:run.sources.map(source=>{
        if (!SHA.test(source.sha256) || (source.id != null && source.id!==source.sha256)) bad();
        return {name:text(source.name,200),sha256:source.sha256,missing:finite(source.missing),
          valueField:text(source.valueField,100),id:source.id??null};
      })};
  }
  function packageNames(values) {
    if(!Array.isArray(values)||values.length>30||values.some(name=>typeof name!=='string'||!/^[a-z0-9_-]{1,60}$/i.test(name)))bad();
    return values;
  }
  function execution(run) {
    if (!UUID.test(run?.id)||typeof run.ok!=='boolean'||typeof run.truncated!=='boolean'||
        typeof run.version!=='string'||!/^\d+\.\d+\.\d+$/.test(run.version)) bad();
    const result={id:run.id,at:time(run.at),version:run.version,ok:run.ok,truncated:run.truncated,
      output:text(run.output,24000),code:text(run.code,40000),libs:packageNames(run.libs)};
    const env=run.environment;
    if(!env)return result;
    if(env.schemaVersion!==1||typeof env.prepared!=='boolean'||!SHA.test(env.lock?.sha256)||
      !Array.isArray(env.dependencies)||env.dependencies.length>30)bad();
    const fields=['name','version','python','architecture','platform'];
    result.environment={schemaVersion:1,prepared:env.prepared,
      runtime:Object.fromEntries(fields.map(key=>[key,text(env.runtime?.[key],80)])),
      lock:{sha256:env.lock.sha256},requested:packageNames(env.requested),
      dependencies:env.dependencies.map(dep=>{
        if(!SHA.test(dep.sha256))bad();
        return {name:text(dep.name,60),version:text(dep.version,60),sha256:dep.sha256,
          dependencies:packageNames(dep.dependencies)};
      })};
    return result;
  }
  function read(document) {
    if (!document || document.version !== 1 || size(document)>LIMIT) bad();
    const sources = records(document.files,30,sourceFile);
    if (new Set(sources.map(file=>file.path.toLowerCase())).size !== sources.length) bad();
    return {version:1,name:model.label(document.name),notes:text(document.notes,10000),files:sources,
      notebook:records(document.notebook,20,cell),relationshipRuns:records(document.relationshipRuns,6,experiment),
      pythonRuns:records(document.pythonRuns??[],10,execution),
      ...(document.sourceRefs===undefined?{}:{sourceRefs:refs(document.sourceRefs)}),
      ...(document.alphaHypothesis===undefined?{}:{alphaHypothesis:text(document.alphaHypothesis,160)})};
  }
  function snapshot(project, includeResults, includeExecutions=false) {
    return read({version:1,name:project.name,notes:project.notes,files:files.list(project),notebook:notebook.list(project)
      .map(({id,kind,title,text,dataset,config,updated})=>({id,kind,title,text,dataset,config,updated})),
      relationshipRuns:includeResults?project.relationshipRuns||[]:[],
      pythonRuns:includeExecutions?project.pythonRuns||[]:[],
      sourceRefs:project.researchSources,alphaHypothesis:project.alphaHypothesis});
  }
  function project(id, document) {
    if (!UUID.test(id)) bad();
    const {sourceRefs,version,...content}=read(document);
    return {...model.project(content.name),...content,id,...(sourceRefs?{researchSources:sourceRefs}:{})};
  }
  function pythonFromDraft(draft,id) {
    if (!UUID.test(id)||typeof draft!=='string'||draft.length>24000) return null;
    const blocks=[...draft.matchAll(/^```(?:python|py)[ \t]*\r?\n([\s\S]*?)^```[ \t]*\r?$/gmi)];
    const source=blocks[0]?.[1]?.trimEnd();
    if (blocks.length!==1||!source?.trim()||source.includes('\0')) return null;
    return '# COMMON Research Studio assistant draft '+id+'\n'+source+'\n';
  }
  return {LIMIT, UUID, read, snapshot, project, pythonFromDraft};
});
