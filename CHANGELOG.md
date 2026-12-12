# Changelog

## Unreleased (v0.1.0)

First release, built for the Cardano DevX hackathon (10 to 13 Dec 2026).

### Protocol

- Grant account: the contracts-library Smart wallet with three stock spenders (per payment, per week, payee list), a team in a library Settings instance that only the funder can change, after a delay.
- `grant_guard`: the account's admin and deposit gate. Takes the protocol fee on every ADA paid in, refuses reconfiguration, keeps accounts to ADA only, refuses negative deposits, and lets the funder close only after notice and only by refunding everything.
- Notice to close: the funder empties the team through its Settings, which applies only after the grant's delay; the team keeps paying until then, and the guard refuses a close while the team still has members.
- `tranche_floor`: milestone tranches. Part of a grant stays locked until the funder releases it; a release is announced on chain and applies after the delay. Offered upstream as `lovelace_floor` (input-output-hk/contracts-library-aiken#4).
- Committee funders: a native m-of-n multisig can own a grant, and any m of its keys act for the funder.
- Each grant describes itself in its opening transaction's metadata (label 7182), so its history can be rebuilt from one transaction hash.

### App

- Home page leads with the challenge: the showcase grant's signing key printed in full, a live current of payments narrowing through the three rule planes to one payee (refused ones light the plane red), and a strip of the real refusals, each linked to its transaction. The headline and links are in the static HTML too, so they show without JavaScript.
- New mark: a coin held between two brackets.
- A rule engine on the home, audit and attack pages: the grant account, its payees, and one gate per spending script, replaying the grant's real payments and refusals from the chain. Each refused attempt stops at the gate of the script that refused it; your own attempts go through the same gates.
- Public audit page per grant, no wallet needed: budget, week against the cap, locked tranche, and every payment, refusal, team change and release, each linked to its transaction.
- "Try to take this grant": a funded preprod grant with a published team key, and buttons that send real rule-breaking transactions, landed as invalid so the refusal is on record.
- Open, pay and manage screens for CIP-30 wallets.
- Published preprod grants: the attack showcase, a grant paid by milestones, and a grant owned by a 2-of-3 committee.

### Tests and CI

- 44 Aiken tests, including property tests on the fee, the refund and the tranche floor.
- 20 off-chain tests, four of them on a Yaci devnet: the full lifecycle, the threat list, milestone tranches and a committee funder. Each refusal must name the hash of the script that refused it.
- CI runs `just build` and `just test` with a real devnet on every push.
