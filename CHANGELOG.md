# Changelog

## v0.1.0 (13 Dec 2026)

First release, built for the Cardano DevX hackathon (10 to 13 Dec 2026).

### Protocol

- Grant account: the contracts-library Smart wallet with three stock spenders (per payment, per week, payee list), a team in a library Settings instance that only the funder can change, after a delay.
- `grant_guard`: the account's admin and deposit gate. Takes the protocol fee on everything paid in, refuses reconfiguration, keeps each account to ADA, its token and its budget asset, refuses negative deposits, and lets the funder close only after notice and only by refunding everything.
- Fee cap in `grant_guard`: under protocol terms above 5% or 10 ADA flat, or below zero, no money can enter; payments and closes never read the terms.
- Stablecoin budgets: a grant's budget can be one named asset. Caps, milestone floor, fee and refund all count it. Two new spenders, `asset_spending_limit` and `asset_spending_period_limit`, mirror the library's lovelace caps in the asset. `tusd`, a test token on preprod, and a published stablecoin grant.
- Grants opened before the fee cap keep working: the off-chain code re-derives their scripts from the earlier compiled code (`off-chain/src/legacy.ts`).
- Notice to close: the funder empties the team through its Settings, which applies only after the grant's delay; the team keeps paying until then, and the guard refuses a close while the team still has members.
- `tranche_floor`: milestone tranches, in ADA or the budget asset. Part of a grant stays locked until the funder releases it; a release is announced on chain and applies after the delay. Offered upstream as `lovelace_floor` (input-output-hk/contracts-library-aiken#4). The two asset caps are offered upstream in input-output-hk/contracts-library-aiken#5.
- Committee funders: a native m-of-n multisig can own a grant, and any m of its keys act for the funder.
- Each grant describes itself in its opening transaction's metadata (label 7182), so its history can be rebuilt from one transaction hash.

### App

- Home page leads with the challenge: the showcase grant's signing key printed in full, a live current of payments narrowing through the three rule planes to one payee (refused ones light the plane red), and a strip of the real refusals, each linked to its transaction. The headline and links are in the static HTML too, so they show without JavaScript.
- New mark: a coin held between two brackets.
- A rule engine on the home, audit and attack pages: the grant account, its payees, and one gate per spending script, replaying the grant's real payments and refusals from the chain. Each refused attempt stops at the gate of the script that refused it; your own attempts go through the same gates.
- Public audit page per grant, no wallet needed: budget, week against the cap, locked tranche, and every payment, refusal, team change and release, each linked to its transaction.
- "Try to take this grant": a funded preprod grant with a published team key, and buttons that send real rule-breaking transactions, landed as invalid so the refusal is on record.
- Open, pay and manage screens for CIP-30 wallets.
- Published preprod grants: the attack showcase, a community hub's round (two local payees paid, an unlisted one refused, closed with the rest refunded), a grant paid by milestones, a grant counted in a stablecoin, and a grant owned by a 2-of-3 committee. Payees can carry names on the audit page.
- Amounts show in the grant's own unit ("25.00 tUSD"); the open page offers tUSD when the wallet holds it.

### Tests and CI

- 169 Aiken tests, including property tests on the fee, the fee cap, the refund, the tranche floor and both asset caps.
- Mutation testing (`just -f on-chain/Justfile mutate`): 180 mutants of the validators, 177 caught, 3 equivalent (on-chain/MUTATION.md).
- 88 off-chain tests, seven of them on a Yaci devnet: the full lifecycle, the threat list, milestone tranches, a committee funder, and a whole stablecoin grant plus money refused above the fee cap. Each refusal must name the hash of the script that refused it.
- 21 frontend tests.
- CI runs `just build` and `just test` with a real devnet on every push.
- The preprod lifecycle runner waits for the public indexer between steps, so each attempt is built on the grant's latest state.

### Docs

- README with the business case (the first customer to win, three revenue lines, a break-even in dollars), the threat list's summary and every preprod address and script hash; per-grant write-ups in `deployments/README.md`.
- SECURITY.md: 30 attacks, each with the script that stops it and its test, plus what the operator can and can't do and the honest limits.
- Pitch deck in `docs/pitch.pdf`, with its text in `docs/pitch.md`, and a 2-minute demo video in `docs/demo-video.mp4`.
