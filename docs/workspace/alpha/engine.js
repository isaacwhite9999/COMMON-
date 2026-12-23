(function (root, factory) {
  const api=factory(typeof module==='object'&&module.exports?require('../relationship.js'):root.CommonRelationship);
  if(typeof module==='object'&&module.exports)module.exports=api;
  else root.CommonAlpha=api;
})(globalThis,function(relationship){
  'use strict';
  const rules=Object.freeze({
    'treasury:bills': Object.freeze({
      topic:'Fixed income and liquidity', difficulty:'Intermediate', transform:'monthly-change', changeUnit:'percentage points',
      question:'Do changes in Treasury bill funding rates precede changes in short-term financing activity?',
      rationale:'Treasury bill rates provide a public benchmark for short-duration borrowing costs.',
      mechanism:'A higher benchmark rate can raise the cost of rolling over short-term debt. Some borrowers may reduce issuance or extend maturities.',
      target:'Monthly commercial paper outstanding, in the same currency',
      direction:'Higher Treasury bill rates may precede weaker issuance. Issuance is an outcome to test.',
      lag:'One to three months, fixed before testing',
      confounders:'Policy rate changes, quarter-end balance sheet constraints, financing demand and substitution across maturities.',
      method:'Regress future changes in financing activity on lagged bill-rate changes, own outcome lags and a policy-rate control.',
      evidence:'https://fiscaldata.treasury.gov/datasets/average-interest-rates-treasury-securities/'
    }),
    'bls:CUUR0000SA0': Object.freeze({
      topic:'Inflation and consumer demand',difficulty:'Intermediate',transform:'year-over-year', changeUnit:'percent year over year',
      question:'Does a change in consumer inflation precede a slowdown in real retail demand?',
      rationale:'When consumer prices rise faster than income, households can purchase fewer goods with the same budget.',
      mechanism:'Purchasing power can decline. Consumers may defer discretionary purchases or shift between categories.',
      target:'Monthly real retail sales and real disposable personal income',
      direction:'Higher consumer inflation may precede weaker real retail demand, conditional on real income.',
      lag:'One to three months, with separate estimates by horizon',
      confounders:'Energy prices, policy transfers, income growth, category substitution and seasonal spending.',
      method:'Compare a chronological baseline using lagged real sales and income against a model that adds the published year-over-year CPI change.',
      evidence:'https://www.bls.gov/cpi/'
    }),
    'bls:CES0000000001': Object.freeze({
      topic:'Labor markets and household spending', difficulty:'Intermediate', transform:'monthly-change', changeUnit:'thousand jobs',
      question:'Do slower payroll gains precede changes in real household consumption?',
      rationale:'Payroll employment measures the number of jobs across nonfarm American establishments.',
      mechanism:'Slower job creation can limit growth in aggregate labor income and spending.',
      target:'Monthly real personal consumption, aggregate hours and real wage income',
      direction:'Slower job growth may precede weaker real spending, conditional on income per job.',
      lag:'One month. Set the horizon before model evaluation.',
      confounders:'Changes in hours and wages, inflation, transfers, survey revisions and shared business-cycle conditions.',
      method:'Compare a chronological spending baseline against a model with earlier payroll changes. Use release vintages and test sensitivity across recessions.',
      evidence:'https://www.bls.gov/ces/'
    }),
    'worldbank:USA:FP.CPI.TOTL.ZG': Object.freeze({
      topic:'Inflation and private investment', difficulty:'Advanced',transform:'annual-change', changeUnit:'percentage points',
      question:'Do changes in annual inflation precede changes in U.S. private investment intensity?',
      rationale:'Inflation and financing conditions affect the cost and timing of long-lived investment.',
      mechanism:'Rising financing and input costs can delay projects, although re-accelerating demand may offset the effect.',
      target:'Annual private fixed investment as a share of GDP, plus borrowing rates',
      direction:'Inflation acceleration may precede lower investment intensity when borrowing costs rise.',
      lag:'One year, fixed before comparison',
      confounders:'Recessions, monetary policy, capacity utilization, demand growth and structural changes.',
      method:'Compare lagged inflation acceleration with an autoregressive baseline using blocked chronological validation and regime sensitivity.',
      evidence:'https://data.worldbank.org/indicator/FP.CPI.TOTL.ZG'
    }),
    'bls:CES2000000001': Object.freeze({
      topic:'Construction and industrial materials', difficulty:'Intermediate', transform:'monthly-change', changeUnit:'thousand jobs',
      question:'Do changes in construction payrolls precede changes in demand for building materials?',
      rationale:'Payroll employment is a released national indicator of activity at construction establishments.',
      mechanism:'A backlog that brings more crews onto projects may also increase orders for materials as work progresses.',
      target:'Monthly real construction spending, building materials shipments and construction employment releases',
      direction:'Stronger hiring may precede stronger materials demand if hours worked and utilization also rise.',
      lag:'One to three months, fixed before testing.',
      confounders:'Project mix, hours per worker, weather, wage changes, permits, material inventories and revisions.',
      method:'Compare a model containing lagged payroll changes and released controls with a baseline using the outcome history. Test residential and infrastructure proxies separately.',
      evidence:'https://www.bls.gov/ces/'
    }),
    'noaa:cag:110:tavg': Object.freeze({
      topic:'Weather and electricity demand', difficulty:'Intermediate', transform:'same-month-difference', changeUnit:'°F from the same month a year earlier',
      months:Object.freeze([6,7,8]),
      question:'Do unusually warm summer months coincide with higher U.S. electricity demand?',
      rationale:'Warm summer weather can increase cooling demand. NOAA publishes aggregate monthly temperatures for the contiguous United States.',
      mechanism:'More cooling can raise electricity use. Heating, efficiency, prices and the location of demand can change the relationship.',
      target:'Monthly electricity consumption or sales for the same geography, with regional population-weighted degree-days and electricity prices as controls',
      direction:'Warmer summer conditions may coincide with higher cooling load.',
      lag:'Contemporaneous comparison during June–August. Treat other seasons separately.',
      confounders:'Holidays, changes in population and industry load, regional weather, equipment efficiency, electricity prices and supply disruptions.',
      method:'Compare same-calendar-month temperature differences first. Evaluate a summer-only demand model against a seasonal baseline on a chronological holdout. Test whether degree-days improve fit.',
      evidence:'https://www.eia.gov/energyexplained/units-and-calculators/degree-days.php'
    })
  });

  function median(values){
    const sorted=[...values].sort((a,b)=>a-b),middle=Math.floor(sorted.length/2);
    return sorted.length%2?sorted[middle]:(sorted[middle-1]+sorted[middle])/2;
  }

  function changes(snapshot,transform){
    const yearComparison=transform==='year-over-year'||transform==='same-month-difference';
    const periods=new Map();
    const sorted=snapshot.observations.slice().sort((a,b)=>a.observationDate.localeCompare(b.observationDate));
    for(const item of sorted){
      const day=item.observationDate;
      const year=Number(day.slice(0,4)),month=Number(day.slice(5,7));
      const period=transform==='annual-change'?year:year*12+month;
      if(periods.has(period))throw Error('More than one observation in a research period.');
      periods.set(period,item.value===null?null:Number(item.value));
    }
    return sorted.map(item=>{
      const day=item.observationDate;
      const year=Number(day.slice(0,4)),month=Number(day.slice(5,7));
      const period=transform==='annual-change'?year:year*12+month;
      const previous=periods.get(period-(yearComparison?12:1));
      const current=periods.get(period);
      if(!Number.isFinite(previous)||!Number.isFinite(current)||(transform==='year-over-year'&&previous<=0))
        return {date:day,change:null};
      return {date:day,change:transform==='year-over-year'?100*(current/previous-1):current-previous};
    });
  }

  function discover(snapshot){
    const id=snapshot.provenance.id;
    if(!Object.hasOwn(rules,id))throw Error('This series has no reviewed hypothesis rule.');
    const rule=rules[id];
    const history=changes(snapshot,rule.transform).filter(item=>!rule.months||rule.months.includes(Number(item.date.slice(5,7))));
    const latest=history.findLast(item=>item.change!==null);
    if(!latest)throw Error('This source window has no comparable periods.');
    const prior=history.filter(item=>item.date<latest.date&&item.change!==null).slice(-12);
    let baseline=null;
    if(prior.length>=8){
      const center=median(prior.map(item=>item.change));
      const mad=median(prior.map(item=>Math.abs(item.change-center)));
      const score=mad>0?(latest.change-center)/(1.4826*mad):null;
      baseline={center,mad,score,size:prior.length,first:prior[0].date,last:prior.at(-1).date};
    }
    const provenance=snapshot.provenance;
    const relationships=[
      {from:provenance.provider, to:provenance.title, relation:'publishes observations', type:'documented', source:provenance.url},
      {from:provenance.title, to:rule.target, relation:'proposed explanatory relationship', type:'hypothesis', source:rule.evidence}
    ];
    return { id:id+'/'+latest.date, rule, latest, baseline, provenance, relationships,
      unusual:baseline?.score!=null&&Math.abs(baseline.score)>=3,
      criteria:['Public input series available','Comparison outcome still required','Economic mechanism defined',
        'Chronological holdout required','Publication vintages unavailable'] };
  }

  function plan(result, digest){
    const {rule,latest,baseline,provenance:p}=result;
    return [
      rule.question,'Economic rationale\n'+rule.rationale,'Mechanism\n'+rule.mechanism,
      'Predictor\n'+p.title+' ('+p.id+', '+p.unit+')','Outcome and required inputs\n'+rule.target,
      'Direction and lag\n'+rule.direction+' '+rule.lag,'Alternatives and confounders\n'+rule.confounders,
      'Method\n'+rule.method,'Observed input\n'+latest.date+' · '+rule.transform+' · '+latest.change+' '+rule.changeUnit+
        (baseline?'\nPrior '+baseline.size+' comparable observations · median '+baseline.center+' · MAD '+baseline.mad:'\nInsufficient baseline for anomaly scoring.'),
      'Validation and rejection criteria\nFreeze lag and controls before the holdout. Compare against the baseline and record a negative result if the added variable does not improve holdout error. Correct for multiple tested horizons and check regime stability.',
      'Publication timing and reproducibility\nSource vintage timestamps are required before predictive testing. Observation dates do not establish information availability. Correlation does not establish causation.'+
        (p.limitations?'\n'+p.limitations:''),
      'Difficulty and compute\n'+rule.difficulty+'. Single-series screening fits browser compute. Multivariate validation needs authorized outcome and control data.',
      ...(result.pairedScreen?['Observed cross-source association\n'+result.pairedScreen.pairs+' months, '+
        result.pairedScreen.first+' to '+result.pairedScreen.last+'. Pearson correlation '+result.pairedScreen.association.toPrecision(5)+
        '. Contemporaneous and descriptive only.\nOutcome source '+result.pairedScreen.source.url]:[]),
      'Provenance\n'+p.provider+'\n'+p.url+'\n'+p.retrievedAt+'\nSHA-256 '+digest
    ].join('\n\n');
  }

  // Compare screening categories, not score magnitudes across unlike frequencies.
  // These are investigation candidates, not forecasts or significance rankings.
  async function scan(catalog,load){
    if(!Array.isArray(catalog)||typeof load!=='function')throw Error('A source catalog and loader are required.');
    const eligible=catalog.filter(item=>item&&Object.hasOwn(rules,item.id));
    if(!eligible.length||eligible.length>12||new Set(eligible.map(item=>item.id)).size!==eligible.length)
      throw Error('Use a bounded catalog of distinct reviewed series.');
    const results=[];
    // Never launch an unbounded fan-out as the catalog grows.
    for(let offset=0;offset<eligible.length;offset+=3){
      const batch=eligible.slice(offset,offset+3);
      results.push(...await Promise.all(batch.map(async item=>{
        try{
          const snapshot=await load(item.id);
          if(snapshot?.provenance?.id!==item.id)throw Error('Source identity did not match the request.');
          const hypothesis=discover(snapshot);
          const category=hypothesis.unusual?'unusual':Number.isFinite(hypothesis.baseline?.score)?'within-threshold':'unscored';
          return {id:item.id,title:item.title,category,hypothesis,snapshot};
        }catch(error){
          return {id:item.id,title:item.title,category:'unavailable',message:String(error?.message||'Source could not be screened.').slice(0,200)};
        }
      })));
    }
    const order={'unusual':0,'within-threshold':1,'unscored':2,'unavailable':3};
    return results.sort((a,b)=>order[a.category]-order[b.category]||a.title.localeCompare(b.title)||a.id.localeCompare(b.id));
  }

  function inflationAndBills(results){
    const predictor=results.find(item=>item.id==='bls:CUUR0000SA0'&&item.snapshot);
    const outcome=results.find(item=>item.id==='treasury:bills'&&item.snapshot);
    if(!predictor||!outcome)return null;
    const rows=snapshot=>snapshot.observations.filter(row=>row.value!==null)
      .map(row=>({date:row.observationDate,value:Number(row.value),availability:row.availableAt}));
    const indexed=new Map(relationship.transform(rows(outcome.snapshot),'month-change')
      .map(item=>[item.date.slice(0,7),item.value]));
    const pairs=relationship.transform(rows(predictor.snapshot),'year-growth').flatMap(item=>{
      const month=item.date.slice(0,7),other=indexed.get(month);
      return Number.isFinite(other)?[{month,x:item.value,y:other}]:[];
    });
    if(pairs.length<12)return null;
    const association=relationship.correlation(pairs);
    if(association===null)return null;
    const initial=predictor.hypothesis;
    return {snapshot:predictor.snapshot,comparison:outcome.snapshot,hypothesis:{
      ...initial,id:'pair:cpi-bill/'+pairs.at(-1).month,
      rule:{...initial.rule,question:'Does inflation retain a relationship with short-term Treasury funding rates after a chronological split?',
        rationale:'Inflation and monetary policy expectations can influence yields on short-term government debt.',
        mechanism:'An inflation surprise can change policy expectations. Treasury bill rates may respond, alongside liquidity and issuance effects.',
        target:'Monthly change in the average Treasury bill interest rate, in percentage points',
        direction:'Higher inflation may coincide with higher bill rates. This direction is a hypothesis.',
        lag:'Begin with contemporaneous association. Require both release histories before testing positive lags.',
        confounders:'Policy decisions, anticipated inflation, seasonal effects, debt supply and liquidity.',
        method:'The screen pairs CPI year-over-year levels with monthly bill-rate changes. The project opens both source snapshots with these transformations selected.'},
      latest:{...initial.latest,date:pairs.at(-1).month+'-01'},
      relationships:[...initial.relationships.filter(edge=>edge.type==='documented'),{
        from:predictor.title,to:outcome.title,relation:'proposed link through monetary policy expectations',type:'hypothesis',
        source:predictor.snapshot.provenance.url
      }],
      pairedScreen:{association,pairs:pairs.length,first:pairs[0].month,last:pairs.at(-1).month,
        source:outcome.snapshot.provenance},
      criteria:['Two public series overlap in '+pairs.length+' monthly observations','Economic mechanism defined',
        'Chronological holdout required','Publication vintages unavailable']
    }};
  }

  return {rules,discover,plan,scan,inflationAndBills};
});
