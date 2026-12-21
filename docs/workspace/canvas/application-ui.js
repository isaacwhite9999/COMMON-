/* A single evaluated dataset drives every panel of an application. */
(() => {
  'use strict';
  const key = 'common-canvas-applications-v1';
  const get = id => document.getElementById(id);
  const element = (tag, text) => {
    const node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    return node;
  };
  const button = (label, action) => {
    const node = element('button', label);
    node.type = 'button';
    node.onclick = action;
    return node;
  };

  function mount({ evaluate, draw, release }) {
    const editor = get('application-spec');
    const result = get('application-panels');
    const inputs = get('application-inputs');
    const state = get('application-status');
    const revisions = get('application-revisions');
    let source, current, chosen, busy = false;
    const report = text => { state.textContent = text; };

    function clear() {
      for (const plot of result.querySelectorAll('[data-chart-panel]')) release(plot);
      result.replaceChildren();
    }
    function reset(next) {
      source = next;
      current = chosen = null;
      clear();
      inputs.replaceChildren();
      for (const select of [get('application-x'),get('application-y')]) {
        select.replaceChildren(new Option('Choose a column',''),...(source?.columns || []).map(name => new Option(name)));
      }
      report(source ? 'Source ready. Choose a template or supply an application specification.' : 'Load a data source first.');
    }
    function read() {
      const data = JSON.parse(localStorage.getItem(key) || '[]');
      if (!Array.isArray(data)) throw Error('Application history could not be read.');
      return data;
    }
    async function run(task) {
      if (busy) return;
      busy = true;
      try { await task(); }
      catch (error) { report(error.message); }
      finally { busy = false; }
    }
    async function render(spec, values) {
      if (!source) throw Error('Load a data source first.');
      const input = source;
      const applied = await evaluate(spec, values);
      if (input !== source) return;
      clear();
      current = null;
      for (const panel of applied.panels) {
        if (input !== source) return;
        const region = element('section');
        region.className = 'panel application-panel';
        result.append(region);
        if (panel.kind === 'chart') {
          region.dataset.chartPanel = '';
          region.setAttribute('aria-label',panel.spec.title);
          await draw(region,panel);
          if (input !== source) {
            release(region);
            return;
          }
        } else {
          region.append(element('h3',panel.title));
          if (panel.kind === 'empty') { region.append(element('p','No matching observations.')); continue; }
          const wrap = element('div');
          wrap.className = 'tablewrap';
          const table = element('table');
          const row = table.createTHead().insertRow();
          panel.columns.forEach(name => {
            const heading = element('th',name);
            heading.scope = 'col';
            row.append(heading);
          });
          const body = table.createTBody();
          for (const cells of panel.rows) {
            const dataRow = body.insertRow();
            for (const cell of cells) dataRow.insertCell().textContent = cell;
          }
          wrap.append(table);
          region.append(wrap,element('p','Showing up to 20 rows.'));
        }
      }
      current = {spec:applied.spec,values:applied.values,digest:source.digest};
      editor.value = JSON.stringify(applied.spec,null,2);
      inputs.replaceChildren();
      for (const setting of applied.spec.inputs) {
        const control = element('input');
        const caption = element('label',setting.name);
        control.type = 'range';
        control.name = setting.name;
        control.setAttribute('aria-label',setting.name);
        control.min = setting.min;
        control.max = setting.max;
        control.step = setting.step;
        control.value = applied.values[setting.name];
        const value = element('output', control.value);
        control.oninput = () => { value.value = control.value; };
        caption.append(control,value);
        inputs.append(caption);
      }
      if (applied.spec.inputs.length) inputs.append(button('Apply inputs', () => void run(() => render(applied.spec,
        Object.fromEntries(Array.from(inputs.querySelectorAll('input'), input => [input.name,input.valueAsNumber]))))));
      report(applied.count + ' of ' + applied.sourceCount + ' source rows used across all panels.');
    }

    function list() {
      revisions.replaceChildren();
      for (const item of read()) {
        const outer = element('div');
        const select = element('select');
        select.setAttribute('aria-label','Application revisions for ' + item.title);
        item.revisions.forEach((revision,index) => select.add(new Option(new Date(revision.at).toLocaleString(),index)));
        outer.append(element('strong',item.title),select,button('Open application revision', () => void run(async () => {
          const revision = item.revisions[Number(select.value)];
          if (source?.digest !== revision.digest) throw Error('Load the matching source CSV before opening this application.');
          await render(revision.spec,revision.values);
          if (current) chosen = item.id;
        })));
        revisions.append(outer);
      }
    }
    function save(copy) {
      if (!current) throw Error('Render an application before saving.');
      const items = read();
      let item = !copy && items.find(entry => entry.id === chosen);
      if (!item) {
        if (items.length >= 20) throw Error('This browser holds up to 20 analytical applications.');
        item = {id:crypto.randomUUID(),title:current.spec.title+(copy?' (copy)':''),revisions:[]};
        items.unshift(item);
      }
      item.revisions = [{...current,at:new Date().toISOString()},...item.revisions].slice(0,10);
      localStorage.setItem(key,JSON.stringify(items));
      chosen = item.id;
      list();
      report(copy ? 'Application duplicated on this device.' : 'Application revision saved on this device.');
    }
    get('application-template').onsubmit = event => {
      event.preventDefault();
      void run(async () => {
        if (!source) throw Error('Load a data source first.');
        const values = new FormData(event.target);
        chosen = null;
        await render(CommonCanvasApplication.template(values.get('template'),values.get('x'),values.get('y')));
      });
    };
    get('application-render').onclick = () => void run(async () => {
      if (new TextEncoder().encode(editor.value).length > CommonCanvasApplication.MAX_SPEC_BYTES) {
        throw Error('Application specifications are limited to 8 KB.');
      }
      const item = JSON.parse(editor.value);
      if (Object.hasOwn(item || {},'digest')) {
        if (item.digest !== source?.digest) throw Error('Load the matching source CSV before opening this application.');
        await render(item.spec,item.values);
      } else {
        await render(item);
      }
    });
    get('application-save').onclick = () => void run(async () => save(false));
    get('application-copy').onclick = () => void run(async () => save(true));
    get('application-export').onclick = () => void run(async () => {
      if (!current) throw Error('Render an application before exporting.');
      const url=URL.createObjectURL(new Blob([JSON.stringify(current,null,2)],{type:'application/json'}));
      const link = element('a');
      link.href = url;
      link.download = 'common-canvas-application.json';
      link.click();
      setTimeout(() => URL.revokeObjectURL(url),1000);
    });
    try { list(); } catch (error) { report(error.message); }
    return {reset,open: spec=>run(()=>render(spec))};
  }

  window.CommonCanvasApplicationUI = Object.freeze({mount});
})();
