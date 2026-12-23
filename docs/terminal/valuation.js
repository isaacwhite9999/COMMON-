/* Corporate statement diagnostics and illustrative valuation. */
(function (root, factory) {
  const finance = typeof module === 'object' && module.exports ? require('./analytics.js') : root.COMMON_FINANCE;
  const api = factory(finance);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.CommonCorporateValuation = api;
})(globalThis, function (finance) {
  'use strict';

  const VERSION = 'common-corporate-valuation-v1';
  const BILLION = 1e9;
  const DAY = 86400000;
  const MIN_GROWTH = -95;
  const MAX_GROWTH = 300;
  const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
  const ISO_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/;
  const ACCESSION = /^\d{10}-\d{2}-\d{6}$/;
  const fields = Object.freeze({
    revenue: ['Revenue', 'USD'],
    operating_income: ['Operating income', 'USD'],
    net_income: ['Net income', 'USD'],
    total_assets: ['Total assets', 'USD'],
    total_liabilities: ['Total liabilities', 'USD'],
    current_assets: ['Current assets', 'USD'],
    current_liabilities: ['Current liabilities', 'USD'],
    cash_and_equivalents: ['Cash and equivalents', 'USD'],
    operating_cash_flow: ['Operating cash flow', 'USD'],
    capital_expenditure: ['Capital expenditure', 'USD'],
    depreciation_amortization: ['Depreciation and amortization', 'USD'],
    total_debt: ['Reported debt', 'USD'],
    diluted_shares: ['Annual weighted-average diluted shares', 'shares'],
    shares_outstanding: ['Reported common shares outstanding', 'shares'],
  });
  const limitations = Object.freeze([
    'The model projects five annual unlevered cash flows with constant growth, followed by a Gordon-growth terminal value.',
    'The equity bridge adjusts for net debt only. Check non-controlling interests, preferred shares, non-operating assets, leases and dilution separately.',
    'Reported common shares outstanding may be stale or omit other share classes and dilutive claims. Review the share count and capital structure before using per-share results.',
    'Scenario and sensitivity outputs follow the entered assumptions. The model does not establish forecast probabilities or use live market quotes.',
  ]);

  function day(value) {
    if (typeof value !== 'string' || !ISO_DAY.test(value)) return NaN;
    const time = Date.parse(value);
    return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value ? time : NaN;
  }

  function cutoff(asOf) {
    if (!asOf) return { time: Infinity, lastDate: Infinity };
    const date = day(asOf);
    if (Number.isFinite(date)) return { time: date + DAY - 1, lastDate: date };
    if (typeof asOf !== 'string' || !ISO_INSTANT.test(asOf) || !Number.isFinite(day(asOf.slice(0, 10)))) {
      throw Error('Use a valid filing date or a timestamp with a timezone.');
    }
    const time = Date.parse(asOf);
    if (!Number.isFinite(time)) throw Error('The filing cutoff is invalid.');
    return { time, lastDate: Math.floor(time / DAY) * DAY - DAY };
  }

  function secUrl(value) {
    try {
      const url = new URL(value);
      if (url.protocol === 'https:' && ['sec.gov', 'www.sec.gov', 'data.sec.gov'].includes(url.hostname) &&
          !url.port && !url.username && !url.password) return url.href;
    } catch { /* Incomplete attribution remains unavailable. */ }
    return null;
  }

  function reported(fact, unit, end, limit) {
    const filed = day(fact?.filed);
    if (!Number.isFinite(fact?.value) || Math.abs(fact.value) > Number.MAX_SAFE_INTEGER || fact.unit !== unit ||
        !Number.isFinite(filed) || filed < end || !ACCESSION.test(fact.accession ?? '') ||
        typeof fact.tag !== 'string' || !fact.tag || typeof fact.form !== 'string' || !fact.form) return null;
    const url = secUrl(fact.url);
    if (!url) return null;
    if (fact.available_at != null) {
      if (typeof fact.available_at !== 'string' || !ISO_INSTANT.test(fact.available_at) ||
          !Number.isFinite(day(fact.available_at.slice(0, 10)))) return null;
      const available = Date.parse(fact.available_at);
      if (!Number.isFinite(available) || available < end || available > limit.time) return null;
    } else if (filed > limit.lastDate) {
      // A filing date alone cannot establish availability during that same UTC day.
      return null;
    }
    return {
      value: fact.value,
      unit,
      tag: fact.tag,
      form: fact.form,
      accession: fact.accession,
      filed: fact.filed,
      availableAt: fact.available_at ?? null,
      url,
    };
  }

  function normalizeStatement(statement, limit) {
    const end = day(statement?.period_end);
    const start = day(statement?.period_start);
    if (!Number.isFinite(end) || !Number.isFinite(start) || end > limit.time ||
        end - start < 340 * DAY || end - start > 390 * DAY) return null;
    const values = {};
    for (const [key, [, unit]] of Object.entries(fields)) {
      const fact = reported(statement.values?.[key], unit, end, limit);
      if (fact) values[key] = fact;
    }
    return { periodStart: statement.period_start, periodEnd: statement.period_end, values };
  }

  function paired(values, left, right, calculate) {
    const a = values[left];
    const b = values[right];
    // Different accession numbers can carry different restatement vintages.
    if (!a || !b || a.accession !== b.accession) return null;
    const value = calculate(a.value, b.value);
    return Number.isFinite(value) ? value : null;
  }

  function ratio(numerator, denominator) {
    return denominator > 0 ? numerator / denominator : null;
  }

  function history(statements, asOf) {
    if (!Array.isArray(statements) || statements.length > 30) throw Error('Expected a bounded annual statement history.');
    const limit = cutoff(asOf);
    const seen = new Set();
    const ordered = statements.map(statement => normalizeStatement(statement, limit)).filter(Boolean)
      .sort((a, b) => b.periodEnd.localeCompare(a.periodEnd));
    for (const { periodEnd } of ordered) {
      if (seen.has(periodEnd)) throw Error('Expected one normalized annual statement per period.');
      seen.add(periodEnd);
    }
    return ordered.map((statement, index) => {
      const values = statement.values;
      const previous = ordered[index + 1];
      const interval = previous && day(statement.periodEnd) - day(previous.periodEnd);
      const revenue = values.revenue;
      const priorRevenue = previous?.values.revenue;
      const revenueGrowth = interval >= 340 * DAY && interval <= 390 * DAY &&
        revenue && priorRevenue ? ratio(revenue.value - priorRevenue.value, priorRevenue.value) : null;
      const cashAvailable = values.cash_and_equivalents;
      const netDebt = cashAvailable && !/RestrictedCash/i.test(cashAvailable.tag) ?
        paired(values, 'total_debt', 'cash_and_equivalents', (debt, cash) => debt >= 0 && cash >= 0 ? debt - cash : null) : null;
      return {
        ...statement,
        referenceGrowthPeriod: revenueGrowth === null ? null : previous.periodEnd,
        metrics: {
          revenueGrowth,
          operatingMargin: paired(values, 'operating_income', 'revenue', ratio),
          netMargin: paired(values, 'net_income', 'revenue', ratio),
          currentRatio: paired(values, 'current_assets', 'current_liabilities', ratio),
          liabilitiesToAssets: paired(values, 'total_liabilities', 'total_assets', ratio),
          cashAfterCapex: paired(values, 'operating_cash_flow', 'capital_expenditure', (cash, capex) => capex >= 0 ? cash - capex : null),
          cashConversion: paired(values, 'operating_cash_flow', 'net_income', ratio),
          netDebt,
        },
      };
    });
  }

  function number(label, value, min, max) {
    const n = typeof value === 'number' || typeof value === 'string' && value.trim() ? Number(value) : NaN;
    if (!Number.isFinite(n) || n < min || n > max) throw Error(label + ' must be between ' + min + ' and ' + max + '.');
    return n;
  }

  function costOfCapital(input) {
    const debtWeightPct = number('Debt weight (%)', input.debtWeightPct, 0, 100);
    const costEquityPct = debtWeightPct < 100 ? number('Cost of equity (%)', input.costEquityPct, 0, 100) : null;
    const costDebtPct = debtWeightPct > 0 ? number('Pre-tax cost of debt (%)', input.costDebtPct, 0, 100) : null;
    const taxPct = debtWeightPct > 0 ? number('Tax rate (%)', input.taxPct, 0, 100) : null;
    const w = debtWeightPct / 100;
    const waccPct = (1 - w) * (costEquityPct ?? 0) + w * (costDebtPct ?? 0) * (1 - (taxPct ?? 0) / 100);
    return { debtWeightPct, costEquityPct, costDebtPct, taxPct, waccPct };
  }

  function cashFlow(input) {
    if (input.cashFlowMethod === 'manual') return {
      method: 'manual',
      baseUfcf: number('Annual unlevered free cash flow (USD bn)', input.fcf, 0.000001, 10000),
    };
    if (input.cashFlowMethod !== 'bridge') throw Error('Choose an unlevered cash flow method.');
    const operatingIncome = number('Operating income (USD bn)', input.operatingIncome, -10000, 10000);
    const operatingTaxPct = number('Operating tax rate (%)', input.operatingTaxPct, 0, 100);
    const depreciation = number('Depreciation and amortization (USD bn)', input.depreciation, 0, 10000);
    const capex = number('Capital expenditure (USD bn)', input.capex, 0, 10000);
    const workingCapital = number('Increase in operating working capital (USD bn)', input.workingCapital, -10000, 10000);
    const afterTaxOperatingIncome = operatingIncome * (1 - operatingTaxPct / 100);
    const baseUfcf = afterTaxOperatingIncome + depreciation - capex - workingCapital;
    if (baseUfcf < 0.000001 || baseUfcf > 10000) throw Error('The base cash flow must be positive and within the modeled range.');
    return { method: 'bridge', operatingIncome, operatingTaxPct, depreciation, capex, workingCapital, afterTaxOperatingIncome, baseUfcf };
  }

  function reverseDcf(assumptions, referencePrice) {
    const at = growthPct => finance.dcf({ ...assumptions, growthPct }).intrinsicPerShare;
    let low = MIN_GROWTH;
    let high = MAX_GROWTH;
    const minimum = at(low);
    const maximum = at(high);
    if (referencePrice < minimum || referencePrice > maximum) {
      return { status: 'outside-range', referencePrice, minimum, maximum, growthRangePct: [low, high] };
    }
    for (let i = 0; i < 64; i++) {
      const middle = (low + high) / 2;
      if (at(middle) < referencePrice) low = middle;
      else high = middle;
    }
    return { status: 'solved', referencePrice, impliedGrowthPct: (low + high) / 2, growthRangePct: [MIN_GROWTH, MAX_GROWTH] };
  }

  function calculate(input) {
    const funding = costOfCapital(input);
    // The reused DCF engine bounds WACC and enforces WACC > terminal growth.
    const cash = cashFlow(input);
    const assumptions = {
      fcf: cash.baseUfcf,
      waccPct: funding.waccPct,
      growthPct: number('Explicit annual growth (%)', input.growthPct, MIN_GROWTH, MAX_GROWTH),
      terminalPct: number('Terminal growth (%)', input.terminalPct, -20, 50),
      netDebt: number('Net debt (USD bn)', input.netDebt, -1e6, 1e6),
      shares: number('Share count (billions)', input.shares, 0.000001, 1e5),
    };
    const base = finance.dcf(assumptions);
    const downside = number('Downside annual growth (%)', input.downsideGrowthPct, MIN_GROWTH, assumptions.growthPct);
    const upside = number('Upside annual growth (%)', input.upsideGrowthPct, assumptions.growthPct, MAX_GROWTH);
    const scenarios = [['Downside', downside], ['Base', assumptions.growthPct], ['Upside', upside]].map(([name, growthPct]) => {
      const { enterpriseValue, equityValue, intrinsicPerShare } = name === 'Base' ? base : finance.dcf({ ...assumptions, growthPct });
      return { name, growthPct, enterpriseValue, equityValue, perShare: intrinsicPerShare };
    });
    const reverse = input.referencePrice != null && String(input.referencePrice).trim() ?
      reverseDcf(assumptions, number('Reference price (USD per share)', input.referencePrice, 0.000001, 1e9)) : null;
    const marketBridge = reverse ? {
      referencePrice: reverse.referencePrice,
      impliedEquityValue: reverse.referencePrice * assumptions.shares,
      impliedEnterpriseValue: reverse.referencePrice * assumptions.shares + assumptions.netDebt,
    } : null;
    return { version: VERSION, kind: 'scenario', units: 'USD billions unless stated', assumptions, funding, cash,
      base, scenarios, reverse, marketBridge, limitations: [...limitations] };
  }

  function canvas(report) {
    return {
      source: 'Year,Unlevered FCF,Present value\n' + report.base.projections
        .map(({ year, fcf, pv }) => [year, fcf, pv].join(',')).join('\n') + '\n',
      spec: { version: 1, chart: 'line', title: 'Modeled annual unlevered free cash flow (USD bn)', x: 'Year', y: 'Unlevered FCF' },
    };
  }

  return Object.freeze({ VERSION, BILLION, fields, history, costOfCapital, cashFlow, calculate, canvas });
});
