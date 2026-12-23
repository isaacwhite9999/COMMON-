(() => {
  'use strict';
  const idPattern=/^[0-9]{10}$/;
  const stateKey='common-corporate-terminal-v1';
  const evidence=CommonCorporateEvidence;
  const artifacts=CommonCorporateArtifacts;
  const indices=['overview','statements','filings','ownership','discovery','valuation','comparison'];
  const metrics=[
    ['revenue','Revenue'],['gross_profit','Gross profit'],['operating_income','Operating income'],
    ['net_income','Net income'],['inventory','Inventory'],['total_assets','Total assets'],
    ['total_liabilities','Total liabilities'],['total_debt','Reported debt'],['cash_and_equivalents','Cash and equivalents'],
    ['operating_cash_flow','Operating cash flow'],['capital_expenditure','Capital expenditure'],
    ['diluted_shares','Weighted average diluted shares']
  ];
  const fmt=new Intl.NumberFormat('en-US',{maximumFractionDigits:2});
  const compact=new Intl.NumberFormat('en-US',{notation:'compact',maximumFractionDigits:2});
  function read() {
    try {
      const p=JSON.parse(localStorage.getItem(stateKey));
      const entries=list=>Array.isArray(list)?list.filter(item=>idPattern.test(item?.cik)&&
        typeof item.name==='string'&&item.name.length<=160).slice(0,20):[];
      return {pins:entries(p?.pins),recent:entries(p?.recent),compact:p?.compact===true};
    } catch {return {pins:[],recent:[],compact:false};}
  }
  const prefs=read();
  function persist(){try{localStorage.setItem(stateKey,JSON.stringify(prefs));}catch{/* Research stays usable. */}}
  function node(tag, text='',className='') {
    const el=document.createElement(tag);
    if(text!=='')el.textContent=text;
    if(className)el.className=className;
    return el;
  }
  function button(text,handler) {
    const el=node('button',text,'btn btn-muted');
    el.type='button';
    el.onclick=handler;
    return el;
  }
  function anchor(text,href) {
    const el=node('a',text);
    el.href=href;
    return el;
  }
  function secLink(text,href) {
    try {
      const url=new URL(href);
      if(url.protocol!=='https:'||!['www.sec.gov','sec.gov','data.sec.gov'].includes(url.hostname)||
        url.username||url.password||url.port)return node('span',text);
      const el=anchor(text,url.href);
      el.rel='noopener noreferrer';
      return el;
    }catch{return node('span',text);}
  }
  function group(title,body) {
    const section=node('section','','surface corporate-section');
    section.append(node('h2',title),body);
    return section;
  }
  function table(headers,rows,caption) {
    const wrap=node('div','','corporate-scroll');
    wrap.tabIndex=0;
    wrap.setAttribute('aria-label',caption);
    const el=node('table');
    el.append(node('caption',caption));
    const head=node('thead'),line=node('tr');
    for(const name of headers) {
      const cell=node('th',name);
      cell.scope='col';
      line.append(cell);
    }
    head.append(line);
    const body=node('tbody');
    for(const row of rows){
      const tr=node('tr');
      for(const value of row) {
        const cell=node('td');
        if(value instanceof Node)cell.append(value);
        else cell.textContent=String(value??'—');
        tr.append(cell);
      }
      body.append(tr);
    }
    el.append(head,body);
    wrap.append(el);
    return wrap;
  }
  function input(label,type,value='') {
    const el=node('input');
    el.type=type;
    el.value=value;
    const wrapper=node('label',label);
    wrapper.append(el);
    return {el,wrapper};
  }
  async function request(path,signal) {
    const response=await fetch('/api/v1/research/companies'+path,{
      credentials:'omit',headers:{Accept:'application/json'},signal:AbortSignal.any([signal,AbortSignal.timeout(20_000)])
    });
    if(response.status===429)throw Error('SEC research is temporarily rate limited. Try again later.');
    if(!response.headers.get('content-type')?.includes('application/json'))
      throw Error('The company data API is unavailable in this preview. The terminal’s local calculators remain available.');
    if(!response.ok)throw Error(response.status===404?'SEC company records are unavailable.':'SEC company research is temporarily unavailable.');
    return response.json();
  }

  function create() {
    const outer=node('div','','corporate-terminal');
    outer.classList.toggle('is-compact',prefs.compact);
    const header=node('div','','screen-header corporate-header');
    const heading=node('div');
    heading.append(node('p','INTELLIGENCE / COMPANIES','eyebrow'),node('h1','Company research'),
      node('p','Search SEC issuers and trace reported figures to the source filing.'));
    const density=button('Compact tables',()=>{
      prefs.compact=!prefs.compact;
      outer.classList.toggle('is-compact',prefs.compact);
      density.setAttribute('aria-pressed',String(prefs.compact));
      persist();
    });
    density.setAttribute('aria-pressed',String(prefs.compact));
    header.append(heading,density);
    const layout=node('div','','corporate-layout'),side=node('aside'),content=node('div','','corporate-content');
    const searchForm=node('form','','corporate-form');
    const query=input('Company, ticker or CIK','search');
    query.el.required=true;
    query.el.maxLength=80;
    query.el.autocomplete='off';
    const submit=node('button','Search companies','btn btn-primary');
    const searchStatus=node('p','','data-note');
    searchStatus.setAttribute('role','status');
    const matches=node('ul','','corporate-list');
    const saved=node('div'),recent=node('div');
    searchForm.append(query.wrapper,submit);
    const searchBody=node('div');
    searchBody.append(searchForm,searchStatus,matches);
    side.append(group('Find an issuer',searchBody),group('Watchlist',saved),group('Research history',recent));
    layout.append(side,content);
    outer.append(header,layout);
    let currentId='',currentTab='overview',snapshot,valuationResult,ownershipProof=[];
    let searchController,snapshotController,comparisonController;
    let period='annual',asOf='';
    const open=id=>{location.hash='companies/'+id;};
    const status=node('p','','data-note');
    status.setAttribute('role','status');
    const issuer=node('div','','corporate-issuer');
    const tabs=node('nav','','corporate-tabs'),pane=node('div');
    tabs.setAttribute('aria-label','Company research views');
    content.append(status,issuer,tabs,pane);
    function item(record){return {cik:String(record.cik??''),name:String(record.company_name||record.name||'').slice(0,160)};}
    function togglePin(record) {
      const normalized=item(record);
      if(!idPattern.test(normalized.cik))return;
      const pinned=prefs.pins.findIndex(row=>row.cik===normalized.cik);
      if(pinned>=0)prefs.pins.splice(pinned,1);
      else prefs.pins=[normalized,...prefs.pins].slice(0,20);
      persist();
      drawLists();
      if(snapshot)drawIssuer();
    }
    function drawLists() {
      for(const [parent,list,empty] of [[saved,prefs.pins,'Pin companies from search or an issuer page.'],[recent,prefs.recent,'Opened companies appear here on this device.']]){
        const ul=node('ul','','corporate-list');
        parent.replaceChildren();
        if(!list.length)parent.append(node('p',empty,'data-note'));
        else{
          for(const entry of list){
            const li=node('li');
            li.append(anchor(entry.name||entry.cik,'#companies/'+entry.cik));
            if(parent===saved){
              const remove=button('Remove',()=>togglePin(entry));
              remove.setAttribute('aria-label','Remove '+entry.name+' from watchlist');
              li.append(remove);
            }
            ul.append(li);
          }
          parent.append(ul);
        }
      }
    }
    function searchKey(event) {
      if(!['ArrowDown','ArrowUp'].includes(event.key))return;
      const entries=[query.el,...matches.querySelectorAll('a')];
      const index=entries.indexOf(document.activeElement);
      if(index<0||entries.length<2)return;
      event.preventDefault();
      entries[(index+(event.key==='ArrowDown'?1:-1)+entries.length)%entries.length].focus();
    }
    query.el.addEventListener('keydown',searchKey);
    matches.addEventListener('keydown',searchKey);
    searchForm.onsubmit=async event=>{
      event.preventDefault();
      searchController?.abort();
      const controller=new AbortController();
      searchController=controller;
      const text=query.el.value.trim();
      if(!text)return;
      searchStatus.textContent='Searching the SEC issuer directory…';
      matches.replaceChildren();
      try {
        const data=await request('?q='+encodeURIComponent(text),controller.signal);
        if(controller.signal.aborted)return;
        if(!Array.isArray(data.items)||data.status==='unavailable')throw Error('The SEC issuer directory is temporarily unavailable.');
        for(const entry of data.items.slice(0,20)){
          if(!idPattern.test(String(entry.cik)))continue;
          const li=node('li');
          const title=entry.symbol?entry.symbol+' · '+entry.company_name:entry.company_name;
          li.append(anchor(title,'#companies/'+entry.cik),node('small',entry.exchange||'SEC CIK '+entry.cik));
          matches.append(li);
        }
        searchStatus.textContent=matches.children.length?matches.children.length+' issuer results. Use arrow keys to browse.':'No matching SEC issuers.';
      }catch(error){if(!controller.signal.aborted)searchStatus.textContent=error.message;}
    };
    drawLists();

    function statusAction(task){
      return async event=>{
        const control=event.currentTarget;
        control.disabled=true;
        status.textContent='';
        try{await task();}catch(error){status.textContent=error.message;}
        finally{if(control.isConnected)control.disabled=false;}
      };
    }
    function drawIssuer(){
      if(!snapshot?.profile)return;
      const profile=snapshot.profile;
      const identity=node('div');
      identity.append(node('h2',profile.company_name),
        node('p',[
          ...(Array.isArray(profile.symbols)?profile.symbols:[]),
          'SEC CIK '+profile.cik,profile.industry||profile.sic_description
        ].filter(Boolean).join(' · '),'data-note'));
      const pins=prefs.pins.some(row=>row.cik===currentId);
      const actions=node('div','','corporate-actions');
      actions.append(button(pins?'Unpin company':'Pin company',()=>togglePin(profile)),
        secLink('SEC issuer page',artifacts.issuerUrl(currentId)));
      issuer.replaceChildren(identity,actions);
    }
    function filters() {
      const filter=node('form','','corporate-form corporate-period');
      const group=node('label','Fiscal periods'),pick=node('select');
      pick.append(new Option('Annual','annual'),new Option('Quarterly','quarterly'));
      pick.value=period;
      group.append(pick);
      const cutoff=input('Information available through (UTC date)','date',asOf);
      cutoff.el.max=new Date().toISOString().slice(0,10);
      filter.append(group,cutoff.wrapper,node('button','Apply period and date','btn btn-muted'));
      filter.onsubmit=event=>{
        event.preventDefault();
        period=pick.value;
        asOf=cutoff.el.value;
        void load(currentId,true);
      };
      return filter;
    }
    function stat(row,key){
      const fact=row.values?.[key];
      if(!fact||!Number.isFinite(fact.value)||typeof fact.unit!=='string')return '—';
      const label=compact.format(fact.value)+' '+fact.unit;
      const el=secLink(label,fact.url);
      if(fact.fileddate||fact.filed)el.title='Reported '+(fact.fileddate||fact.filed)+(fact.available_at?' · Accepted '+fact.available_at:' · Acceptance time unavailable');
      return el;
    }
    function overview(){
      const box=node('div');
      const p=snapshot.profile;
      box.append(filters());
      const registry=[
        ['Industry',p.industry||p.sic_description],
        ['SEC industry code',p.sic],
        ['Fiscal year-end',p.fiscal_year_end],
        ['Registrations',Array.isArray(p.exchanges)?p.exchanges.join(', '):null]
      ];
      box.append(table(['Issuer record','Value'],registry.map(([label,value])=>[label,value||'Unavailable']),'Issuer profile'));
      const summary=p.description||p.business_description;
      if(typeof summary==='string'&&summary.trim())box.append(node('p',summary));
      const annual=snapshot.filings?.find(f=>f.form==='10-K');
      if(annual)box.append(secLink('Read the business description in the annual filing',annual.url));
      box.append(node('p',asOf?'Filing and statement cutoff: '+asOf+' UTC. The company identity comes from the current SEC registry.':
        'The company identity comes from the SEC registry. Fiscal dates describe the reporting period; acceptance timestamps show when information became available.','data-note'));
      return group('Company profile',box);
    }
    function statements(){
      const box=node('div');
      box.append(filters());
      const rows=Array.isArray(snapshot.statements)?snapshot.statements:[];
      if(!rows.length){
        box.append(node('p','No comparable financial observations are available for this selection.','data-note'));
        return group('Financial statements',box);
      }
      const visible=metrics.filter(([key])=>rows.some(row=>row.values?.[key]));
      box.append(table(['Fiscal end',...visible.map(([,label])=>label)],
        [...rows].sort((a,b)=>b.period_end.localeCompare(a.period_end)).map(row=>
          [row.period_end,...visible.map(([key])=>stat(row,key))]),'Reported statement observations'));
      const latest=[...rows].sort((a,b)=>b.period_end.localeCompare(a.period_end))[0];
      const ratios=evidence.ratios(latest);
      if(ratios.length)box.append(table(['Ratio','Value','Method'],ratios.map(entry=>[
        entry.label,fmt.format(entry.value)+' '+entry.unit,entry.method]),'Financial diagnostics · '+latest.period_end));
      const controls=node('div','','corporate-actions');
      controls.append(button('Export statement evidence',statusAction(()=>artifacts.download(snapshot))));
      const chart=evidence.chart(snapshot);
      if(chart)controls.append(button('Open statements in Canvas',statusAction(async()=>{
        const [date,...columns]=chart.columns;
        const fields=columns.filter(field=>!/^available/i.test(field)).slice(0,3);
        const spec={version:1,title:'Reported financial history',inputs:[],calculations:[],panels:[
          ...fields.map(field=>({kind:'chart',spec:{version:1,chart:'line',title:field,x:date,y:field}})),
          {kind:'table',title:'Statement observations',columns:[date,...fields]}
        ]};
        window.location.assign(await artifacts.canvas(snapshot,{...chart,spec,kind:'corporate-statements'}));
      })));
      box.append(controls,node('p','Click a reported value to inspect its source filing. Missing values are left blank. Ratios use compatible reported units and fiscal periods.','data-note'));
      return group('Financial statements',box);
    }
    function filings(){
      const box=node('div');
      box.append(filters());
      const tools=node('div','','corporate-form');
      const filter=input('Filter form or accession','search');
      filter.el.maxLength=64;
      tools.append(filter.wrapper);
      const results=node('div');
      box.append(tools,results);
      const render=()=>{
        const text=filter.el.value.trim().toUpperCase();
        const rows=(snapshot.filings||[]).filter(row=>!text||(String(row.form)+' '+row.accession).toUpperCase().includes(text));
        results.replaceChildren(rows.length?table(['Form','Filed','Report date','Accepted (UTC)','Accession'],rows.map(row=>[
          secLink(row.form,row.url),row.filing_date,row.report_date||'—',row.accepted_at||'Unavailable',row.accession
        ]),'SEC filings and events'):node('p','No filings match this selection.','data-note'));
      };
      filter.el.oninput=render;
      render();
      return group('Filings and corporate events',box);
    }
    function discovery(){
      const box=node('div');
      const items=evidence.opportunities(snapshot);
      if(!items.length)box.append(node('p','No reviewed opportunity rules matched the available financial periods.','data-note'));
      for(const entry of items){
        const record=node('article','','corporate-hypothesis');
        record.append(node('h3',entry.title),node('p',entry.observation),node('h4','Proposed mechanism'),node('p',entry.mechanism));
        const details=node('details');
        details.append(node('summary','Data, falsification and alternatives'));
        for(const [label,value] of [['Required inputs',entry.requiredDatasets],['Test',entry.method],['Would invalidate the hypothesis',entry.invalidation],
          ['Confounders',entry.confounders],['Limitations',entry.limitations]]){
          details.append(node('h4',label),node('p',Array.isArray(value)?value.join(' · '):value));
        }
        const refs=node('ul');
        for(const fact of entry.evidence){
          const li=node('li');
          li.append(secLink(fact.label+' · '+fact.periodEnd,fact.url));
          refs.append(li);
        }
        details.append(refs);
        const actions=node('div','','corporate-actions');
        actions.append(button('Start Research',statusAction(async()=>window.location.assign(
          await artifacts.start(snapshot,{opportunity:entry,valuation:valuationResult?.report,ownership:ownershipProof})
        ))),button('Export hypothesis',statusAction(()=>artifacts.download(snapshot,entry))));
        record.append(details,relationshipGraph(evidence.relationships(snapshot,entry.id)),actions);
        box.append(record);
      }
      if(!items.length)box.append(relationshipGraph(evidence.relationships(snapshot)));
      box.append(anchor('Scan alternative data in Alpha Discovery','../workspace/alpha/'));
      return group('Corporate research opportunities',box);
    }
    function relationshipGraph(edges) {
      const wrapper=node('div','','corporate-relationships');
      if(!edges?.length)return wrapper;
      wrapper.append(node('h4','Economic relationships'));
      for(const edge of edges){
        const row=node('div','','corporate-edge');
        const title=value=>typeof value==='object'?(value.name||value.label||value.id):value;
        row.append(node('strong',title(edge.from)),node('span','→'),node('strong',title(edge.to)),
          node('p',(edge.kind==='documented'?'Documented':'Proposed')+' · '+edge.label+
            ' · '+(edge.effectiveDate||'Effective date unavailable'),'data-note'));
        if(edge.limitations)row.append(node('p',edge.limitations,'data-note'));
        const link=typeof edge.evidence==='string'?edge.evidence:edge.evidence?.[0]?.url||edge.evidence?.url;
        if(link)row.append(secLink('View source',link));
        wrapper.append(row);
      }
      return wrapper;
    }
    function ownership(){
      const target=node('div');
      if(!window.CommonOwnership)target.append(node('p','The ownership reader could not load.','data-note'));
      else window.CommonOwnership.mount(target,{company:snapshot.profile,load:async()=>{
        const response=await request('/'+currentId+'/ownership'+(asOf?'?as_of='+encodeURIComponent(asOf):''),new AbortController().signal);
        ownershipProof=(response.filings||response.reports||[]).slice(0,6).map(row=>({
          form:row.form,filing_date:row.filing_date,accession:row.accession,url:row.url
        }));
        return response;
      }});
      return group('Ownership disclosures',target);
    }
    function valuation(){
      const box=node('div');
      const target=node('div'),actions=node('div','','corporate-actions');
      box.append(target,actions);
      function gather(){
        actions.replaceChildren();
        if(!valuationResult)return;
        actions.append(button('Open valuation in Canvas',statusAction(async()=>{
          const packet=valuationResult;
          const count=packet.source.trimEnd().split('\n').length-1;
          window.location.assign(await artifacts.canvas(snapshot,{source:packet.source,spec:packet.spec,kind:'corporate-valuation',
            first:'Year 1',last:'Year '+count,unit:packet.report.currency||'USD'}));
        })),button('Start research with this valuation',statusAction(async()=>{
          window.location.assign(await artifacts.start(snapshot,{valuation:valuationResult.report,ownership:ownershipProof}));
        })));
      }
      if(period!=='annual'){
        target.append(node('p','Use annual financials to review historical valuation inputs.','data-note'),
          button('Use annual financials',()=>{period='annual';void load(currentId,true);}));
      }else if(window.CommonCorporateValuationUI){
        window.CommonCorporateValuationUI.mount(target,{company:snapshot.profile,statements:snapshot.statements,asOf:asOf||null,
          onResult:result=>{valuationResult=result;gather();}});
        gather();
      }
      return group('Valuation scenarios',box);
    }
    function comparison(){
      const box=node('div');
      const form=node('form','','corporate-form');
      const identity=input('Peer SEC CIK (10 digits)','text');
      identity.el.pattern='[0-9]{10}';
      identity.el.required=true;
      identity.el.maxLength=10;
      identity.el.inputMode='numeric';
      const pinned=prefs.pins.filter(row=>row.cik!==currentId);
      if(pinned.length){
        const label=node('label','Or choose from your watchlist'),select=node('select');
        select.append(new Option('Choose a pinned company',''),...pinned.map(row=>new Option(row.name,row.cik)));
        label.append(select);
        select.onchange=()=>{identity.el.value=select.value;};
        form.append(label);
      }
      form.append(identity.wrapper,node('button','Compare financial statements','btn btn-primary'));
      const results=node('div');
      box.append(node('p','Compare issuers using the same statement type and information cutoff. Peer selection is yours.','data-note'),form,results);
      form.onsubmit=async event=>{
        event.preventDefault();
        if(!idPattern.test(identity.el.value)||identity.el.value===currentId)return;
        comparisonController?.abort();
        const controller=new AbortController();
        comparisonController=controller;
        results.replaceChildren(node('p','Loading peer financials…','data-note'));
        try {
          const other=await request('/'+identity.el.value+'?'+new URLSearchParams({period,...(asOf?{as_of:asOf}:{})}),controller.signal);
          if(controller.signal.aborted)return;
          const latest=(other.statements||[]).slice().sort((a,b)=>b.period_end.localeCompare(a.period_end))[0];
          const primary=(snapshot.statements||[]).slice().sort((a,b)=>b.period_end.localeCompare(a.period_end))[0];
          if(!latest||!primary||Math.abs(Date.parse(latest.period_end)-Date.parse(primary.period_end))>93*86400000){
            results.replaceChildren(node('p','No fiscal periods with end dates within 93 days are available.','data-note'));
            return;
          }
          const rows=metrics.filter(([key])=>primary.values?.[key]&&latest.values?.[key]&&
            primary.values[key].unit===latest.values[key].unit);
          results.replaceChildren(table(['Measure',snapshot.profile.company_name+' · '+primary.period_end,
            other.profile.company_name+' · '+latest.period_end],rows.map(([key,label])=>[label,stat(primary,key),stat(latest,key)]),
            'Comparable reported units'));
        }catch(error){if(!controller.signal.aborted)results.textContent=error.message;}
      };
      return group('Peer comparison',box);
    }

    const views={overview,statements,filings,ownership,discovery,valuation,comparison};
    const labels={overview:'Company profile',statements:'Financial statements',filings:'Filings and events',ownership:'Ownership',
      discovery:'Discovery',valuation:'Valuation',comparison:'Compare peers'};
    function selectView(id) {
      currentTab=id;
      comparisonController?.abort();
      tabs.replaceChildren(...indices.map(name=>{
        const el=button(labels[name],()=>selectView(name));
        el.setAttribute('aria-pressed',String(id===name));
        return el;
      }));
      pane.replaceChildren(views[id]());
    }
    async function load(id,keepTab=false) {
      if(id===currentId&&!keepTab&&(snapshot||snapshotController&&!snapshotController.signal.aborted))return;
      snapshotController?.abort();
      currentId=id;
      snapshot=valuationResult=null;
      ownershipProof=[];
      if(!keepTab){currentTab='overview';period='annual';asOf='';}
      issuer.replaceChildren();tabs.replaceChildren();pane.replaceChildren();
      if(!id){
        status.textContent='Open an SEC issuer from search, the watchlist, or a saved company link.';
        return;
      }
      const controller=new AbortController();
      snapshotController=controller;
      status.textContent='Loading SEC company records…';
      try{
        const result=await request('/'+id+'?'+new URLSearchParams({period,...(asOf?{as_of:asOf}:{})}),controller.signal);
        if(controller.signal.aborted)return;
        if(result.profile?.cik!==id)throw Error('The SEC issuer record is unavailable for this selection.');
        snapshot=result;
        const record=item(result.profile);
        prefs.recent=[record,...prefs.recent.filter(row=>row.cik!==id)].slice(0,12);
        persist();drawLists();drawIssuer();selectView(currentTab);
        status.textContent=result.message||(result.status==='partial'?'Some SEC data is unavailable. Check source coverage before drawing conclusions.':'');
      }catch(error){
        if(controller.signal.aborted)return;
        snapshotController=null;
        status.textContent=error.message;
        pane.replaceChildren(button('Retry SEC request',()=>void load(id,true)));
      }
    }
    return {outer,route(id){void load(idPattern.test(id||'')?id:'');}};
  }
  let screen;
  window.CommonCorporateTerminal=Object.freeze({mount(target,cik){
    screen??=create();
    if(!target.contains(screen.outer))target.replaceChildren(screen.outer);
    screen.route(cik);
  }});
})();
