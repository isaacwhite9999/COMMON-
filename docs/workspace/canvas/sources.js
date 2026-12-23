(function (root, factory) {
  const sources = factory(typeof module === 'object' && module.exports ? require('../../shared/financial-data.js') : root.CommonFinancialData);
  if (typeof module === 'object' && module.exports) module.exports = sources;
  else root.CommonCanvasSources = sources;
})(globalThis, function (financialData) {
  'use strict';

  function treasuryView(snapshot) {
    const source = 'Record date,Average rate (%)\n'+snapshot.observations.map(row=>row.observationDate+','+row.value).join('\n')+'\n';
    return {...snapshot,source,name:'U.S. Treasury Fiscal Data · Treasury Bills · historical monthly observations'};
  }

  function treasuryBills(payload) {
    return treasuryView(financialData.normalize('treasury:bills',payload));
  }

  async function loadTreasuryBills(fetchSource=fetch) {
    return treasuryView(await financialData.client(fetchSource).load('treasury:bills'));
  }

  function strategyReports(workspace) {
    const entries = [];
    for (const project of Array.isArray(workspace?.projects) ? workspace.projects : []) {
      for (const run of Array.isArray(project?.multiAssetRuns) ? project.multiAssetRuns : []) {
        if (['common-multiasset-sma-v1','common-multiasset-rules-v2','common-multiasset-declarative-v3'].includes(run?.version) && /^[a-f0-9-]{36}$/.test(run.id)) {
          entries.push({ run, project: typeof project.name==='string' ? project.name.slice(0,120) : 'Research project' });
        }
      }
    }
    return entries.slice(-40).reverse();
  }

  function strategySeries(entry) {
    const run = entry.run;
    const dates = run.testDates, strategy = run.metrics?.curve, benchmark = run.benchmark?.curve;
    if (!Array.isArray(dates) || !dates.length || dates.length > 2500 ||
        !Array.isArray(strategy) || !Array.isArray(benchmark) ||
        strategy.length !== dates.length+1 || benchmark.length !== strategy.length ||
        !strategy.every(Number.isFinite) || !benchmark.every(Number.isFinite)) {
      throw Error('The strategy report does not contain aligned equity series.');
    }
    if (dates.some((date,index)=>typeof date!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(date)||
      !Number.isFinite(Date.parse(date))||new Date(date).toISOString().slice(0,10)!==date||index>0&&date<=dates[index-1])) {
      throw Error('The strategy report dates are invalid or out of order.');
    }
    return {
      name: entry.project+' · simulated strategy and benchmark equity',
      source: 'Date,Strategy normalized equity,Benchmark normalized equity\n'+
        dates.map((date,index)=>[date,strategy[index+1],benchmark[index+1]].join(',')).join('\n')+'\n',
      provenance: { reportId:run.id, engine:run.version, first:dates[0], last:dates.at(-1) }
    };
  }

  return { treasuryBills, loadTreasuryBills, strategyReports, strategySeries };
});
