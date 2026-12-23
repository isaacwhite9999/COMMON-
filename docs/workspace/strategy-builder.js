(() => {
 'use strict';
 const indicators=[['','Disabled'],['return','Trailing return'],['sma-spread','Price vs. SMA'],['drawdown','Drawdown from trailing high']];
 function render(files,select,number,field,save){
  const groups=['entry','exit'].map(name=>{
   const label=name==='entry'?'Entry':'Exit';
   const conditions=[0,1].map(slot=>{
    const key=name+slot;
    return '<fieldset><legend>'+label+' condition '+(slot+1)+'</legend>'+
     select(key+'Indicator',label+' indicator '+(slot+1),indicators,name==='entry'&&slot===0?'return':'')+
     select(key+'Operator','Comparison',[['above','Above'],['below','Below']],name==='entry'?'above':'below')+
     number(key+'Period','Lookback closes',5,2,200,1)+number(key+'Threshold','Threshold (%)',0,-100,1000)+'</fieldset>';
   }).join('');
   return select(name+'Match','Combine '+name+' conditions',[['all','All'],['any','Any']],name==='entry'?'all':'any')+conditions;
  }).join('');
  return '<div id="strategy-builder" hidden><h3>Custom rules</h3>'+
   '<p class="muted">Signals use observed closes. A selected file or imported specification overrides the builder fields. Zero disables an optional limit.</p>'+
   select('ruleFile','Saved strategy specification',[['','Use builder fields'],...files.filter(isSpec).map(file=>[file.id,file.path])],'')+
   '<label>Import strategy specification JSON<input name="ruleUpload" type="file" accept=".json,application/json"></label>'+
   '<div class="grid">'+groups+
   number('trailingStop','Trailing stop (%)',0,0,99)+number('participation','Previous-close volume cap (%)',0,0,100)+
   number('impactBps','Additional impact (bps per side)',0,0,500)+'</div>'+field('specName','Specification file name','daily-rules')+save+'</div>';
 }
 const isSpec=file=>/^strategies\/[^/]+\.json$/.test(file.path);
 async function read(files,d){
  const selected=files.find(file=>file.id===d.ruleFile&&isSpec(file));
  if(d.ruleFile&&!selected)throw Error('The strategy file is unavailable.');
  if(d.ruleUpload?.size>24000)throw Error('Use a strategy specification under 24 KB.');
  if(selected&&d.ruleUpload?.size)throw Error('Select one saved specification or one upload.');
  if(selected||d.ruleUpload?.size){
   let spec;
   try{spec=JSON.parse(selected?selected.content:await d.ruleUpload.text());}
   catch{throw Error('The strategy file does not contain valid JSON.');}
   return CommonStrategy.specification(spec);
  }
  const group=name=>({match:d[name+'Match'],conditions:[0,1].flatMap(slot=>{
   const key=name+slot,indicator=d[key+'Indicator'];
   return indicator?[{indicator,operator:d[key+'Operator'],period:Number(d[key+'Period']),threshold:Number(d[key+'Threshold'])/100}]:[];
  })});
  return CommonStrategy.specification({version:1,entry:group('entry'),exit:group('exit'),
   trailingStop:Number(d.trailingStop)/100,participation:Number(d.participation)/100,impactBps:Number(d.impactBps)});
 }
 window.CommonStrategyBuilder=Object.freeze({render,read});
})();
