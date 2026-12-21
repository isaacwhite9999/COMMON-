(function (root, factory) {
  const api = factory(typeof module === 'object' && module.exports ? require('./canvas/engine.js') : root.CommonCanvas);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.CommonRelationship = api;
})(globalThis, function (csvEngine) {
  'use strict';
  const VERSION = 'common-relationship-v1';
  const MAX_ROWS = 2000;
  const numeric = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i;

  function utcDate(raw) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) return NaN;
    const time = Date.parse(raw);
    return Number.isFinite(time) && new Date(time).toISOString().slice(0,10) === raw ? time : NaN;
  }

  function utcInstant(raw) {
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(raw)) return NaN;
    const time = Date.parse(raw);
    const canonical = raw.length === 20 ? raw.replace('Z','.000Z') : raw;
    return Number.isFinite(time) && new Date(time).toISOString() === canonical ? time : NaN;
  }

  async function input(source, name) {
    const data = csvEngine.csv(source);
    if (data.rows.length > MAX_ROWS) throw Error('Relationship inputs are limited to 2,000 rows per source.');
    const headers = data.columns.map(value=>value.trim().toLowerCase().replace(/[ _-]/g,''));
    if (new Set(headers).size !== headers.length) throw Error('Use distinct relationship column names.');
    const dateIndex = ['observationdate','date'].map(key=>headers.indexOf(key)).find(index=>index>=0);
    const valueIndex = ['value','adjustedclose','adjclose','close'].map(key=>headers.indexOf(key)).find(index=>index>=0);
    const availableIndex = headers.indexOf('availableat');
    if (dateIndex === undefined || valueIndex === undefined) throw Error('Include Date or Observation Date and Value or Close.');
    const seen = new Set();
    let missing = 0;
    const rows = [];
    for (const row of data.rows) {
      const date = row[dateIndex].trim(), observation = utcDate(date);
      if (!Number.isFinite(observation) || seen.has(date)) throw Error('Use valid, unique ISO observation dates.');
      seen.add(date);
      const value = row[valueIndex].trim();
      const rawAvailability = row[availableIndex]?.trim();
      const availability = rawAvailability ? utcInstant(rawAvailability) : null;
      if (rawAvailability && (!Number.isFinite(availability) || availability < observation)) {
        throw Error('Available At must be a UTC timestamp on or after its observation date.');
      }
      if (!value) { missing++; continue; }
      if (!numeric.test(value) || !Number.isFinite(Number(value)) || Math.abs(Number(value))>1e30) {
        throw Error('Provide finite observations with absolute value up to 1e30.');
      }
      rows.push({date, observation, availability, value:Number(value)});
    }
    rows.sort((a,b)=>a.observation-b.observation);
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(source));
    const sha256 = Array.from(new Uint8Array(digest),byte=>byte.toString(16).padStart(2,'0')).join('');
    return {name:String(name).slice(0,200),sha256,missing,valueField:data.columns[valueIndex],rows};
  }

  const average = values=>values.reduce((sum,value)=>sum+value,0)/values.length;

  function fit(pairs) {
    const x = average(pairs.map(point=>point.x));
    const y = average(pairs.map(point=>point.y));
    let xx=0, yy=0, xy=0;
    for (const point of pairs) {
      const dx=point.x-x,dy=point.y-y;
      xx+=dx*dx;
      yy+=dy*dy;
      xy+=dx*dy;
    }
    if (!(xx>0) || !(yy>0)) throw Error('Regression needs variation in both series.');
    const slope=xy/xx, intercept=y-slope*x;
    if (!Number.isFinite(slope) || !Number.isFinite(intercept)) throw Error('Input scales exceed stable regression precision.');
    return {slope,intercept,mean:y,correlation:Math.max(-1,Math.min(1,(xy/Math.sqrt(xx))/Math.sqrt(yy)))};
  }

  function correlation(pairs) {
    try { return fit(pairs).correlation; } catch { return null; }
  }

  function monthIndex(row) {
    return Number(row.date.slice(0,4))*12+Number(row.date.slice(5,7))-1;
  }

  const transformations = ['level','month-change','year-growth'];

  function transform(rows, method) {
    if (!transformations.includes(method)) throw Error('Choose a supported input transformation.');
    if (method==='level') return rows;
    const months=new Map(rows.map(row=>[monthIndex(row),row]));
    if (months.size!==rows.length) throw Error('Monthly transformations require at most one numeric row per calendar month.');
    const distance=method==='year-growth'?12:1;
    return rows.flatMap(row=>{
      const previous=months.get(monthIndex(row)-distance);
      if (!previous || (method==='year-growth' && previous.value<=0)) return [];
      const value=method==='year-growth'?100*(row.value/previous.value-1):row.value-previous.value;
      if (!Number.isFinite(value) || Math.abs(value)>1e30) throw Error('Transformation exceeds the supported observation scale.');
      return [{...row,value,availability:row.availability===null||previous.availability===null?
        null:Math.max(row.availability,previous.availability)}];
    });
  }

  function aligned(x,y,lag,mode,calendar) {
    const period = row=>calendar==='month'?row.date.slice(0,7):row.date;
    const left = new Map(x.rows.map(row=>[period(row),row]));
    if(left.size!==x.rows.length || new Set(y.rows.map(period)).size!==y.rows.length){
      throw Error('Monthly alignment requires at most one numeric row per calendar month in each series.');
    }
    const dates = y.rows.filter(row=>left.has(period(row)));
    const pairs = [];
    let omitted = 0;
    for (let i=lag;i<dates.length;i++) {
      const outcome=dates[i], predictor=left.get(period(dates[i-lag]));
      // The decision is at midnight UTC on the outcome observation date.
      // An outcome already known then is not eligible for prediction.
      if (mode==='forecast' && (predictor.availability>outcome.observation || outcome.availability<=outcome.observation)) {
        omitted++;
        continue;
      }
      pairs.push({date:outcome.date,xDate:predictor.date,at:outcome.observation,
        xAvailable:predictor.availability,yAvailable:outcome.availability,x:predictor.value,y:outcome.value});
    }
    return {pairs,overlap:dates.length,omitted};
  }

  function analyze(x,y,options) {
    const {mode,lag,holdout,calendar='date',xTransform='level',yTransform='level'}=options;
    if (!['date','month'].includes(calendar) || !['descriptive','forecast'].includes(mode) || !Number.isInteger(lag) || lag<0 || lag>12 ||
        !Number.isInteger(holdout) || holdout<20 || holdout>50 || (mode==='forecast'&&lag===0)) {
      throw Error('Choose lag 0–12 and holdout 20–50%. Predictive mode requires a positive lag.');
    }
    if (x.sha256===y.sha256) throw Error('Choose distinct input series.');
    if (mode==='forecast' && [x,y].some(series=>series.rows.some(row=>row.availability===null))) {
      throw Error('Predictive tests require explicit Available At timestamps for both series. Use descriptive mode for undated publication history.');
    }
    const alignment=aligned({...x,rows:transform(x.rows,xTransform)},{...y,rows:transform(y.rows,yTransform)},lag,mode,calendar);
    const cut=Math.floor(alignment.pairs.length*(100-holdout)/100);
    const test=alignment.pairs.slice(cut);
    const split=test[0];
    if (!split) throw Error('Insufficient matched observations.');
    const candidates=alignment.pairs.slice(0,cut);
    const train=mode==='forecast'?candidates.filter(point=>point.yAvailable<=split.at):candidates;
    if (train.length<12 || test.length<5) throw Error('Use at least 12 eligible training pairs and five holdout pairs.');
    const model=fit(train);
    const predictions=test.map(point=>({...point,fitted:model.intercept+model.slope*point.x}));
    const rmse=Math.sqrt(average(predictions.map(point=>(point.y-point.fitted)**2)));
    const baselineRmse=Math.sqrt(average(test.map(point=>(point.y-model.mean)**2)));
    const midpoint=Math.floor(test.length/2);
    const changes=train.slice(1).map((point,i)=>({x:point.x-train[i].x,y:point.y-train[i].y}));
    return {
      version:VERSION,mode,lag,holdout,calendar,xTransform,yTransform,trainSize:train.length,testSize:test.length,split:split.date,
      trainFirst:train[0].date,trainLast:train.at(-1).date,testLast:test.at(-1).date,
      excludedTrain:candidates.length-train.length,overlap:alignment.overlap,excludedTiming:alignment.omitted,
      model,rmse,baselineRmse,holdoutCorrelation:correlation(test),
      diagnostics:{trainDifferenceCorrelation:correlation(changes),firstHalf:correlation(test.slice(0,midpoint)),
        secondHalf:correlation(test.slice(midpoint))},
      points:predictions.map(({date,xDate,xAvailable,yAvailable,x,y,fitted})=>({date,xDate,xAvailable,yAvailable,x,y,fitted})),
      sources:[x,y].map(({name,sha256,missing,valueField})=>({name,sha256,missing,valueField}))
    };
  }

  function canvasSource(run) {
    if (run?.version!==VERSION || !Array.isArray(run.points) || !run.points.length || run.points.length>MAX_ROWS ||
        run.points.some(point=>!Number.isFinite(utcDate(point.date)) || ![point.x,point.y,point.fitted].every(Number.isFinite))) {
      throw Error('This experiment cannot be opened in Canvas.');
    }
    return 'Date,Predictor,Observed,Fitted\n'+run.points.map(point=>[point.date,point.x,point.y,point.fitted].join(',')).join('\n')+'\n';
  }

  // Recalculate exported evidence from the held-out rows independently of the fitting path.
  function verify(report) {
    canvasSource(report);
    const model=report.model;
    if(![model?.intercept,model?.slope,model?.mean,report.rmse,report.baselineRmse].every(Number.isFinite)) {
      throw Error('The report does not contain valid fitted parameters and errors.');
    }
    if(!['forecast','descriptive'].includes(report.mode))throw Error('The report mode is invalid.');
    const close=(a,b)=>Math.abs(a-b)<=1e-10*Math.max(1,Math.abs(a),Math.abs(b));
    let residual=0,baseline=0,prior='';
    let predictions=true, ordered=true, releaseTimes=true;
    for(const point of report.points){
      const fitted=model.intercept+model.slope*point.x;
      predictions=predictions&&close(fitted,point.fitted);
      ordered=ordered&&point.date>prior&&Number.isFinite(utcDate(point.xDate));
      if(report.mode==='forecast'){
        const decision=utcDate(point.date);
        releaseTimes=releaseTimes&&[point.xAvailable,point.yAvailable].every(Number.isFinite)&&
          point.xDate<point.date&&point.xAvailable<=decision&&point.yAvailable>decision;
      }
      residual+=(point.y-fitted)**2;
      baseline+=(point.y-model.mean)**2;
      prior=point.date;
    }
    const n=report.points.length;
    const rmse=Math.sqrt(residual/n),baselineRmse=Math.sqrt(baseline/n);
    if(![rmse,baselineRmse].every(Number.isFinite))throw Error('The archived result exceeds supported precision.');
    return {
      rows:n,rmse,baselineRmse,
      predictions, ordered:ordered&&report.points[0].date===report.split&&prior===report.testLast&&n===report.testSize,
      errors:close(rmse,report.rmse)&&close(baselineRmse,report.baselineRmse),
      releaseTimes:report.mode==='forecast'?releaseTimes:null,
      beatsBaseline:rmse<baselineRmse&&!close(rmse,baselineRmse)
    };
  }

  return {VERSION,input,analyze,canvasSource,correlation,transform,verify};
});
