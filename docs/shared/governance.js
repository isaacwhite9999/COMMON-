/* Integer participation and support calculations for nonbinding circle polls. */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.CommonGovernance = api;
})(typeof globalThis === 'undefined' ? this : globalThis, function () {
  'use strict';

  function evaluate(rules, rows) {
    const { eligible_count: eligible, quorum_percent: quorum, support_percent: threshold } = rules;
    if (!Number.isSafeInteger(eligible) || eligible < 0 ||
        !Number.isInteger(quorum) || quorum < 1 || quorum > 100 ||
        !Number.isInteger(threshold) || threshold < 51 || threshold > 100 ||
        !Array.isArray(rows)) throw new Error('Invalid circle poll rules');
    const count = { support: 0n, oppose: 0n, abstain: 0n };
    const seen = new Set();
    for (const { choice, tally } of rows) {
      const votes = typeof tally === 'string' && /^[0-9]+$/.test(tally) ? Number(tally) : tally;
      if (!Object.hasOwn(count, choice) || seen.has(choice) || !Number.isSafeInteger(votes) || votes < 0) {
        throw new Error('Invalid circle poll tally');
      }
      seen.add(choice);
      count[choice] = BigInt(votes);
    }

    const decisive = count.support + count.oppose;
    const participants = decisive + count.abstain;
    if (participants > BigInt(eligible)) throw new Error('Poll tally exceeds its roster');
    const minimum = (size, percent) => (size * BigInt(percent) + 99n) / 100n;
    const requiredParticipation = minimum(BigInt(eligible), quorum);
    const requiredSupport = minimum(decisive, threshold);
    return {
      participants: Number(participants), requiredParticipation: Number(requiredParticipation),
      decisive: Number(decisive), support: Number(count.support), requiredSupport: Number(requiredSupport),
      quorumMet: eligible > 0 && participants >= requiredParticipation,
      thresholdMet: decisive > 0n && count.support >= requiredSupport
    };
  }
  return Object.freeze({ evaluate });
});
