# Versioned circle charters and opinion polls

The **Decisions** tab in a private circle lists charter versions, with the most recent one identified as current. The circle owner can publish a new version with participation quorum and a support threshold. A stale publish request fails and reloads the rules so the owner can review them before retrying. Earlier versions are read-only and remain available through the version list.

## Poll rules

When a member creates a private-circle poll with an existing charter, PostgreSQL captures the current charter version and the existing member roster in the proposal transaction. A ballot requires both current circle membership and an entry in the captured roster. Later members can participate in future polls. A departing member loses access and can no longer change a vote. Their recorded opinion and the original roster count stay in the poll. Polls created without a charter retain the existing membership-based rules.

The rule view returns the captured roster count, rule percentages, and the caller’s own eligibility. It does not return other voters’ identities. The browser derives the displayed calculation from the existing aggregate tallies using integer ceiling arithmetic.

- Quorum is the required share of the original roster that cast support, opposition, or abstention.
- Support is measured against support and opposition votes. Abstentions count for quorum only. An all-abstention poll does not meet the support threshold.
- The display distinguishes a live calculation from the result for a closed poll. Meeting both thresholds cannot authorize a transaction, transfer, or legal vote.

## Acceptance and rollout

This slice adds scoped evidence for SOCIAL-122 (versioned charters), SOCIAL-123 (eligibility snapshots), SOCIAL-124 (quorum), and SOCIAL-125 (thresholds). Existing member opinions and abstention remain nonbinding under SOCIAL-116, SOCIAL-127, and SOCIAL-128. Committee charters, legally eligible investor records, binding authority and execution integration are separate work.

Apply the additive migration before releasing the updated static client. Older clients still use the existing poll endpoint and the database enforces eligibility for new governed polls. Revert the client first to roll back the release. SQL tests verify circle and roster isolation, concurrent-version preconditions, old-poll compatibility, revoked and late membership, and older charter integrity. Browser and model tests verify the display and exact rounding.
