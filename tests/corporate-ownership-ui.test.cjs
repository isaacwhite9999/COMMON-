'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const ownership=require('../docs/terminal/ownership-ui.js');

test('reported decimal numbers keep their exact magnitude and prespecified precision',()=>{
  assert.equal(ownership.decimal('9007199254740993.0100'),'9,007,199,254,740,993.0100');
  assert.equal(ownership.decimal('0'),'0');
  assert.equal(ownership.decimal(null),'—');
  assert.equal(ownership.decimal('2e7'),'—');
});

test('ownership links stay on the official SEC archive or browser',()=>{
  const good='https://www.sec.gov/Archives/edgar/data/320193/000230084125000007/0002300841-25-000007-index.htm';
  assert.equal(ownership.safeSource(good),good);
  assert.equal(ownership.safeSource('https://www.sec.gov/edgar/browse/?CIK=320193&owner=include'),
    'https://www.sec.gov/edgar/browse/?CIK=320193&owner=include');
  assert.equal(ownership.safeSource('https://www.sec.gov.example.test/edgar/browse/'),null);
  assert.equal(ownership.safeSource('https://alice@www.sec.gov/edgar/browse/'),null);
});
