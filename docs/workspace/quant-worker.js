importScripts('../lab/research-engine.js','quant.js','risk.js','strategy.js','canvas/engine.js','relationship.js');

function parseSource(source,options){
 if(typeof source!=='string'||source.length>16_000_000)throw Error('Dataset is too large.');
 return COMMON_RESEARCH_ENGINE.parseCsv(source,options);
}

self.onmessage=async event=>{
 try{
  const {source,name,config,operation,assets}=event.data;
  if(operation==='verify-relationship'){
   self.postMessage({ok:true,result:CommonRelationship.verify(config)});
   return;
  }
  if(operation==='relationship'){
   if(!Array.isArray(assets)||assets.length!==2)throw Error('Choose a predictor and an outcome.');
   const inputs=await Promise.all(assets.map(asset=>CommonRelationship.input(asset.source,asset.name)));
   const result=CommonRelationship.analyze(inputs[0],inputs[1],config);
   result.sources=result.sources.map((source,i)=>{
    const {id,provenance}=assets[i];
    if(id&&id!==source.sha256)throw Error('Saved source fingerprint changed.');
    return {...source,id:id||null,provenance:provenance||null};
   });
   self.postMessage({ok:true,result});
   return;
  }
  if(operation==='allocation'||operation==='multiasset'){
   const maximum=operation==='multiasset'?CommonStrategy.MAX_ASSETS:8;
   if(!Array.isArray(assets)||assets.length<2||assets.length>maximum)throw Error('Choose two to '+maximum+' distinct datasets.');
   const inputs=assets.map(({id,label,weight,source})=>{
    const {bars,diagnostics}=parseSource(source,{dailyOnly:config?.rule==='custom'});
    return {id,label,weight,bars,adjustedClose:diagnostics.hasAdjustedClose};
   });
   const result=operation==='multiasset'?CommonStrategy.run(inputs,config):CommonRisk.optimize(inputs,config);
   if(operation==='multiasset'&&result.config.spec){
    result.validation=CommonStrategy.validateRun(result);
    const stressed=CommonStrategy.run(inputs,{...config,commissionBps:Math.min(1000,2*config.commissionBps),
      slippageBps:Math.min(500,2*config.slippageBps),spec:{...config.spec,impactBps:Math.min(500,2*config.spec.impactBps)}});
    result.validation.costStress={totalReturn:stressed.metrics.totalReturn,benchmarkReturn:stressed.benchmark.totalReturn,
      commissionBps:stressed.config.commissionBps,slippageBps:stressed.config.slippageBps,impactBps:stressed.config.spec.impactBps};
   }
   self.postMessage({ok:true,result});
   return;
  }
  const parsed=parseSource(source);
  const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(source));
  const sha256=Array.from(new Uint8Array(digest),x=>x.toString(16).padStart(2,'0')).join('');
  const result=CommonQuant.walkForward(parsed.bars,config);
  self.postMessage({ok:true,result:{
   id:crypto.randomUUID(),at:new Date().toISOString(),dataset:{name,sha256,diagnostics:parsed.diagnostics},...result,
  }});
 }catch(error){
  self.postMessage({ok:false,error:String(error.message||error)});
 }
};
