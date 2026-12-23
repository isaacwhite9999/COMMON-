/* Evidence-first public ownership disclosures. All source text is inert. */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.CommonOwnership = api;
})(globalThis, function () {
  'use strict';

  const CODES = Object.freeze({
    A:'Award or grant', D:'Disposition to issuer', F:'Tax or exercise-price payment',
    G:'Gift', M:'Derivative exercise or conversion', P:'Open-market or private purchase',
    S:'Open-market or private sale', J:'Other transaction',
  });

  function decimal(value) {
    if (typeof value !== 'string' || !/^[0-9]{1,24}(?:\.[0-9]{1,16})?$/.test(value)) return '—';
    const [integer, fraction] = value.split('.');
    return integer.replace(/\B(?=(\d{3})+(?!\d))/g, ',') + (fraction ? '.'+fraction : '');
  }

  function safeSource(value) {
    try {
      const url = new URL(value);
      return url.origin === 'https://www.sec.gov' && !url.username && !url.password &&
        (/^\/Archives\/edgar\/data\/[0-9]{1,10}\/[0-9]{18}\/[0-9A-Za-z._-]+$/.test(url.pathname) ||
        url.pathname === '/edgar/browse/') ? url.href : null;
    } catch { return null; }
  }

  function node(tag, content, className) {
    const target = document.createElement(tag);
    if (content != null) target.textContent = content;
    if (className) target.className = className;
    return target;
  }

  function source(label, value) {
    const href = safeSource(value);
    if (!href) return node('span', 'Source unavailable');
    const link = node('a', label, 'btn btn-muted small');
    link.href = href;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    return link;
  }

  function table(columns, rows, label) {
    const scroll = node('div', null, 'table-scroll');
    const tab = node('table', null, 'table');
    scroll.tabIndex = 0;
    scroll.setAttribute('role','region');
    scroll.setAttribute('aria-label',label);
    scroll.append(tab);
    const head = node('tr');
    for (const column of columns) {
      const title = node('th', column);
      title.scope = 'col';
      head.append(title);
    }
    tab.createTHead().append(head);
    const body = tab.createTBody();
    for (const row of rows) {
      const entry = body.insertRow();
      for (const item of row) {
        const cell = entry.insertCell();
        if (typeof item === 'object' && item !== null) cell.append(item);
        else cell.textContent = item ?? '—';
      }
    }
    return scroll;
  }

  function shortDate(value) {
    return typeof value === 'string' && value ? value.slice(0,10) : 'Not reported';
  }

  function fileAvailability(filing) {
    const accepted = filing.accepted_at;
    return typeof accepted === 'string' && accepted ? accepted : 'Acceptance time unavailable';
  }

  function receipt(filing) {
    return node('p',
      'Period '+shortDate(filing.period_of_report || filing.report_date)+
      ' · Filed '+shortDate(filing.filing_date)+' · Accepted '+fileAvailability(filing),
      'source-line');
  }

  function mount(target, {load, company, onLoaded} = {}) {
    if (!target || typeof load !== 'function') return;
    const panel = node('section', null, 'surface');
    const heading = node('div', null, 'surface-header');
    heading.append(node('h2','Ownership disclosures'));
    const body = node('div', null, 'surface-inner');
    const controls = node('div', null, 'row');
    const request = node('button','Load ownership disclosures','btn btn-primary');
    request.type = 'button';
    controls.append(request);
    const status = node('p','Retrieve recent public SEC reports for this issuer.','data-note');
    status.setAttribute('role','status');
    const output = node('div');
    body.append(controls,status,output);
    panel.append(heading,body);
    target.replaceChildren(panel);

    let data, requestId = 0;
    const filter = node('select', null, 'input');
    const owners = node('select', null, 'input');
    const selection = [
      ['','All transactions'], ['P','Purchases (P)'], ['S','Sales (S)'],
      ['A','Awards (A)'], ['M','Exercises and conversions (M)'],
      ['F','Tax and exercise-price payments (F)'],
    ];
    filter.append(...selection.map(([value,label])=>new Option(label,value)));

    function render() {
      output.replaceChildren();
      if (!data || !['ok','partial'].includes(data.status)) return;
      const blocks = new Map();
      for (const edge of data.relationships || []) {
        if (edge.type !== 'reported_insider_for' || blocks.has(edge.from_cik)) continue;
        blocks.set(edge.from_cik,edge);
      }
      const owner = owners.value;
      owners.replaceChildren(new Option('All reporting owners',''), ...[...blocks.values()]
        .map(edge=>new Option(edge.from_name+' · CIK '+edge.from_cik,edge.from_cik)));
      if (blocks.has(owner)) owners.value = owner;
      const tools = node('div', null, 'row');
      const filterLabel = node('label','Transaction code','field');
      const ownerLabel = node('label','Reporting owner','field');
      filterLabel.append(filter);
      ownerLabel.append(owners);
      tools.append(filterLabel, ownerLabel);
      output.append(tools);

      if (blocks.size) {
        const graph = node('section', null, 'surface-inner');
        graph.append(node('h3','Reported relationship map'),
          node('p','Choose a reporting owner to inspect the filings connecting them with '+(data.issuer_name || company?.name || 'this issuer')+'.','data-note'));
        const list = node('ul');
        for (const edge of blocks.values()) {
          const item = node('li');
          const button = node('button',edge.from_name,'btn btn-muted small');
          button.type = 'button';
          button.setAttribute('aria-pressed',String(owner===edge.from_cik));
          button.onclick = () => { owners.value = owner===edge.from_cik ? '' : edge.from_cik; render(); owners.focus(); };
          item.append(button,document.createTextNode(' · '+(edge.roles?.join(', ') || 'Reporting owner')+
            ' · As reported '+shortDate(edge.effective_date)+' '),source('SEC evidence',edge.source_url));
          list.append(item);
        }
        graph.append(list);
        output.append(graph);
      }

      const heading = node('h3','Form 4 insider transaction reports');
      output.append(heading);
      const visible = (data.reports || []).filter(report=>!owner || report.reporting_owners.some(person=>person.cik===owner));
      if (!visible.length) output.append(node('p','No matching Form 4 documents were available in this SEC window.','data-note'));
      for (const report of visible) {
        const details = node('details',null,'surface-inner');
        const parties = report.reporting_owners.map(person=>person.name);
        const reportLabel = report.form+' · '+(parties.join(', ') || 'Reporting owner unavailable')+' · '+shortDate(report.filing_date);
        details.append(node('summary',reportLabel),receipt(report),source('Open SEC filing',report.url));
        if (report.amendment || report.form.endsWith('/A')) {
          details.append(node('p','Amendment. Review alongside the original disclosure before comparing transactions.','data-note'));
        }
        if (report.reporting_owners.length > 1) {
          details.append(node('p','Joint filing. Transaction rows cannot be assigned to individual reporting owners.','data-note'));
        }
        const rows = report.transactions.filter(row=>!filter.value || row.code===filter.value);
        if (rows.length) details.append(table([
          'Transaction date','Security','Type','Code','Direction','Quantity','Reported price','Shares following','Ownership',
        ],rows.map(row=>[
          row.transaction_date,row.security_title+(row.has_footnotes ? ' *' : ''),row.security_type,
          row.code ? row.code+' · '+(CODES[row.code] || 'See source') : '—',
          row.direction==='A' ? 'Acquired' : row.direction==='D' ? 'Disposed' : '—',
          decimal(row.shares),decimal(row.price_per_share),decimal(row.shares_following),
          row.ownership_type==='D' ? 'Direct' : row.ownership_type==='I' ? 'Indirect' : '—',
        ]), 'Reported transactions from '+report.accession));
        else details.append(node('p','No matching transaction rows were readable from this filing.','data-note'));
        if (rows.some(row=>row.has_footnotes)) details.append(node('p','* See the underlying filing for transaction footnotes.','data-note'));
        if (report.transactions_truncated || report.unreadable_transactions) details.append(node('p',
          'Some rows are beyond the display limit or could not be normalized. The full filing remains available.','data-note'));
        output.append(details);
      }

      if (data.related_filings?.length) {
        output.append(node('h3','Related ownership and proxy filings'),
          table(['Form','Filed','Accepted','Primary disclosure'],data.related_filings.map(row=>[
            row.form,shortDate(row.filing_date),fileAvailability(row),source('SEC filing',row.url),
          ]),'Related public SEC disclosures'));
      }
      const limits = node('details',null,'surface-inner');
      limits.append(node('summary','Coverage and interpretation'));
      const list = node('ul');
      for (const value of data.limitations || []) list.append(node('li',value));
      limits.append(list);
      output.append(limits);
    }

    filter.onchange = () => { render(); filter.focus(); };
    owners.onchange = () => { render(); owners.focus(); };
    request.onclick = async () => {
      const attempt = ++requestId;
      request.disabled = true;
      status.textContent = 'Retrieving recent SEC ownership reports…';
      try {
        const response = await load();
        if (attempt!==requestId || !target.isConnected) return;
        data = response;
        if (response.status==='not_configured') status.textContent = 'This deployment needs a configured SEC contact before requesting archive files.';
        else if (response.status==='unavailable') status.textContent = 'SEC ownership disclosures are temporarily unavailable.';
        else {
          const coverage = data.coverage || {};
          status.textContent = 'Loaded '+(coverage.loaded || 0)+' of '+(coverage.attempted || 0)+' selected Form 4 reports'+
            (coverage.failed?' · Some SEC documents were unavailable.':'.');
        }
        if (!['ok','partial'].includes(response.status)) {
          output.replaceChildren(source('Browse ownership filings on SEC EDGAR',response.source_url));
        } else {
          render();
          onLoaded?.(response);
        }
      } catch {
        if (attempt===requestId) status.textContent = 'Could not load ownership disclosures. Sign in if required, then retry.';
      } finally {
        if (attempt===requestId) request.disabled = false;
      }
    };
    return () => { requestId++; panel.remove(); };
  }

  return { mount, decimal, safeSource };
});
