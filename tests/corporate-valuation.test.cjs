'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const model = require('../docs/terminal/valuation.js');

const approx = (actual, expected, error = 1e-8) => assert.ok(Math.abs(actual - expected) <= error, actual + ' should equal ' + expected);
const fact = (value, spec = {}) => ({
  value,
  unit: 'USD',
  tag: 'us-gaap:TestFact',
  form: '10-K',
  accession: '0000123456-24-000010',
  filed: '2024-02-20',
  available_at: '2024-02-20T20:05:01Z',
  url: 'https://www.sec.gov/Archives/edgar/data/123456/000012345624000010/fixture.htm',
  ...spec,
});
const annual = (values, year = 2023) => ({
  period_start: year + '-01-01',
  period_end: year + '-12-31',
  values,
});
const assumptions = {
  cashFlowMethod: 'manual',
  fcf: 10,
  debtWeightPct: 0,
  costEquityPct: 10,
  growthPct: 0,
  terminalPct: 0,
  netDebt: 20,
  shares: 4,
  downsideGrowthPct: -2,
  upsideGrowthPct: 2,
};
const statement = annual({
  revenue: fact(100),
  operating_income: fact(25),
  net_income: fact(20),
  operating_cash_flow: fact(18),
  capital_expenditure: fact(7),
  total_debt: fact(35),
  cash_and_equivalents: fact(15, { tag: 'CashAndCashEquivalentsAtCarryingValue' }),
  current_assets: fact(30),
  current_liabilities: fact(20),
  total_assets: fact(200),
  total_liabilities: fact(120),
  shares_outstanding: fact(5, { unit: 'shares' }),
  diluted_shares: fact(4, { unit: 'shares' }),
});
const previous = annual({
  revenue: fact(80, { filed: '2023-03-04', available_at: null, accession: '0000123456-23-000011' }),
}, 2022);

test('matches annual filing coverage, fiscal intervals, units and provenance', () => {
  const [latest] = model.history([previous, statement], '2024-02-20');
  approx(latest.metrics.revenueGrowth, .25);
  approx(latest.metrics.operatingMargin, .25);
  approx(latest.metrics.netMargin, .20);
  approx(latest.metrics.currentRatio, 1.5);
  approx(latest.metrics.liabilitiesToAssets, .6);
  approx(latest.metrics.cashAfterCapex, 11);
  approx(latest.metrics.netDebt, 20);
  approx(latest.metrics.cashConversion, .9);
  assert.equal(latest.values.shares_outstanding.value, 5);
  assert.equal(latest.values.diluted_shares.value, 4);
  assert.equal(latest.values.operating_income.url, fact(1).url);
  assert.equal(latest.referenceGrowthPeriod, '2022-12-31');
  assert.equal(model.history([statement, {...previous, period_start: '2021-01-01', period_end: '2021-12-31'}])[0].metrics.revenueGrowth, null);
  assert.throws(() => model.history([statement, statement]), /one normalized annual statement/);
});

test('leaves wrong-unit facts, mismatched vintages, excluded cash and missing data unavailable', () => {
  const [latest] = model.history([annual({
    revenue: fact(100),
    operating_income: fact(25, { unit: 'EUR' }),
    net_income: fact(20, { accession: '0000123456-24-000099' }),
    total_assets: fact(0),
    total_liabilities: fact(12),
    operating_cash_flow: fact(18),
    capital_expenditure: fact(-7),
    cash_and_equivalents: fact(15, { tag: 'CashCashEquivalentsRestrictedCashAndRestrictedCashEquivalents' }),
    total_debt: fact(35),
    diluted_shares: fact(4, { unit: 'USD' }),
    shares_outstanding: fact(5, { url: 'https://sec.gov.example.test/fee', unit: 'shares' }),
  })]);
  for (const metric of ['operatingMargin','netMargin','liabilitiesToAssets','cashAfterCapex','netDebt','cashConversion','currentRatio','revenueGrowth']) {
    assert.equal(latest.metrics[metric], null, metric);
  }
  assert.equal(latest.values.shares_outstanding, undefined);
  assert.equal(latest.values.diluted_shares, undefined);
  assert.equal(latest.values.operating_income, undefined);
});

test('cuts off SEC timestamps and does not infer same-day availability from a date-only fact', () => {
  const rows = [annual({ revenue: fact(10), operating_income: fact(2, { available_at: null }) })];
  const before = model.history(rows, '2024-02-20T15:00:00Z')[0];
  assert.deepEqual(before.values, {});
  const after = model.history(rows, '2024-02-20T21:00:00Z')[0];
  assert.equal(after.values.revenue.value, 10);
  assert.equal(after.values.operating_income, undefined);
  const day = model.history(rows, '2024-02-20')[0];
  assert.equal(day.values.operating_income.value, 2);
  assert.equal(model.history(rows, '2024-02-21T01:00:00Z')[0].values.operating_income.value, 2);
  assert.throws(() => model.history(rows, '2024-02-30'), /valid filing date/);
  assert.deepEqual(model.history([{ ...rows[0], period_start: '2023-10-01' }], null), []);
});

test('computes financing weights and a clean UFCF bridge from explicit component assumptions', () => {
  approx(model.costOfCapital({ debtWeightPct: 40, costEquityPct: 12, costDebtPct: 5, taxPct: 25 }).waccPct, 8.7);
  approx(model.costOfCapital({ debtWeightPct: 0, costEquityPct: 12 }).waccPct, 12);
  approx(model.costOfCapital({ debtWeightPct: 100, costDebtPct: 5, taxPct: 25 }).waccPct, 3.75);
  assert.throws(() => model.costOfCapital({ debtWeightPct: '' }), /Debt weight/);
  assert.throws(() => model.costOfCapital({ debtWeightPct: 40, costEquityPct: 12, costDebtPct: 5, taxPct: '' }), /Tax rate/);
  const input = { cashFlowMethod: 'bridge', operatingIncome: 20, operatingTaxPct: 25, depreciation: 3, capex: 6, workingCapital: 2 };
  approx(model.cashFlow(input).baseUfcf, 10);
  approx(model.cashFlow({ ...input, workingCapital: -2 }).baseUfcf, 14);
  assert.throws(() => model.cashFlow({ ...input, capex: 80 }), /positive/);
  assert.throws(() => model.cashFlow({ ...input, depreciation: -1 }), /Depreciation/);
});

test('reproduces a constant perpetuity, coherent valuation cases and expected sensitivity directions', () => {
  const report = model.calculate(assumptions);
  approx(report.base.enterpriseValue, 100);
  approx(report.base.pvTerminal, 62.0921323059);
  approx(report.base.equityValue, 80);
  approx(report.base.intrinsicPerShare, 20);
  assert.deepEqual(report.scenarios.map(x => x.name), ['Downside', 'Base', 'Upside']);
  assert.ok(report.scenarios[0].perShare < report.scenarios[1].perShare);
  assert.ok(report.scenarios[1].perShare < report.scenarios[2].perShare);
  const m = report.base.matrix;
  approx(m[4].perShare, 20);
  assert.ok(m[1].perShare > m[4].perShare && m[4].perShare > m[7].perShare);
  assert.ok(m[3].perShare < m[4].perShare && m[4].perShare < m[5].perShare);
  const tighterSpread = model.calculate({ ...assumptions, terminalPct: 9.8 });
  assert.equal(tighterSpread.base.matrix[5].perShare, null);
  const canvas = model.canvas(report);
  assert.equal(canvas.spec.chart, 'line');
  assert.match(canvas.source, /^Year,Unlevered FCF,Present value\n1,10,/);
  assert.equal(canvas.source.trim().split('\n').length, 6);
});

test('reverse DCF recovers the explicit growth for a separately computed growing perpetuity', () => {
  // $10bn times 1.02 divided by (10% minus 2%) gives $127.5bn enterprise value.
  const report = model.calculate({ ...assumptions, terminalPct: 2, referencePrice: 26.875 });
  approx(report.marketBridge.impliedEnterpriseValue, 127.5);
  approx(report.marketBridge.impliedEquityValue, 107.5);
  assert.equal(report.reverse.status, 'solved');
  approx(report.reverse.impliedGrowthPct, 2);
  assert.equal(model.calculate({ ...assumptions, referencePrice: 1e9 }).reverse.status, 'outside-range');
});

test('rejects incomplete and misleading inputs before calling the legacy DCF', () => {
  for (const missing of [null, false, '', undefined]) {
    assert.throws(() => model.calculate({ ...assumptions, netDebt: missing }), /Net debt/);
    assert.throws(() => model.calculate({ ...assumptions, fcf: missing }), /cash flow/);
  }
  assert.throws(() => model.calculate({ ...assumptions, shares: 0 }), /Share count/);
  assert.throws(() => model.calculate({ ...assumptions, terminalPct: 11 }), /WACC must exceed/);
  assert.throws(() => model.calculate({ ...assumptions, downsideGrowthPct: 1 }), /Downside/);
});
