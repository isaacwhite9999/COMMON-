(function(root,factory){
 const Engine=typeof module==='object'&&module.exports?require('../lab/research-engine.js'):root.COMMON_RESEARCH_ENGINE;
 const api=factory(Engine);
 if(typeof module==='object'&&module.exports)module.exports=api;
 root.CommonStrategy=api;
})(globalThis,function(Engine){
'use strict';
const VERSION='common-multiasset-sma-v1', RULE_VERSION='common-multiasset-rules-v2';
const CUSTOM_VERSION='common-multiasset-declarative-v3';
const MAX_ASSETS=6,MAX_BARS=5000,TRADE_LOG_LIMIT=250;

function specification(raw){
 const object=(value,keys)=>value&&typeof value==='object'&&!Array.isArray(value)&&
   Object.keys(value).length===keys.length&&keys.every(key=>Object.hasOwn(value,key));
 if(!object(raw,['version','entry','exit','trailingStop','participation','impactBps'])||raw.version!==1)
  throw Error('Use a version 1 declarative strategy with supported fields.');
 const group=(value,optional=false)=>{
  if(!object(value,['match','conditions'])||!['all','any'].includes(value.match)||
     !Array.isArray(value.conditions)||value.conditions.length>4||(!optional&&!value.conditions.length))
   throw Error('Use a supported Boolean rule with up to four conditions.');
  return {match:value.match,conditions:value.conditions.map(condition=>{
   if(!object(condition,['indicator','period','operator','threshold'])||
      !['return','sma-spread','drawdown'].includes(condition.indicator)||!['above','below'].includes(condition.operator)||
      !Number.isInteger(condition.period)||condition.period<2||condition.period>200||
      !Number.isFinite(condition.threshold)||condition.threshold< -1||condition.threshold>10)
    throw Error('Use supported indicators, fixed numeric thresholds and 2–200 closes.');
   return {...condition};
  })};
 };
 const {trailingStop,participation,impactBps}=raw;
 if(![trailingStop,participation,impactBps].every(Number.isFinite)||trailingStop<0||trailingStop>.99||
    participation<0||participation>1||impactBps<0||impactBps>500)
  throw Error('Trailing stop, prior-volume cap or price impact is outside its bounds.');
 return {version:1,entry:group(raw.entry),exit:group(raw.exit,true),trailingStop,participation,impactBps};
}
function matches(group,series,index){
 if(!group.conditions.length)return false;
 const method=group.match==='all'?'every':'some';
 return group.conditions[method](({indicator,period,operator,threshold})=>{
  const price=series[index];
  let reference;
  if(indicator==='return')reference=series[index-period];
  else if(indicator==='sma-spread')reference=average(series,index,period);
  else {
   reference=price;
   for(let i=index-period+1;i<=index;i++)reference=Math.max(reference,series[i]);
  }
  const value=price/reference-1;
  return operator==='above'?value>threshold:value<threshold;
 });
}

function configure(input){
 const {fast,slow,holdout,capital,size,commissionBps,slippageBps,stopLoss,takeProfit,
  rule='trend',momentumPeriod=20,momentumThreshold=0}=input;
 if(!['trend','momentum','both','custom'].includes(rule))throw Error('Choose a supported entry and exit rule.');
 if(!Number.isInteger(momentumPeriod)||momentumPeriod<2||momentumPeriod>200||
    !Number.isFinite(momentumThreshold)||momentumThreshold<0||momentumThreshold>1)
  throw Error('Momentum needs a 2–200 close lookback and a threshold between 0 and 100%.');
 if(!Number.isInteger(fast)||!Number.isInteger(slow)||fast<2||slow<=fast||slow>200)
  throw Error('Use an integer fast SMA of at least 2 and a larger slow SMA of at most 200.');
 const bounds=[
  [holdout,.15,.5,'Holdout fraction'],[capital,1000,1e9,'Initial capital'],
  [size,.01,1,'Per-entry allocation'],[commissionBps,0,1000,'Commission (bps)'],
  [slippageBps,0,500,'Slippage (bps)'],[stopLoss,0,.99,'Stop loss'],[takeProfit,0,10,'Profit target'],
 ];
 for(const [value,min,max,label] of bounds){
  if(!Number.isFinite(value)||value<min||value>max)throw Error(label+' is outside the supported range.');
 }
 return {fast,slow,holdout,capital,size,commissionBps,slippageBps,stopLoss,takeProfit,
  ...(rule==='custom'?{rule,spec:specification(input.spec)}:rule==='trend'?{}:{rule,momentumPeriod,momentumThreshold})};
}

function align(assets,spec){
 if(!Array.isArray(assets)||assets.length<2||assets.length>MAX_ASSETS||
  assets.some(asset=>!asset?.id)||new Set(assets.map(asset=>asset.id)).size!==assets.length)
  throw Error('Choose two to six distinct historical datasets.');
 const maps=assets.map(({bars})=>{
  if(!Array.isArray(bars)||bars.length<30||bars.length>MAX_BARS)throw Error('Each dataset requires 30–5,000 daily observations.');
  const closes=new Map();
  let previous='';
  for(const {date,close,volume} of bars){
   if(typeof date!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(date)||date<=previous||
      !Number.isFinite(Date.parse(date))||new Date(date).toISOString().slice(0,10)!==date||
      !Number.isFinite(close)||close<1e-8||close>1e12)
    throw Error('Use sorted, unique trading dates and closing prices between 1e-8 and 1e12.');
   if(spec?.participation>0&&(!Number.isSafeInteger(volume)||volume<0))
    throw Error('The prior-volume cap requires nonnegative integer share volume on every bar.');
   closes.set(date,{close,volume});
   previous=date;
  }
  return closes;
 });
 const dates=[...maps[0].keys()].filter(date=>maps.every(map=>map.has(date)));
 if(spec){
  const gaps=dates.slice(1).map((date,i)=>(Date.parse(date)-Date.parse(dates[i]))/86400000).sort((a,b)=>a-b);
  if(gaps[Math.floor(gaps.length/2)]>3)throw Error('Use daily common closes. Weekly or lower-frequency data is unsupported.');
  if(spec.participation>0&&assets.some(asset=>asset.adjustedClose!==false))
   throw Error('A share-volume cap requires unadjusted closing prices.');
 }
 return {dates,prices:maps.map(map=>dates.map(date=>map.get(date).close)),
  volumes:spec?.participation>0?maps.map(map=>dates.map(date=>map.get(date).volume)):null};
}

function average(prices,end,length){
 let sum=0;
 for(let i=end+1-length;i<=end;i++)sum+=prices[i];
 return sum/length;
}

function run(assets,input={}){
 const config=configure(input);
 const {dates,prices,volumes}=align(assets,config.spec);
 const {capital,fast,slow,holdout,size,stopLoss,takeProfit,rule='trend',momentumPeriod,momentumThreshold,spec}=config;
 const cut=Math.floor(dates.length*(1-holdout));
 const warmup=spec?1+Math.max(...[...spec.entry.conditions,...spec.exit.conditions].map(item=>item.period)):
  Math.max(rule==='momentum'?0:slow,rule==='trend'?0:momentumPeriod+1);
 if(cut<warmup||dates.length-cut<15)throw Error('The common dates must cover the selected lookbacks and at least 15 holdout closes.');
 const commissionRate=config.commissionBps/10000,slippageRate=(config.slippageBps+(spec?.impactBps||0))/10000;
 const executionLimit=(asset,index)=>volumes?volumes[asset][index-1]*spec.participation:Infinity;
 let limitedEntries=0,limitedExits=0;
 const positions=assets.map(()=>({units:0,basis:0,entry:-1,cooldown:false}));
 let cash=capital,priorEquity=capital,priorBenchmark=capital;
 const totals={executions:0,commission:0,slippage:0,grossCloseNotional:0};
 const tradeLog=[];
 const strategyReturns=[],benchmarkReturns=[];
 const strategyAssetTotals=assets.map(()=>({executions:0,commission:0,slippage:0}));
 const benchmarkUnits=assets.map((_,i)=>capital/(assets.length*(1+commissionRate)*(1+slippageRate)*prices[i][cut]));
 const value=(funds,holdings,index)=>holdings.reduce((sum,units,i)=>sum+units*prices[i][index],funds);

 function signal(index){
  return positions.flatMap((position,i)=>{
   const price=prices[i][index];
   if(spec){
    const entry=matches(spec.entry,prices[i],index);
    if(!entry)position.cooldown=false;
    if(!position.units)return entry&&!position.cooldown?[{i,reason:'custom-entry',side:'buy',at:index}]:[];
    if(position.liquidation)return [position.liquidation];
    position.peak=Math.max(position.peak,price);
    const move=price/position.basis-1;
    const reason=index>position.entry&&stopLoss>0&&move<=-stopLoss?'stop-loss':
      index>position.entry&&takeProfit>0&&move>=takeProfit?'profit-target':
      index>position.entry&&spec.trailingStop>0&&price/position.peak-1<=-spec.trailingStop?'trailing-stop':
      matches(spec.exit,prices[i],index)?'custom-exit':null;
    if(!reason)return [];
    position.liquidation={i,reason,side:'sell',at:index};
    return [position.liquidation];
   }
   const trend=rule==='momentum'||average(prices[i],index,fast)>average(prices[i],index,slow);
   const momentum=rule==='trend'||price/prices[i][index-momentumPeriod]-1>momentumThreshold;
   const bullish=trend&&momentum;
   const reason=rule==='both'?'combined':rule;
   if(!bullish)position.cooldown=false;
   if(position.units>0){
    const move=price/position.basis-1;
    if(index>position.entry&&stopLoss>0&&move<=-stopLoss)return [{i,reason:'stop-loss',side:'sell'}];
    if(index>position.entry&&takeProfit>0&&move>=takeProfit)return [{i,reason:'profit-target',side:'sell'}];
    if(!bullish)return [{i,reason:reason+'-exit',side:'sell'}];
   }else if(bullish&&!position.cooldown){
    return [{i,reason:reason+'-entry',side:'buy'}];
   }
   return [];
  });
 }

 function execute(order,units,index){
  if(units<=0)return;
  const {i,reason,side}=order,position=positions[i],close=prices[i][index];
  const fill=close*(side==='buy'?1+slippageRate:1-slippageRate);
  const notional=fill*units,commission=commissionRate*notional,slippage=Math.abs(fill-close)*units;
  if(side==='buy'){
   cash-=notional+commission;
   Object.assign(position,{units,basis:fill,entry:index,peak:close});
  }else{
   cash+=notional-commission;
   if(units>=position.units){
    Object.assign(position,{units:0,basis:0,entry:-1,liquidation:null,
      cooldown:['stop-loss','profit-target','trailing-stop'].includes(reason)});
   }else position.units-=units;
  }
  totals.executions++;totals.commission+=commission;totals.slippage+=slippage;
  totals.grossCloseNotional+=units*close;
  strategyAssetTotals[i].executions++;
  strategyAssetTotals[i].commission+=commission;
  strategyAssetTotals[i].slippage+=slippage;
  tradeLog.push({
   assetId:assets[i].id,signalDate:dates[order.at??index-1],executionDate:dates[index],
   side,reason,units,close,fill,commission,slippage,cashAfter:Math.max(0,cash),
  });
  if(tradeLog.length>TRADE_LOG_LIMIT)tradeLog.shift();
 }

 let pending=signal(cut-1);
 for(let index=cut;index<dates.length;index++){
  const budget=priorEquity*size;
  const entries=pending.filter(order=>order.side==='buy');
  for(const order of pending)if(order.side==='sell'){
   const requested=positions[order.i].units;
   const units=Math.min(requested,executionLimit(order.i,index));
   if(units<requested)limitedExits++;
   execute(order,units,index);
  }
  if(entries.length&&budget>0){
   const desiredCash=entries.length*budget*(1+commissionRate)*(1+slippageRate);
   const fraction=Math.min(1,Math.max(0,cash)/desiredCash);
   for(const order of entries){
    const requested=budget*fraction/prices[order.i][index];
    const units=Math.min(requested,executionLimit(order.i,index));
    if(units<requested)limitedEntries++;
    execute(order,units,index);
   }
  }
  if(cash< -1e-10*Math.max(capital,priorEquity))throw Error('The simulated cash balance became negative.');
  cash=Math.max(0,cash);
  const equity=value(cash,positions.map(position=>position.units),index);
  const baseline=value(0,benchmarkUnits,index);
  if(!Number.isFinite(equity)||!Number.isFinite(baseline)||equity<=0||baseline<=0)
   throw Error('Simulation exceeded the supported equity range.');
  strategyReturns.push(equity/priorEquity-1);
  benchmarkReturns.push(baseline/priorBenchmark-1);
  priorEquity=equity;
  priorBenchmark=baseline;
  if(index<dates.length-1)pending=signal(index);
 }
 if(!Object.values(totals).every(Number.isFinite))throw Error('Simulation exceeded the supported execution totals.');
 const assetsReport=assets.map(({id,label,bars,adjustedClose},i)=>({
  id,label,priceBasis:adjustedClose===true?'adjusted-close':adjustedClose===false?'close':'unspecified',
  omittedCloses:bars.length-dates.length,units:positions[i].units,value:positions[i].units*prices[i].at(-1),
  executions:strategyAssetTotals[i].executions,commission:strategyAssetTotals[i].commission,slippage:strategyAssetTotals[i].slippage,
 }));
 return {
  version:spec?CUSTOM_VERSION:rule==='trend'?VERSION:RULE_VERSION,config,
  ...(spec?{liquidity:{limitedEntries,limitedExits,unfilledExits:positions.filter(x=>x.liquidation).length}}:{}),
  assets:assetsReport,firstCommonDate:dates[0],warmupThrough:dates[cut-1],
  testFrom:dates[cut],testThrough:dates.at(-1),matchedCloses:dates.length,testDates:dates.slice(cut),
  metrics:Engine.stats(strategyReturns,0),benchmark:Engine.stats(benchmarkReturns,0),
  finalEquity:priorEquity,finalBenchmark:priorBenchmark,finalCash:cash,
  totals,tradeLog,omittedExecutions:totals.executions-tradeLog.length,
 };
}

function benchmarkRisk(strategyCurve,benchmarkCurve){
 const returns=curve=>curve.slice(1).map((point,index)=>point/curve[index]-1);
 const x=returns(strategyCurve), y=returns(benchmarkCurve), n=x.length;
 if(n<2||n!==y.length||![...x,...y].every(Number.isFinite))
  throw Error('Use two aligned, finite normalized equity curves.');
 const mean=values=>values.reduce((total,value)=>total+value,0)/values.length;
 const xm=mean(x), ym=mean(y), active=x.map((value,i)=>value-y[i]), activeMean=mean(active);
 const activeVariance=active.reduce((total,ret)=>total+(ret-activeMean)**2,0)/(n-1);
 const downside=mean(x.map(value=>Math.min(0,value)**2));
 const yVariation=y.reduce((total,value)=>total+(value-ym)**2,0);
 const beta=yVariation>0?x.reduce((total,value,i)=>total+(value-xm)*(y[i]-ym),0)/yVariation:null;
 return {
  observations:n,annualization:252,
  downsideDeviation:Math.sqrt(downside*252),
  sortino:downside>0?Math.sqrt(252)*xm/Math.sqrt(downside):null,
  trackingError:Math.sqrt(activeVariance*252),
  informationRatio:activeVariance>0?Math.sqrt(252)*activeMean/Math.sqrt(activeVariance):null,
  beta,annualAlpha:beta===null?null:252*(xm-beta*ym)
 };
}

function validateRun(report){
 const {testDates,metrics,benchmark,finalCash,finalEquity,assets,tradeLog,config}=report;
 const tolerance=1e-8*Math.max(1,finalEquity);
 const returns=metrics.curve.slice(1).map((point,index)=>point/metrics.curve[index]-1);
 return {
  markReconciled:Math.abs(finalEquity-finalCash-assets.reduce((sum,asset)=>sum+asset.value,0))<=tolerance,
  normalizedEquityReconciled:Math.abs(finalEquity-metrics.curve.at(-1)*config.capital)<=tolerance,
  chronologicalTrades:tradeLog.every(trade=>trade.signalDate<trade.executionDate&&testDates.includes(trade.executionDate)),
  excessReturn:metrics.totalReturn-benchmark.totalReturn,
  risk:benchmarkRisk(metrics.curve,benchmark.curve),
  bootstrap:Engine.bootstrap(returns,{seed:42,paths:200,block:5})
 };
}
return {VERSION,CUSTOM_VERSION,MAX_ASSETS,MAX_BARS,TRADE_LOG_LIMIT,specification,run,validateRun,benchmarkRisk};
});
