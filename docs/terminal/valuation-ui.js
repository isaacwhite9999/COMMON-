(() => {
  'use strict';
  const model = window.CommonCorporateValuation;
  const money = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const dollars = value => Number.isFinite(value) ? '$' + money.format(value) : 'Unavailable';
  const percent = value => Number.isFinite(value) ? money.format(value) + '%' : 'Unavailable';
  const multiple = value => Number.isFinite(value) ? money.format(value) + '×' : 'Unavailable';
  const billion = value => Number.isFinite(value) ? dollars(value / model.BILLION) : 'Unavailable';

  function node(tag, text, className) {
    const element = document.createElement(tag);
    if (text != null) element.textContent = text;
    if (className) element.className = className;
    return element;
  }

  function note(text) { return node('p', text, 'data-note'); }

  function table(caption, headings, rows) {
    const scroller = node('div', null, 'table-scroll');
    scroller.tabIndex = 0;
    scroller.setAttribute('role', 'region');
    scroller.setAttribute('aria-label', caption);
    const grid = node('table', null, 'table');
    grid.append(node('caption', caption, 'data-note'));
    const entry = (tag, value) => {
      const cell = node(tag);
      if (value instanceof Node) cell.append(value);
      else cell.textContent = value ?? 'Unavailable';
      return cell;
    };
    const header = node('thead');
    const head = node('tr');
    for (const name of headings) {
      const cell = entry('th', name);
      cell.scope = 'col';
      head.append(cell);
    }
    header.append(head);
    const body = node('tbody');
    for (const row of rows) {
      const line = node('tr');
      const first = entry('th', row[0]);
      first.scope = 'row';
      line.append(first, ...row.slice(1).map(value => entry('td', value)));
      body.append(line);
    }
    grid.append(header, body);
    scroller.append(grid);
    return scroller;
  }

  function field(label, name, value, limits = {}, hint) {
    const entry = node('label', null, 'field');
    const input = node('input', null, 'input');
    input.type = 'number';
    input.inputMode = 'decimal';
    input.step = 'any';
    input.name = name;
    input.value = value ?? '';
    if (limits.min !== undefined) input.min = String(limits.min);
    if (limits.max !== undefined) input.max = String(limits.max);
    entry.append(node('span', label), input);
    if (hint) entry.append(node('small', hint, 'data-note'));
    return entry;
  }

  function selection(label, name, options) {
    const entry = node('label', null, 'field');
    const select = node('select', null, 'select');
    select.name = name;
    for (const [value, title] of options) {
      const choice = node('option', title);
      choice.value = value;
      select.append(choice);
    }
    entry.append(node('span', label), select);
    return { entry, select };
  }

  function group(title, controls) {
    const group = node('div');
    const grid = node('div', null, 'grid form-grid');
    grid.append(...controls);
    group.append(node('h4', title), grid);
    return group;
  }

  function button(label, action, kind = 'button') {
    const control = node('button', label, 'btn');
    control.type = kind;
    if (action) control.addEventListener('click', action);
    return control;
  }

  function factLink(fact) {
    const anchor = node('a', fact.form + ' · ' + fact.filed);
    anchor.href = fact.url;
    anchor.target = '_blank';
    anchor.rel = 'noopener noreferrer';
    return anchor;
  }

  function reportDownload(report) {
    const file = new Blob([JSON.stringify(report, null, 2) + '\n'], { type: 'application/json' });
    const url = URL.createObjectURL(file);
    const a = node('a');
    a.href = url;
    a.download = 'common-valuation-' + (report.company.cik || 'scenario') + '.json';
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  }

  function renderHistory(container, statement) {
    if (!statement || !Object.keys(statement.values).length) {
      container.replaceChildren(note('No comparable USD annual facts are available for this selection. You can enter a standalone valuation scenario.'));
      return;
    }
    const m = statement.metrics;
    const details = node('details');
    details.append(node('summary', 'Reported facts and SEC filing references'));
    details.append(table('Reported annual facts', ['Reported item', 'Value', 'SEC filing'], Object.entries(statement.values).map(([key, fact]) => [
      model.fields[key][0],
      fact.unit === 'shares' ? money.format(fact.value / model.BILLION) + ' billion shares' : billion(fact.value) + ' billion',
      factLink(fact),
    ])));
    container.replaceChildren(table('Historical diagnostics, fiscal year ended ' + statement.periodEnd, ['Metric', 'Value'], [
      ['Revenue growth versus prior fiscal year' + (statement.referenceGrowthPeriod ? ' (' + statement.referenceGrowthPeriod + ')' : ''), percent(m.revenueGrowth == null ? null : m.revenueGrowth * 100)],
      ['Operating margin', percent(m.operatingMargin == null ? null : m.operatingMargin * 100)],
      ['Net margin', percent(m.netMargin == null ? null : m.netMargin * 100)],
      ['Current ratio', multiple(m.currentRatio)],
      ['Total liabilities / assets', percent(m.liabilitiesToAssets == null ? null : m.liabilitiesToAssets * 100)],
      ['Operating cash flow / net income', multiple(m.cashConversion)],
      ['Operating cash flow less capex (USD bn)', billion(m.cashAfterCapex)],
      ['Reported debt less cash (USD bn)', billion(m.netDebt)],
    ]), note('Same-period ratios and cash/debt differences require matching filing accessions. Operating cash flow less capex is a reported cash-flow proxy. Build enterprise free cash flow separately.'), details);
  }

  function renderResult(container, report) {
    const result = report.base;
    const record = report.marketBridge;
    const recordItems = record ? [
      ['Reference-price × entered shares (USD bn)', dollars(record.impliedEquityValue)],
      ['Reference-price-implied EV (USD bn)', dollars(record.impliedEnterpriseValue)],
    ] : [];
    const modelOverview = table('Base valuation results', ['Calculated scenario measure', 'Value'], [
      ['Blended after-tax WACC', percent(report.funding.waccPct)],
      ['Base annual unlevered FCF (USD bn)', dollars(report.cash.baseUfcf)],
      ['Present value of explicit cash flows (USD bn)', dollars(result.pvFiveYears)],
      ['Present value of terminal cash flows (USD bn)', dollars(result.pvTerminal)],
      ['Enterprise value (USD bn)', dollars(result.enterpriseValue)],
      ['Equity value after net debt (USD bn)', dollars(result.equityValue)],
      ['Modeled equity value per share', dollars(result.intrinsicPerShare)],
      ['Terminal value share of EV', percent(result.terminalWeight == null ? null : result.terminalWeight * 100)],
      ...recordItems,
    ]);
    const cases = table('Scenarios varying annual growth in years 1–5', ['Scenario', 'Growth', 'Enterprise value (USD bn)', 'Equity value (USD bn)', 'Equity per share'],
      report.scenarios.map(x => [x.name, percent(x.growthPct), dollars(x.enterpriseValue), dollars(x.equityValue), dollars(x.perShare)]));
    const flows = table('Five-year projected cash flows', ['Year', 'Unlevered FCF (USD bn)', 'Present value (USD bn)'],
      result.projections.map(({ year, fcf, pv }) => [year, dollars(fcf), dollars(pv)]));
    const sensitivity = table('WACC and terminal growth sensitivity, equity per share',
      ['WACC / terminal growth', ...result.matrix.slice(0, 3).map(x => percent(x.terminalPct))],
      [0, 3, 6].map(index => [percent(result.matrix[index].waccPct), ...result.matrix.slice(index, index + 3).map(x => dollars(x.perShare))]));
    const caveats = node('ul', null, 'data-note');
    caveats.append(...report.limitations.map(item => node('li', item)));
    const reverse = report.reverse;
    const reverseNote = !reverse ? note('Enter a reference share price to solve for the implied five-year growth assumption.') :
      reverse.status === 'solved' ? note('Reverse DCF: ' + percent(reverse.impliedGrowthPct) + ' implied annual growth at a user-entered reference price of ' + dollars(reverse.referencePrice) + '.') :
        note('The reference price is outside the range that the supported growth assumptions can explain with the other inputs held fixed.');
    container.replaceChildren(modelOverview, reverseNote, cases, flows, sensitivity, caveats, button('Export valuation JSON', () => reportDownload(report)));
  }

  function mount(container, { company = {}, statements = [], asOf = null, onResult } = {}) {
    let historical;
    try { historical = model.history(statements, asOf); }
    catch (error) { historical = []; container.replaceChildren(note(error.message)); }
    const retained = [...container.childNodes].filter(item => item.nodeType === 1 && item.classList.contains('data-note'));
    const title = node('h3', 'Statement-based valuation');
    const issuer = {
      cik: /^(?:\d{1,10})$/.test(String(company.cik ?? '')) ? String(company.cik) : null,
      name: typeof company.name === 'string' ? company.name.slice(0, 200) : typeof company.company_name === 'string' ? company.company_name.slice(0, 200) : null,
    };
    const fiscal = selection('Historical year for diagnostics and input references', 'fiscalPeriod', historical.length ?
      historical.map(row => [row.periodEnd, 'Fiscal year ended ' + row.periodEnd]) : [['', 'No reported period available']]);
    fiscal.select.disabled = !historical.length;
    const information = node('div');
    const form = node('form');
    const status = node('p', null, 'data-note');
    status.setAttribute('role', 'status');
    const results = node('section');
    results.setAttribute('aria-label', 'Modeled valuation results');

    function setup() {
      const statement = historical.find(row => row.periodEnd === fiscal.select.value);
      const fact = key => statement?.values[key];
      renderHistory(information, statement);
      const referenceValues = {};
      function assumeFromFact(key, fieldName, condition = () => true) {
        if (!fact(key) || !condition(fact(key).value)) return '';
        const value = fact(key).value / model.BILLION;
        referenceValues[fieldName] = value;
        return value;
      }
      const debt = statement?.metrics.netDebt;
      if (debt != null) referenceValues.netDebt = debt / model.BILLION;
      const shares = assumeFromFact('shares_outstanding', 'shares', value => value > 0);
      const ebit = assumeFromFact('operating_income', 'operatingIncome');
      const da = assumeFromFact('depreciation_amortization', 'depreciation', value => value >= 0);
      const capex = assumeFromFact('capital_expenditure', 'capex', value => value >= 0);
      const method = selection('Unlevered free cash flow input method', 'cashFlowMethod',
        [['manual', 'Enter normalized annual UFCF'], ['bridge', 'Build from operating income']]);
      const directFlow = group('Annual input', [field('Normalized annual unlevered FCF (USD bn)', 'fcf', '', { min: 0.000001 })]);
      const flowBridge = group('Unlevered free cash flow bridge', [
        field('Operating income (USD bn)', 'operatingIncome', ebit, {}, ebit === '' ? null : 'Prefilled from reported operating income.'),
        field('Operating tax rate (%)', 'operatingTaxPct', 25, { min: 0, max: 100 }),
        field('Depreciation and amortization (USD bn)', 'depreciation', da, { min: 0 }, da === '' ? null : 'Prefilled from the annual filing.'),
        field('Capital expenditure (USD bn)', 'capex', capex, { min: 0 }, capex === '' ? null : 'Prefilled from reported capital expenditure.'),
        field('Increase in operating working capital (USD bn)', 'workingCapital', '', {}, 'Use a negative value for a release of operating working capital.'),
      ]);
      function setMethod() {
        for (const [group, active] of [[directFlow, method.select.value === 'manual'], [flowBridge, method.select.value === 'bridge']]) {
          group.hidden = !active;
          for (const input of group.querySelectorAll('input')) input.disabled = !active;
        }
      }
      setMethod();
      method.select.addEventListener('change', setMethod);
      const valuationInputs = group('Discount rate and equity bridge', [
        field('Target debt weight (%)', 'debtWeightPct', 30, { min: 0, max: 100 }),
        field('Cost of equity (%)', 'costEquityPct', 10, { min: 0, max: 100 }),
        field('Pre-tax cost of debt (%)', 'costDebtPct', 5, { min: 0, max: 100 }),
        field('Interest tax shield rate (%)', 'taxPct', 25, { min: 0, max: 100 }),
        field('Net debt (USD bn)', 'netDebt', debt == null ? '' : debt / model.BILLION, {}, debt == null ? 'Enter verified debt less available cash.' : 'Prefilled from the matched annual filing. Review funding changes.'),
        field('Share count (billions)', 'shares', shares, { min: 0.000001 }, shares === '' ? 'Enter an updated count for the modeled equity claims.' : 'Prefilled from the reported common shares figure. Review share classes and dilution.'),
      ]);
      const growthInputs = group('Growth assumptions', [
        field('Base annual growth', 'growthPct', 5, { min: -95, max: 300 }, 'Percent, years 1–5.'),
        field('Downside annual growth', 'downsideGrowthPct', 1, { min: -95, max: 300 }, 'Percent, years 1–5.'),
        field('Upside annual growth', 'upsideGrowthPct', 9, { min: -95, max: 300 }, 'Percent, years 1–5.'),
        field('Terminal growth (%)', 'terminalPct', 2, { min: -20, max: 50 }),
        field('Reference price (USD per share, optional)', 'referencePrice', '', { min: 0.000001 }, 'Enter a price to calculate implied EV and solve for growth.'),
      ]);
      const submit = button('Calculate valuation', null, 'submit');
      submit.classList.add('btn-primary');
      form.replaceChildren(note('Edit the inputs to reflect your assumptions. Defaults are illustrative. Reported facts can prefill individual inputs when supported.'),
        method.entry, directFlow, flowBridge, valuationInputs, growthInputs, submit);
      form.onsubmit = event => {
        event.preventDefault();
        try {
          const inputs = Object.fromEntries(new FormData(form));
          const calculated = model.calculate(inputs);
          const unchangedReferences = Object.fromEntries(Object.entries(referenceValues).filter(([field, value]) =>
            Object.hasOwn(inputs, field) && inputs[field] !== '' && Number(inputs[field]) === value));
          const report = {
            ...calculated, company: issuer, asOf: asOf ?? null, historical: statement ?? null,
            inputReferences: unchangedReferences,
          };
          renderResult(results, report);
          status.textContent = 'Valuation calculated from the selected inputs.';
          if (onResult) onResult({ report, ...model.canvas(report) });
        } catch (error) {
          results.replaceChildren();
          status.textContent = error.message;
        }
      };
      results.replaceChildren();
      status.textContent = '';
    }

    fiscal.select.addEventListener('change', setup);
    form.addEventListener('input', () => {
      if (results.hasChildNodes()) status.textContent = 'Inputs changed. Recalculate to update the valuation and export.';
      results.replaceChildren();
    });
    container.replaceChildren(...retained, title, fiscal.entry, note('Changing the fiscal year resets the model inputs.'), information,
      node('h3', 'Valuation assumptions'), form, status, results);
    setup();
  }

  window.CommonCorporateValuationUI = Object.freeze({ mount });
})();
