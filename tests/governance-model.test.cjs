'use strict';
const assert = require('node:assert/strict');
const { evaluate } = require('../docs/shared/governance.js');
const rules = { eligible_count: 5, quorum_percent: 60, support_percent: 67 };
const ballots = (...items) => items.map(([choice, tally]) => ({ choice, tally }));

assert.deepEqual(evaluate(rules, ballots(['support', '2'], ['abstain', '1'])), {
  participants: 3, requiredParticipation: 3, decisive: 2, support: 2, requiredSupport: 2,
  quorumMet: true, thresholdMet: true
});
const boundary = evaluate(rules, ballots(['support', 2], ['oppose', 1]));
assert.equal(boundary.requiredSupport, 3);
assert.equal(boundary.thresholdMet, false);

const abstentions = evaluate(rules, ballots(['abstain', 3]));
assert.equal(abstentions.quorumMet, true);
assert.equal(abstentions.thresholdMet, false);
assert.equal(evaluate({ ...rules, eligible_count: 0 }, []).quorumMet, false);
assert.equal(evaluate({ ...rules, eligible_count: Number.MAX_SAFE_INTEGER, quorum_percent: 99 }, [])
  .requiredParticipation, Number((BigInt(Number.MAX_SAFE_INTEGER) * 99n + 99n) / 100n));
assert.throws(() => evaluate(rules, ballots(['support', 6])), /exceeds/);
assert.throws(() => evaluate(rules, ballots(['abstain', 1], ['abstain', 1])), /tally/);
assert.throws(() => evaluate({ ...rules, support_percent: 50 }, []), /rules/);
console.log('PASS exact nonbinding quorum and support thresholds, abstentions and rule validation');
