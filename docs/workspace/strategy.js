(function(root,factory){
 const Engine=typeof module==='object'&&module.exports?require('../lab/research-engine.js'):root.COMMON_RESEARCH_ENGINE;
 const api=factory(Engine);
 if(typeof module==='object'&&module.exports)module.exports=api;
 root.CommonStrategy=api;
})(globalThis,function(Engine){
'use strict';
const VERSION='common-multiasset-sma-v1', RULE_VERSION='common-multiasset-rules-v2';
const MAX_ASSETS=6,MAX_BARS=5000,TRADE_LOG_LIMIT=250;

function configure(input){
 const {fast,slow,holdout,capital,size,commissionBps,slippageBps,stopLoss,takeProfit,
  rule='trend',momentumPeriod=20,momentumThreshold=0}=input;
 if(!['trend','momentum','both'].includes(rule))throw Error('Choose a supported entry and exit rule.');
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
  ...(rule==='trend'?{}:{rule,momentumPeriod,momentumThreshold})};
}

function align(assets){
 if(!Array.isArray(assets)||assets.length<2||assets.length>MAX_ASSETS||
  assets.some(asset=>!asset?.id)||new Set(assets.map(asset=>asset.id)).size!==assets.length)
  throw Error('Choose two to six distinct historical datasets.');
 const maps=assets.map(({bars})=>{
  if(!Array.isArray(bars)||bars.length<30||bars.length>MAX_BARS)throw Error('Each dataset requires 30–5,000 daily observations.');
  const closes=new Map();
  let previous='';
  for(const {date,close} of bars){
   if(typeof date!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(date)||date<=previous||
      !Number.isFinite(close)||close<1e-8||close>1e12)
    throw Error('Use sorted, unique trading dates and closing prices between 1e-8 and 1e12.');
   closes.set(date,close);
   previous=date;
  }
  return closes;
 });
 const dates=[...maps[0].keys()].filter(date=>maps.every(map=>map.has(date)));
 return {dates,prices:maps.map(map=>dates.map(date=>map.get(date)))};
}

function average(prices,end,length){
 let sum=0;
 for(let i=end+1-length;i<=end;i++)sum+=prices[i];
 return sum/length;
}

function run(assets,input={}){
 const config=configure(input);
 const {dates,prices}=align(assets);
 const {capital,fast,slow,holdout,size,stopLoss,takeProfit,rule='trend',momentumPeriod,momentumThreshold}=config;
 const cut=Math.floor(dates.length*(1-holdout));
 const warmup=Math.max(rule==='momentum'?0:slow,rule==='trend'?0:momentumPeriod+1);
 if(cut<warmup||dates.length-cut<15)throw Error('The common dates must cover the selected lookbacks and at least 15 holdout closes.');
 const commissionRate=config.commissionBps/10000,slippageRate=config.slippageBps/10000;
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
   Object.assign(position,{units,basis:fill,entry:index});
  }else{
   cash+=notional-commission;
   Object.assign(position,{units:0,basis:0,entry:-1,cooldown:reason==='stop-loss'||reason==='profit-target'});
  }
  totals.executions++;totals.commission+=commission;totals.slippage+=slippage;
  totals.grossCloseNotional+=units*close;
  strategyAssetTotals[i].executions++;
  strategyAssetTotals[i].commission+=commission;
  strategyAssetTotals[i].slippage+=slippage;
  tradeLog.push({
   assetId:assets[i].id,signalDate:dates[index-1],executionDate:dates[index],
   side,reason,units,close,fill,commission,slippage,cashAfter:Math.max(0,cash),
  });
  if(tradeLog.length>TRADE_LOG_LIMIT)tradeLog.shift();
 }

 let pending=signal(cut-1);
 for(let index=cut;index<dates.length;index++){
  const budget=priorEquity*size;
  const entries=pending.filter(order=>order.side==='buy');
  for(const order of pending)if(order.side==='sell')execute(order,positions[order.i].units,index);
  if(entries.length&&budget>0){
   const desiredCash=entries.length*budget*(1+commissionRate)*(1+slippageRate);
   const fraction=Math.min(1,Math.max(0,cash)/desiredCash);
   for(const order of entries)execute(order,(budget* fraction)/prices[order.i][index],index);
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
  version:rule==='trend'?VERSION:RULE_VERSION,config,
  assets:assetsReport,firstCommonDate:dates[0],warmupThrough:dates[cut-1],
  testFrom:dates[cut],testThrough:dates.at(-1),matchedCloses:dates.length,testDates:dates.slice(cut),
  metrics:Engine.stats(strategyReturns,0),benchmark:Engine.stats(benchmarkReturns,0),
  finalEquity:priorEquity,finalBenchmark:priorBenchmark,finalCash:cash,
  totals,tradeLog,omittedExecutions:totals.executions-tradeLog.length,
 };
}

return {VERSION,MAX_ASSETS,MAX_BARS,TRADE_LOG_LIMIT,run};
});
