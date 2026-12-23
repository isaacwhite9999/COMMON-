(() => {
  'use strict';
  const workspaceKey='common-workspace-v1';
  const canvasKey='common-corporate-canvas-v1';
  const sha=/^[a-f0-9]{64}$/;
  const cik=/^[0-9]{10}$/;

  function profile(snapshot) {
    const {profile}=snapshot;
    if(!cik.test(profile?.cik)||typeof profile.company_name!=='string')throw Error('The issuer has no valid SEC identity.');
    return profile;
  }
  function issuerUrl(id) {
    return 'https://www.sec.gov/edgar/browse/?CIK='+encodeURIComponent(id);
  }
  function scope(snapshot) {
    const company=profile(snapshot);
    return {cik:company.cik,issuer:company.company_name,period:snapshot.period,
      cutoff:snapshot.cutoff??null,source:issuerUrl(company.cik)};
  }
  async function store(source,name,descriptor) {
    const observations=source.trimEnd().split('\n').slice(1);
    if(!observations.length||observations.length>240)throw Error('There are no usable observations in this selection.');
    const record=await CommonData.inspectObservation({source,name,provenance:descriptor,observations});
    await CommonData.put(record);
    return record;
  }
  function report(snapshot,opportunity,valuation,ownership) {
    const details=scope(snapshot);
    const lines=[
      'Issuer: '+details.issuer+' (SEC CIK '+details.cik+')',
      'Source: '+details.source,
      'Availability cutoff: '+(details.cutoff||'latest filings at retrieval'),
      ...(opportunity?[
        '',opportunity.title,'Observed evidence: '+opportunity.observation,
        'Proposed mechanism: '+opportunity.mechanism,
        'Test: '+opportunity.method,'Falsification: '+opportunity.invalidation,
        'Confounders: '+opportunity.confounders,
        'Limits: '+opportunity.limitations,
        ...opportunity.evidence.map(item=>item.label+' · '+item.periodEnd+' · '+item.value+' '+item.unit+' · '+(item.url||details.source))
      ]:[])
    ];
    if(valuation)lines.push('', 'An illustrative valuation scenario and its assumptions are saved in evidence/corporate.json.');
    if(ownership?.length)lines.push('', 'Public ownership filing references are saved in evidence/corporate.json. They do not establish the issuer’s current shareholder register.');
    return lines.join('\n').slice(0,9800);
  }
  async function start(snapshot,{opportunity,valuation,ownership}={}) {
    const context=scope(snapshot);
    const selection=opportunity&&CommonCorporateEvidence.pairs(snapshot,opportunity.id);
    let predictor,outcome;
    if(selection){
      const series=async item=>{
        const row=await CommonData.inspectObservation(item);
        await CommonData.put(row);
        return row;
      };
      predictor=await series(selection.predictor);
      outcome=await series(selection.outcome);
    }
    const model=CommonModel.load(localStorage.getItem(workspaceKey));
    const project=CommonModel.project((context.issuer+' · Corporate research').slice(0,120));
    project.notes=report(snapshot,opportunity,valuation,ownership);
    if(opportunity)project.alphaHypothesis=('corporate:'+context.cik+':'+opportunity.id).slice(0,160);
    if(predictor&&outcome)project.researchSources={predictor:predictor.id,outcome:outcome.id,calendar:'date',lag:0};
    const receipt={version:1,context,opportunity:opportunity||null,valuation:valuation||null,ownership:ownership||[],
      inputs:predictor?[predictor.sha256,outcome.sha256]:[]};
    const next=CommonFiles.write(project,'evidence/corporate.json',JSON.stringify(receipt,null,2));
    model.projects.push(next);
    localStorage.setItem(workspaceKey,JSON.stringify(model));
    return '../workspace/#research/'+encodeURIComponent(next.id)+'/notes';
  }

  async function canvas(snapshot,{source,spec,first,last,kind,unit}) {
    const context=scope(snapshot);
    const row=await store(source,(context.issuer+' · '+(kind==='corporate-valuation'?'Valuation scenario':'SEC statements')).slice(0,200),{
      id:'sec:'+context.cik,provider:kind==='corporate-valuation'?'COMMON scenario':'SEC EDGAR',
      unit,frequency:context.period,url:context.source,first,last,missing:0,retrievedAt:snapshot.retrieved_at,kind
    });
    sessionStorage.setItem(canvasKey,JSON.stringify({digest:row.sha256,expires:Date.now()+3600_000,spec}));
    return '../workspace/canvas/?dataset='+encodeURIComponent(row.id)+'&application=corporate';
  }

  async function sha256(text) {
    const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text));
    return [...new Uint8Array(bytes)].map(byte=>byte.toString(16).padStart(2,'0')).join('');
  }
  async function download(snapshot,opportunity=null) {
    const packet={version:1,snapshot,opportunity};
    const canonical=JSON.stringify(packet);
    const result={...packet,sha256:await sha256(canonical)};
    const url=URL.createObjectURL(new Blob([JSON.stringify(result,null,2)],{type:'application/json'}));
    const link=document.createElement('a');
    link.href=url;
    link.download='common-sec-'+profile(snapshot).cik+'.json';
    link.click();
    setTimeout(()=>URL.revokeObjectURL(url),1000);
  }

  window.CommonCorporateArtifacts=Object.freeze({start,canvas,report,download,issuerUrl});
})();
