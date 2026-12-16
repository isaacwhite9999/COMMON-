(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./engine.js'));
  else root.CommonCanvasApplication = factory(root.CommonCanvas);
})(globalThis, function (charts) {
  'use strict';
  const MAX_SPEC_BYTES = 8_000;
  const MAX_ROWS = 4_000;
  const NUMERIC = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i;
  const identifier = /^[A-Za-z][A-Za-z0-9 _-]{0,59}$/;

  function object(value, keys) {
    if (!value || typeof value !== 'object' || Array.isArray(value) ||
      Object.keys(value).some(key => !keys.includes(key))) throw Error('Unsupported application specification fields.');
  }
  function boundedArray(value, min, max) {
    if (!Array.isArray(value) || value.length < min || value.length > max) throw Error('Application structure exceeds its limits.');
    return value;
  }
  function numeric(raw) {
    const value = String(raw).trim();
    if (!NUMERIC.test(value) || !Number.isFinite(Number(value))) throw Error('A calculation requires finite numeric source values.');
    return Number(value);
  }

  function validate(spec, sourceColumns) {
    object(spec, ['version','title','inputs','calculations','filter','panels']);
    if (spec.version !== 1 || typeof spec.title !== 'string' || !spec.title.trim() ||
        spec.title.length > 120 || new TextEncoder().encode(JSON.stringify(spec)).length > MAX_SPEC_BYTES) {
      throw Error('Use a bounded version 1 application specification and a title.');
    }
    const columns = sourceColumns.slice();
    const names = new Set();
    const inputs = boundedArray(spec.inputs, 0, 3);
    for (const input of inputs) {
      object(input, ['name','min','max','initial','step']);
      if (typeof input.name !== 'string' || !identifier.test(input.name) || names.has(input.name) ||
          ![input.min,input.max,input.initial,input.step].every(Number.isFinite) ||
          input.max <= input.min || input.initial < input.min || input.initial > input.max ||
          input.step <= 0 || input.step > input.max - input.min) throw Error('Invalid application input range or name.');
      names.add(input.name);
    }
    const calculations = boundedArray(spec.calculations, 0, 4);
    for (const calc of calculations) {
      object(calc, ['name','op','field','input','constant','window','order']);
      if (typeof calc.name !== 'string' || !identifier.test(calc.name) ||
          columns.includes(calc.name) || !columns.includes(calc.field)) throw Error('Map calculations to known, distinct fields.');
      if (calc.op === 'rollingMean') {
        if (!Number.isInteger(calc.window) || calc.window < 2 || calc.window > 120 ||
          !columns.includes(calc.order) || Object.hasOwn(calc,'input') || Object.hasOwn(calc,'constant')) {
          throw Error('Rolling mean requires a trailing window from 2 to 120 and an order column.');
        }
      } else if (!['add','subtract','multiply','divide'].includes(calc.op) ||
          Object.hasOwn(calc,'window') || Object.hasOwn(calc,'order') ||
          Number(Object.hasOwn(calc,'input')) + Number(Object.hasOwn(calc,'constant')) !== 1 ||
          (Object.hasOwn(calc,'input') ? !names.has(calc.input) : !Number.isFinite(calc.constant))) {
        throw Error('Calculations require a supported operation and one numeric operand.');
      }
      columns.push(calc.name);
    }
    if (Object.hasOwn(spec, 'filter')) {
      object(spec.filter, ['field','input','op']);
      if (!columns.includes(spec.filter.field) || !names.has(spec.filter.input) ||
          !['gte','lte'].includes(spec.filter.op)) throw Error('Invalid linked filter.');
    }
    const panels = boundedArray(spec.panels, 1, 4).map(panel => {
      if (panel?.kind === 'chart') {
        object(panel, ['kind','spec']);
        if (Object.hasOwn(panel.spec || {}, 'availability')) throw Error('Filter source availability in Canvas before building a separate application dataset.');
        return {kind:'chart', spec: charts.validate(panel.spec, columns)};
      }
      object(panel, ['kind','columns','title']);
      if (panel.kind !== 'table' || typeof panel.title !== 'string' || !panel.title.trim() ||
        panel.title.length > 120 || boundedArray(panel.columns, 1, 8).some(name => !columns.includes(name)) ||
        new Set(panel.columns).size !== panel.columns.length) throw Error('Invalid table panel or field mapping.');
      return panel;
    });
    return { spec: {...spec, title: spec.title.trim(), panels}, columns };
  }

  const arithmetic = {
    add: (x,y) => x+y, subtract: (x,y) => x-y, multiply: (x,y) => x*y, divide: (x,y) => x/y
  };

  function evaluate(spec, data, supplied = {}) {
    if (data.rows.length > MAX_ROWS) throw Error('Applications support up to 4,000 source rows. Filter the source explicitly.');
    const plan = validate(spec, data.columns);
    object(supplied,spec.inputs.map(input => input.name));
    const inputs = new Map(spec.inputs.map(input => {
      const value = Object.hasOwn(supplied,input.name) ? supplied[input.name] : input.initial;
      if (!Number.isFinite(value) || value < input.min || value > input.max) throw Error('Input is outside its declared bounds.');
      return [input.name,value];
    }));
    const columns = data.columns.slice();
    let rows = data.rows.map(row => row.slice());
    for (const calc of spec.calculations) {
      const field = columns.indexOf(calc.field);
      if (calc.op === 'rollingMean') {
        const order = columns.indexOf(calc.order);
        let previous = -Infinity, sum = 0;
        const history = [];
        for (const row of rows) {
          const raw = row[order].trim();
          const iso = /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z)?$/.test(raw);
          let time = NUMERIC.test(raw) ? numeric(raw) : NaN;
          if (iso) {
            const instant = new Date(raw);
            const normalized = raw.length === 10 ? raw+'T00:00:00.000Z' :
              raw.length === 20 ? raw.replace('Z','.000Z') : raw;
            if (Number.isFinite(instant.valueOf()) && instant.toISOString() === normalized) time=instant.valueOf();
          }
          if (!Number.isFinite(time) || time <= previous) throw Error('Rolling input must be strictly ordered by unique time or sequence.');
          previous = time;
          history.push(numeric(row[field]));
          sum += history.at(-1);
          if (history.length > calc.window) sum -= history.shift();
          const result = sum / history.length;
          if (!Number.isFinite(result)) throw Error('Calculation generated a nonfinite value.');
          row.push(String(result));
        }
      } else {
        const operand = Object.hasOwn(calc,'input') ? inputs.get(calc.input) : calc.constant;
        for (const row of rows) {
          const value = arithmetic[calc.op](numeric(row[field]),operand);
          if (!Number.isFinite(value)) throw Error('Calculation generated a nonfinite value.');
          row.push(String(value));
        }
      }
      columns.push(calc.name);
    }
    if (spec.filter) {
      const index = columns.indexOf(spec.filter.field);
      const value = inputs.get(spec.filter.input);
      rows = rows.filter(row => spec.filter.op === 'gte' ? numeric(row[index]) >= value : numeric(row[index]) <= value);
    }
    const panels = plan.spec.panels.map(panel => {
      if (panel.kind === 'chart') {
        if (!rows.length) return {kind:'empty', title:panel.spec.title};
        return {kind:'chart', ...charts.compile(panel.spec,{columns,rows})};
      }
      const indices = panel.columns.map(column => columns.indexOf(column));
      return {kind:'table', title:panel.title, columns:panel.columns,
        rows:rows.slice(0,20).map(row => indices.map(index => row[index].slice(0,200)))};
    });
    return { count:rows.length, sourceCount:data.rows.length, spec:plan.spec, panels,
      values:Object.fromEntries(inputs) };
  }

  function template(name, x, y) {
    const chart = (title,field) => ({kind:'chart',spec:{version:1,chart:'line',title,x,y:field}});
    const table = columns => ({kind:'table',title:'Result rows',columns:[...new Set(columns)]});
    if (name === 'scenario') {
      return {version:1,title:'Hypothetical level scenario',inputs:[{name:'Multiplier',min:0.1,max:3,initial:1,step:0.05}],
        calculations:[{name:'Scenario value',op:'multiply',field:y,input:'Multiplier'}],
        panels:[chart('Source series',y),chart('Hypothetical scenario','Scenario value'),table([x,y,'Scenario value'])]};
    }
    return {version:1,title:'Trailing mean comparison',inputs:[],
      calculations:[{name:'Trailing mean',op:'rollingMean',field:y,order:x,window:5}],
      panels:[chart('Source series',y),chart('Trailing mean, 5 rows','Trailing mean'),table([x,y,'Trailing mean'])]};
  }

  return { MAX_SPEC_BYTES, validate, evaluate, template };
});
