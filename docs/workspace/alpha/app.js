(() => {
  'use strict';
  const get=id=>document.getElementById(id);
  const catalog=CommonFinancialData.catalog;
  const client=CommonFinancialData.client();
  const key='common-workspace-v1';
  let current, snapshot, sourceRow, comparisonRow, busy=false;
  const status=message=>{get('status').textContent=message;};
  const element=(tag,content)=>{
    const node=document.createElement(tag);
    node.textContent=content;
    return node;
  };
  const button=(label,action)=>{
    const node=element('button',label);
    node.type='button';
    node.onclick=action;
    return node;
  };
  const link=(label,href)=>{
    const node=element('a',label);
    node.href=href;
    return node;
  };

  function fillSources() {
    const query=get('source-search').value.trim().toLowerCase();
    const select=get('series'), selected=select.value;
    const matches=catalog.filter(item=>[item.title,item.provider,item.id].join(' ').toLowerCase().includes(query));
    select.replaceChildren(...matches.map(item=>new Option(item.title,item.id)));
    if(matches.some(item=>item.id===selected))select.value=selected;
    const choice=catalog.find(item=>item.id===select.value);
    get('coverage').textContent=choice ?
      [choice.provider,choice.frequency,choice.unit,choice.coverage,'Public API, subject to provider limits'].join(' · ') :
      'No matching public sources.';
    get('generate').disabled=get('refresh').disabled=!choice||busy;
  }

  async function run(action) {
    if(busy)return;
    busy=true;
    const controls=[...document.querySelectorAll('main button,main form input,main form select')].filter(node=>!node.disabled);
    controls.forEach(node=>{node.disabled=true;});
    try { await action(); }
    catch(error) { status(error.message||'Research request failed.'); }
    finally {
      busy=false;
      controls.forEach(node=>{node.disabled=false;});
      fillSources();
    }
  }

  function show(){
    get('briefing').hidden=false;
    const {rule,latest,baseline,provenance:p}=current;
    get('question').textContent=rule.question;
    const signal=current.unusual?'Unusual observation in this sample':
      baseline?.score!=null?'Change within the configured screening threshold':'Robust score unavailable';
    get('observation').textContent=current.pairedScreen ?
      'Descriptive correlation '+current.pairedScreen.association.toPrecision(4)+' across '+current.pairedScreen.pairs+' matched months.' : signal+' · '+latest.date+' · '+latest.change.toPrecision(5)+
      (rule.transform==='year-over-year'?'% year over year.':p.unit==='thousands of jobs'?' thousand jobs.':' percentage points.')+' Screening only.';
    get('mechanism').textContent=rule.mechanism;
    get('method').textContent=researchPlan();
    get('relationships').replaceChildren(...current.relationships.map(edge=>{
      const item=element('li',edge.from+' → '+edge.to+' · '+edge.relation+' · '+edge.type+' · ');
      item.append(link('Evidence',edge.source));
      return item;
    }));
    get('criteria').replaceChildren(...current.criteria.map(criterion=>element('li',criterion)));
    get('source-links').replaceChildren(link(p.provider,p.url),' · ',link('Source terms and metadata',p.terms),
      ' · ',link('Economic context',rule.evidence));
    get('observations').replaceChildren(...snapshot.observations.slice(-20).reverse().map(row=>{
      const tr=document.createElement('tr');
      tr.append(element('td',row.observationDate),element('td',row.value??'Missing'));
      return tr;
    }));
    status('Briefing generated. Review the methodology and publication-time limitations.');
  }

  function clearBriefing(){
    current=snapshot=sourceRow=comparisonRow=null;
    get('briefing').hidden=true;
  }

  async function openBriefing(data,result,comparison){
    const inspected=await CommonData.inspectObservation(data);
    comparisonRow=comparison?await CommonData.inspectObservation(comparison):null;
    current=result; snapshot=data; sourceRow=inspected;
    get('rejection-reason').value='';
    show();
  }

  function renderScan(results){
    const target=get('scan-results');
    target.replaceChildren();
    const titles={unusual:'Unusual in its own sample','within-threshold':'Within screening threshold',unscored:'Robust score unavailable',unavailable:'Unavailable'};
    for(const result of results){
      const card=element('article','');
      card.append(element('h3',result.title),element('p',titles[result.category]));
      if(result.category==='unavailable'){
        card.append(element('p',result.message));
      }else{
        const h=result.hypothesis,p=h.provenance;
        card.append(element('p',h.rule.question),
          element('p','Latest comparable observation: '+h.latest.date+' · '+p.frequency+' · Provider coverage through '+p.last),
          button('Review hypothesis',()=>void run(async()=>{
            clearBriefing();
            status('Preparing the screened source snapshot…');
            await openBriefing(result.snapshot,h);
            get('question').scrollIntoView({block:'nearest'});
            get('question').focus();
          })));
      }
      target.append(card);
    }
  }

  function scan(){
    return run(async()=>{
      const scanStatus=get('scan-status');
      get('scan-results').replaceChildren();
      clearBriefing();
      status('Review a candidate from the scan or generate a single-source briefing.');
      scanStatus.textContent='Screening reviewed public series…';
      try{
        const result=await CommonAlpha.scan(catalog,id=>client.load(id));
        renderScan(result);
        const paired=CommonAlpha.inflationAndBills(result);
        if(paired){
          const card=element('article','');
          card.append(element('h3','Cross-source relationship'),element('p',paired.hypothesis.rule.question),
            button('Review cross-source hypothesis',()=>void run(async()=>{
              clearBriefing();
              await openBriefing(paired.snapshot,paired.hypothesis,paired.comparison);
            })));
          get('scan-results').prepend(card);
        }
        const unavailable=result.filter(item=>item.category==='unavailable').length;
        const unusual=result.filter(item=>item.category==='unusual').length;
        scanStatus.textContent=(result.length-unavailable)+' of '+result.length+' sources screened · '+unusual+' unusual · '+unavailable+
          ' unavailable. Categories are not comparable significance or return estimates.';
      }catch(error){
        scanStatus.textContent=error.message||'Catalog scan failed. Try again.';
      }
    });
  }

  function generate(refresh) {
    return run(async()=>{
      clearBriefing();
      status('Requesting selected public observations…');
      const data=await client.load(get('series').value,{from:get('from-date').value,through:get('through-date').value,refresh});
      await openBriefing(data,CommonAlpha.discover(data));
    });
  }

  function researchPlan(){
    return CommonAlpha.plan(current,sourceRow.sha256)+
      (comparisonRow?'\nOutcome snapshot SHA-256 '+comparisonRow.sha256:'');
  }

  function workspace(){return CommonModel.load(localStorage.getItem(key));}
  function entries(state){return Array.isArray(state.alphaBriefs)?state.alphaBriefs:[];}
  function record(outcome){
    const model=workspace(), previous=entries(model);
    const existing=previous.find(item=>item.id===current.id);
    const comparisonDigest=comparisonRow?.sha256||null;
    const entry={id:current.id,question:current.rule.question,outcome,plan:researchPlan(),
      sourceDigest:sourceRow.sha256,comparisonDigest,date:current.latest.date,projectId:existing?.projectId??null,
      reason:outcome==='Rejected'?get('rejection-reason').value.trim().slice(0,500):'',
      revisions:Array.isArray(existing?.revisions)?existing.revisions:[]};
    if(existing&&(existing.sourceDigest!==entry.sourceDigest||(existing.comparisonDigest||null)!==comparisonDigest)){
      entry.revisions=[{digest:existing.sourceDigest,comparisonDigest:existing.comparisonDigest||null,plan:existing.plan},...entry.revisions].slice(0,3);
    }
    if(outcome==='Active'){
      const sources={predictor:sourceRow.id,...(comparisonRow?{outcome:comparisonRow.id,calendar:'month',xTransform:'year-growth',yTransform:'month-change',lag:0}:{})};
      const oldProject=model.projects.find(item=>item.id===entry.projectId||item.alphaHypothesis===current.id);
      if(oldProject){
        oldProject.researchSources={...oldProject.researchSources,...sources};
        entry.projectId=oldProject.id;
      } else {
        const project=CommonModel.project(current.rule.question.slice(0,120));
        project.notes=entry.plan;
        project.alphaHypothesis=current.id;
        project.researchSources=sources;
        entry.projectId=project.id;
        model.projects.push(project);
      }
    }
    model.alphaBriefs=[entry,...previous.filter(item=>item.id!==entry.id)].slice(0,30);
    localStorage.setItem(key,JSON.stringify(model));
    return entry;
  }
  function renderHistory(){
    const filter=get('history-filter').value;
    const list=entries(workspace()).filter(item=>!filter||item.outcome===filter);
    const target=get('history');
    target.replaceChildren();
    if(!list.length)target.append(element('p','No matching investigations on this device.'));
    for(const item of list){
      const block=element('div','');
      block.append(element('strong',item.question),element('p',item.outcome+' · '+item.date));
      if(item.projectId)block.append(link('Open research project','../#research/'+encodeURIComponent(item.projectId)+'/notes'));
      const details=element('details','');
      details.append(element('summary','Saved research plan'),element('pre',item.plan));
      if(item.reason)details.append(element('p','Rejection reason: '+item.reason));
      block.append(details);
      for(const revision of item.revisions||[]){
        const archived=element('details','');
        archived.append(element('summary','Earlier evidence · '+revision.digest.slice(0,12)),element('pre',revision.plan));
        block.append(archived);
      }
      if(item.outcome==='Active'){
        const finish=button('Mark completed',()=>void run(async()=>{
          const model=workspace();
          const found=entries(model).find(candidate=>candidate.id===item.id);
          if(found?.outcome==='Active'){
            found.outcome='Completed';
            localStorage.setItem(key,JSON.stringify(model));
            renderHistory();
          }
        }));
        block.append(finish);
      }
      target.append(block);
    }
  }
  get('source-search').oninput=fillSources;
  get('scan').onclick=()=>void scan();
  get('series').onchange=fillSources;
  get('discovery').onsubmit=event=>{event.preventDefault();void generate(false);};
  get('refresh').onclick=()=>void generate(true);
  get('start').onclick=()=>void run(async()=>{
    await CommonData.put(sourceRow);
    if(comparisonRow)await CommonData.put(comparisonRow);
    const saved=record('Active');
    location.assign('../#research/'+encodeURIComponent(saved.projectId)+'/notes');
  });
  get('save').onclick=()=>void run(async()=>{record('Saved');renderHistory();status('Hypothesis saved on this device.');});
  get('reject').onclick=()=>void run(async()=>{record('Rejected');renderHistory();status('Rejection recorded on this device.');});
  get('canvas').onclick=()=>void run(async()=>{
    await CommonData.put(sourceRow);
    location.assign('../canvas/?dataset='+encodeURIComponent(sourceRow.id));
  });
  get('export').onclick=()=>void run(async()=>{
    const payload={version:1,hypothesis:current,sha256:sourceRow.sha256,observations:snapshot.observations,comparison:comparisonRow?.provenance||null,comparisonSha256:comparisonRow?.sha256||null};
    const url=URL.createObjectURL(new Blob([JSON.stringify(payload,null,2)],{type:'application/json'}));
    const download=link('Download evidence',url);
    download.download='common-alpha-evidence.json';
    download.click();
    setTimeout(()=>URL.revokeObjectURL(url),1000);
  });
  get('history-filter').onchange=()=>{try{renderHistory();}catch(error){status(error.message);}};
  fillSources();
  try{renderHistory();}catch(error){status(error.message);}
})();
