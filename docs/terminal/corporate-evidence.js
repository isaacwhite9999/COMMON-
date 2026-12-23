(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.CommonCorporateEvidence = api;
})(globalThis, function () {
  'use strict';

  const VERSION = 'common-corporate-evidence-v1';
  const USD = 'USD';
  const DAY = 86_400_000;
  const MAX_PERIODS = 64;
  const labels = Object.freeze({
    revenue:'Revenue', operating_income:'Operating income', net_income:'Net income',
    total_assets:'Assets', total_liabilities:'Liabilities', current_assets:'Current assets',
    current_liabilities:'Current liabilities', cash_and_equivalents:'Cash and equivalents',
    operating_cash_flow:'Operating cash flow', capital_expenditure:'Capital expenditure',
    total_debt:'Reported debt', inventory:'Inventory'
  });
  const templates = Object.freeze({
    'inventory-sales':{
      predictor:'inventory', outcome:'revenue',
      title:'Is inventory growing faster than sales?',
      mechanism:'When inventories accumulate ahead of sales, cash can stay tied up in working capital. Strong subsequent sales could also explain an intentional build.',
      requiredDatasets:['Comparable fiscal-period inventory and revenue','Inventory composition or segment disclosures','Subsequent sales and operating cash flow'],
      confounders:['Seasonality and inventory accounting','Acquisitions or disposals','Input-price changes and product launches'],
      method:'Compare growth in the same fiscal period versus one year earlier. Test whether the inventory growth gap explains subsequent sales growth after controlling for seasonality and acquisitions.',
      invalidation:'The growth gap disappears after controlling for mix or the relationship fails on held-out fiscal periods.',
      driver:'Inventory investment', effect:'Working capital'
    },
    'capex-sales':{
      predictor:'capital_expenditure', outcome:'revenue',
      title:'Is capital expenditure rising ahead of revenue growth?',
      mechanism:'Investment may add future operating capacity. Maintenance spending or a long commissioning period could delay or eliminate any link to subsequent sales.',
      requiredDatasets:['Discrete fiscal-period capital expenditures and revenue','Project or segment schedules','Subsequent comparable sales'],
      confounders:['Maintenance versus expansion spending','Mergers and asset disposals','Input costs, construction schedules, and demand'],
      method:'Compare same-fiscal-period growth rates. Pre-register an investment-to-revenue lag and compare against a model with prior revenue growth alone.',
      invalidation:'The growth gap disappears after non-expansion spending is separated or the investment signal adds no held-out explanatory value.',
      driver:'Capital investment', effect:'Operating capacity'
    },
    'income-cash':{
      predictor:'net_income', outcome:'operating_cash_flow',
      title:'Is net income growing faster than operating cash flow?',
      mechanism:'Accrual earnings can rise ahead of collections. Comparing earnings and cash flows can surface a timing difference worth testing.',
      requiredDatasets:['Comparable fiscal-period net income and operating cash flow','Cash flow reconciliation and working capital detail','Subsequent collections and cash flow'],
      confounders:['Tax or settlement timing','Acquisitions and noncash charges','Seasonal receivables, inventory and supplier payments'],
      method:'Compare same-fiscal-period growth rates and review the cash-flow reconciliation. Test whether cash conversion normalizes in subsequent held-out periods.',
      invalidation:'One-time timing items explain the gap or normalized cash conversion returns to its historical range.',
      driver:'Accrual earnings', effect:'Cash conversion'
    }
  });

  function day(value) {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
    const date = new Date(value+'T00:00:00.000Z');
    return Number.isFinite(date.getTime()) && date.toISOString().slice(0,10)===value ? date.getTime() : null;
  }

  function instant(value) {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?Z$/.test(value) ||
        day(value.slice(0,10))===null) return null;
    const date = new Date(value);
    if (!Number.isFinite(date.getTime())) return null;
    const iso = date.toISOString();
    return iso.slice(0,19)===value.slice(0,19) ? iso : null;
  }

  function inputCutoff(snapshot) {
    return instant(snapshot?.cutoff);
  }

  function url(value) {
    if (typeof value !== 'string' || value.length>500) return null;
    try {
      const href = new URL(value);
      return href.origin==='https://www.sec.gov' && href.pathname.startsWith('/Archives/edgar/data/') &&
        !href.username && !href.password ? href.href : null;
    } catch {
      return null;
    }
  }

  const accession = /^\d{10}-\d{2}-\d{6}$/;
  const cikPattern = /^\d{10}$/;
  const money = value => typeof value==='number' && Number.isFinite(value) && Math.abs(value)<=1e30;

  function fact(row, key, cutoff) {
    const raw=row?.values?.[key], end=day(row?.period_end);
    if (!raw || end===null || raw.unit!==USD || !money(raw.value) ||
        (raw.end!==undefined && raw.end!==row.period_end)) return null;
    const link=url(raw.url);
    const filed=day(raw.filed)!==null ? raw.filed : null;
    const known=instant(raw.available_at);
    const availableAt=known && Date.parse(known)>=end ? known : null;
    if (raw.available_at && !availableAt) return null;
    if (!link || !accession.test(raw.accession) || !filed || day(filed)<end ||
        (cutoff && (availableAt ? availableAt>=cutoff : day(filed)>=Date.parse(cutoff)))) return null;
    return {
      key, label:labels[key], value:raw.value, unit:raw.unit, periodStart:row.period_start||null,
      periodEnd:row.period_end, availableAt, filed, accession:raw.accession, url:link
    };
  }

  function basis(row, keys, cutoff) {
    const facts=keys.map(key=>fact(row,key,cutoff));
    return facts.every(item=>item && item.accession===facts[0].accession) ? facts : null;
  }

  function ratios(statement) {
    const definitions=[
      ['operating-margin','Operating margin','ratio',['operating_income','revenue'],(income,sales)=>sales>0?income/sales:null,'Operating income divided by revenue.'],
      ['net-margin','Net margin','ratio',['net_income','revenue'],(income,sales)=>sales>0?income/sales:null,'Net income divided by revenue.'],
      ['debt-to-assets','Reported debt to assets','ratio',['total_debt','total_assets'],(debt,assets)=>assets>0&&debt>=0?debt/assets:null,'Reported debt divided by same-filing assets.'],
      ['liabilities-to-assets','Liabilities to assets','ratio',['total_liabilities','total_assets'],(liabilities,assets)=>assets>0&&liabilities>=0?liabilities/assets:null,'Liabilities divided by same-filing assets.'],
      ['cash-to-debt','Cash to reported debt','ratio',['cash_and_equivalents','total_debt'],(cash,debt)=>debt>0&&cash>=0?cash/debt:null,'Cash and equivalents divided by reported debt.'],
      ['cash-conversion','Operating cash flow to net income','ratio',['operating_cash_flow','net_income'],(cash,income)=>income>0?cash/income:null,'Operating cash flow divided by positive net income.'],
      ['working-capital','Working capital','USD',['current_assets','current_liabilities'],(assets,liabilities)=>assets-liabilities,'Current assets minus current liabilities.'],
      ['cash-after-capex','Operating cash flow less capex','USD',['operating_cash_flow','capital_expenditure'],(cash,capex)=>capex>=0?cash-capex:null,'Reported operating cash flow minus capital expenditure. This is a cash flow proxy, not unlevered free cash flow.']
    ];
    return definitions.flatMap(([key,label,unit,inputs,calculate,method])=>{
      const evidence=basis(statement,inputs);
      if (!evidence) return [];
      const value=calculate(...evidence.map(item=>item.value));
      return Number.isFinite(value) ? [{key,label,value,unit,method,evidence}] : [];
    });
  }

  function periods(snapshot) {
    if (!['annual','quarterly'].includes(snapshot?.period) || !Array.isArray(snapshot.statements) ||
        snapshot.statements.length>MAX_PERIODS) return [];
    const annual=snapshot.period==='annual', seen=new Map();
    for (const row of snapshot.statements) {
      const start=day(row?.period_start), end=day(row?.period_end);
      if (start===null || end===null || !row.values || typeof row.values!=='object' ||
          (end-start)/DAY<(annual?350:65) || (end-start)/DAY>(annual?380:110)) continue;
      const key=row.period_end;
      // The SEC adapter chooses a single fiscal basis. A duplicated period means it is ambiguous.
      if (seen.has(key)) seen.set(key,null);
      else seen.set(key,row);
    }
    return [...seen.values()].filter(Boolean).sort((left,right)=>left.period_end.localeCompare(right.period_end));
  }

  function reviewRows(snapshot, template) {
    const latest=periods(snapshot), cutoff=inputCutoff(snapshot);
    return latest.flatMap((current,index)=>{
      const predecessors=latest.slice(0,index).filter(prior=>{
        const endGap=(day(current.period_end)-day(prior.period_end))/DAY;
        const startGap=(day(current.period_start)-day(prior.period_start))/DAY;
        return endGap>=350 && endGap<=380 && Math.abs(startGap-endGap)<=10;
      });
      if (predecessors.length!==1) return [];
      const prior=predecessors[0], keys=[template.predictor,template.outcome];
      const now=basis(current,keys,cutoff), previous=basis(prior,keys,cutoff);
      if (!now || !previous || previous.some(item=>item.value<=0)) return [];
      const series=now.map((item,i)=>{
        const older=previous[i], value=item.value/older.value-1;
        const availableAt=item.availableAt && older.availableAt ?
          [item.availableAt,older.availableAt].sort().at(-1) : null;
        return {value,availableAt,evidence:[older,item]};
      });
      return series.every(item=>money(item.value)) ? [{current,prior,series}] : [];
    });
  }

  function opportunities(snapshot) {
    const latest=periods(snapshot).at(-1);
    if (!latest) return [];
    const profile=snapshot.profile||{};
    return Object.entries(templates).flatMap(([id,template])=>{
      const pair=reviewRows(snapshot,template).at(-1);
      if (!pair || pair.current!==latest) return [];
      const [predictor,outcome]=pair.series;
      // A positive driver change and a faster exact reported change define this screening rule.
      if (predictor.value<=0 || predictor.value-outcome.value<1e-12) return [];
      const percent=value=>`${(value*100).toLocaleString('en-US',{maximumFractionDigits:3})}%`;
      const timely=pair.series.every(item=>item.availableAt);
      return [{
        id,title:template.title,
        observation:`${labels[template.predictor]} changed ${percent(predictor.value)} versus ${percent(outcome.value)} for ${labels[template.outcome].toLowerCase()} between fiscal periods ended ${pair.prior.period_end} and ${pair.current.period_end}.`,
        mechanism:template.mechanism, requiredDatasets:template.requiredDatasets.slice(),
        confounders:template.confounders.slice(), method:template.method, invalidation:template.invalidation,
        limitations:'This screen compares reported values on matched USD fiscal intervals. Industry composition, restatements and sample coverage can affect comparisons. '+
          (timely?'Reported SEC acceptance timestamps accompany these inputs. Historical tests still require a point-in-time cutoff and valid decision lags.':
            'At least one reporting timestamp is unavailable, so use this comparison for descriptive research only.'),
        evidence:pair.series.flatMap(item=>item.evidence),periodStart:latest.period_start,periodEnd:latest.period_end,
        cik:cikPattern.test(profile.cik)?profile.cik:null,
        company:typeof profile.company_name==='string'?profile.company_name:null,
        industry:typeof profile.industry==='string'?profile.industry:null
      }];
    });
  }

  function companyUrl(snapshot) {
    return cikPattern.test(snapshot?.profile?.cik) ? 'https://data.sec.gov/submissions/CIK'+snapshot.profile.cik+'.json' : null;
  }

  function relationships(snapshot, opportunityId) {
    const profile=snapshot?.profile, evidenceUrl=companyUrl(snapshot);
    if (!evidenceUrl || typeof profile.company_name!=='string' || !profile.company_name) return [];
    const from={kind:'company',id:'sec:'+profile.cik,label:profile.company_name};
    const result=[];
    if (typeof profile.industry==='string' && profile.industry && /^\d{4}$/.test(profile.sic)) {
      const to={kind:'industry',id:'sic:'+profile.sic,label:profile.industry};
      result.push({from,to,kind:'documented',label:'SEC industry classification',effectiveDate:null,
        evidence:[{label:'SEC submissions profile',url:evidenceUrl}],
        limitations:'The current SEC profile does not establish a historical effective date or a commercial relationship.'});
    }
    for (const item of opportunities(snapshot)) {
      if (opportunityId && item.id!==opportunityId) continue;
      const template=templates[item.id];
      const to={kind:'financial-indicator',id:'sec:'+profile.cik+':metric:'+template.predictor,label:template.driver};
      result.push({from,to,kind:'documented',label:'Reported financial observation',effectiveDate:item.periodEnd,
        evidence:item.evidence.filter(sample=>sample.key===template.predictor),
        limitations:'The date identifies the fiscal period. Filing and availability timestamps are shown separately.'});
      result.push({from:to,to:{kind:'hypothesis',id:'hypothesis:'+item.id,label:template.effect},kind:'proposed',
        label:'Potential economic mechanism',effectiveDate:null,evidence:item.evidence,
        limitations:'The mechanism is a testable hypothesis. Source filings document inputs, not the economic effect.'});
    }
    return result;
  }

  function dataset(snapshot,name,columns,records,unit,id) {
    const source=[columns.join(','),...records.map(row=>row.columns.join(','))].join('\n')+'\n';
    const first=records[0].date, last=records.at(-1).date;
    return {
      name,title:name,source,columns,fields:columns.slice(1),unit,first,last,
      observations:records.map(row=>({date:row.date,availableAt:row.availableAt})),
      provenance:{id,provider:'SEC EDGAR',unit,frequency:snapshot.period,first,last,
        missing:records.filter(row=>row.missing).length,url:companyUrl(snapshot),
        retrievedAt:instant(snapshot.retrieved_at),cutoff:inputCutoff(snapshot),method:VERSION}
    };
  }

  function chart(snapshot) {
    const cutoff=inputCutoff(snapshot);
    const facts=periods(snapshot).map(row=>({date:row.period_end,values:Object.fromEntries(
      Object.keys(labels).map(key=>[key,fact(row,key,cutoff)]))}));
    const keys=Object.keys(labels).filter(key=>facts.some(row=>row.values[key]));
    const records=facts.filter(row=>keys.some(key=>row.values[key])).map(row=>{
      const selected=keys.map(key=>row.values[key]).filter(Boolean);
      const availableAt=selected.every(item=>item.availableAt) ? selected.map(item=>item.availableAt).sort().at(-1) : null;
      return {date:row.date,availableAt,missing:selected.length<keys.length,columns:[row.date,...keys.map(key=>row.values[key]?.value??'')]};
    });
    if (!records.length || !companyUrl(snapshot)) return null;
    return dataset(snapshot, String(snapshot.profile.company_name||snapshot.profile.cik).slice(0,160)+' · '+snapshot.period+' statements',
      ['Date',...keys.map(key=>labels[key])],records,USD,'sec:'+snapshot.profile.cik+':statements');
  }

  function pairs(snapshot, opportunityId) {
    if (!Object.hasOwn(templates,opportunityId) || !companyUrl(snapshot)) return null;
    const template=templates[opportunityId], matches=reviewRows(snapshot,template);
    if (!matches.length) return null;
    const timeSafe=matches.every(pair=>pair.series.every(item=>item.availableAt));
    const columns=['Date','Value','Available At','Source series'];
    const inputs=[template.predictor,template.outcome].map((key,index)=>{
      const seriesId='sec:'+snapshot.profile.cik+':growth:'+key;
      return dataset(snapshot,
      String(snapshot.profile.company_name||snapshot.profile.cik).slice(0,120)+' · '+labels[key]+' year-over-year growth',
      columns,matches.map(({current,series})=>({date:current.period_end,availableAt:series[index].availableAt,
        columns:[current.period_end,series[index].value,series[index].availableAt??'',seriesId]})),
      'ratio',seriesId);
    });
    return {predictor:inputs[0],outcome:inputs[1],first:inputs[0].first,last:inputs[0].last,
      rows:matches.length,transform:'growth',timeSafe};
  }

  return Object.freeze({VERSION,opportunities,ratios,chart,pairs,relationships});
});
