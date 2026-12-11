# Grant Accounts

**Grant money on Cardano that can only move inside the funder's rules, with a public audit page for every grant.**

[Live app (preprod)](https://grant-accounts.vercel.app) · [Try to take the live grant](https://grant-accounts.vercel.app/#/g/a0b7070d95aad2351e463c61880b79cb66e30cfd8c604fead556de9ebae9f6b7) · [Threat list](#threat-list) · [Run it yourself](#run-it)

A grant committee hands a team 500 ADA. Today that money goes to a plain wallet and the committee waits for a report. With Grant Accounts the funder locks it in a script account with rules: who may sign, which addresses may be paid, how much in one payment, how much a week. The team pays without asking anyone. The funder can change the team, but only after announcing it on chain and waiting, and can close the grant to take back what's left. Anyone can audit every payment, and every refused attempt, from one link, without a wallet.

| Try this | Watch what happens |
|---|---|
| Open the [live grant](https://grant-accounts.vercel.app/#/g/a0b7070d95aad2351e463c61880b79cb66e30cfd8c604fead556de9ebae9f6b7) | Budget left, this week against the cap, every movement stamped PAID or REFUSED, each linked to its transaction. No wallet needed. |
| Press [Try to take it](https://grant-accounts.vercel.app/#/g/a0b7070d95aad2351e463c61880b79cb66e30cfd8c604fead556de9ebae9f6b7/pay), then any of the three buttons | The grant's team key is published, so the page signs as the team. Each button submits a real preprod transaction breaking one rule. It lands on chain marked invalid, the page stamps which script refused it, and the grant keeps every lovelace. |
| [Open your own grant](https://grant-accounts.vercel.app/#/open) with a CIP-30 wallet on preprod | Three transactions, then an audit page that needs only the last one's hash. |

## The business

- **Who pays:** whoever hands out the money. DAO grant committees, ecosystem grant programmes, protocols paying contributors from a treasury. The funder pays, not the grantee.
- **How it earns:** 2 ADA per grant plus 1% of every ADA paid in, sent to the operator in the same transaction. My own validator (`grant_guard`) refuses an opening or a top-up that skips or underpays it, so the fee can't be routed around. The live grant paid 7 ADA when it opened with 500.
- **Why now:** in 2025 Cardano's own treasury started paying vendors through audited smart contracts, with milestones and an administrator who can sweep unspent funds back. That control exists for the one big treasury. Every smaller funder still sends grants to a plain wallet and reads reports. This is the self-serve version for them.

## How it works

One grant is three things, and only one of them is my code:

1. **The account** is the [contracts-library](https://github.com/input-output-hk/contracts-library) Smart wallet (v0.2.0, unmodified) holding a `GRANT` token, with the library's three stock spender scripts: `lovelace_spending_limit` (per payment), `lovelace_spending_period_limit` (per week, running total in the datum) and `full_recipient_allow_list` (payees, change included).
2. **The team** (keys and threshold) lives in a library Settings instance that only the funder can change, by proposing and then applying after the delay.
3. **`grant_guard`** ([on-chain/validators/grant_guard.ak](on-chain/validators/grant_guard.ak)) is mine. It is the account's admin and its only depositor: it takes the protocol fee, refuses any reconfiguration, and lets the funder close only by sending everything back to the refund address. Fee terms and a pause flag sit in a second Settings instance, read only when money comes in.

The opening transaction carries the grant's whole description as metadata (label 7182), so the audit page rebuilds everything from public chain data: [off-chain/src/history.ts](off-chain/src/history.ts). Limits are lovelace only. The full protocol is in [spec/grant.md](spec/grant.md).

## Threat list

Every claim has a test. Devnet tests run against a local Yaci chain; Aiken checks run with `just test-on-chain`.

| An attacker tries to | What stops it | Test |
|---|---|---|
| Pay more than one payment allows | `lovelace_spending_limit` | [grant.integration.test.ts:133](off-chain/src/grant.integration.test.ts#L133), and on preprod: [`eeaa248e`](https://preprod.cexplorer.io/tx/eeaa248ecdc29c099ee9cd807d15947c8b4ad852c936980098f02066194d1855) |
| Pay an address not on the list, or keep the change | `full_recipient_allow_list` checks every output | [grant.integration.test.ts:135](off-chain/src/grant.integration.test.ts#L135), preprod: [`b757f91d`](https://preprod.cexplorer.io/tx/b757f91d7b68fe41c7976985658823e5f3062a39ab1cb1bdd7ad661c3392359e) |
| Go past the weekly cap | `lovelace_spending_period_limit` | [grant.integration.test.ts:140](off-chain/src/grant.integration.test.ts#L140), preprod: [`f42415a0`](https://preprod.cexplorer.io/tx/f42415a09e4fe7943ac725d3911599ee7e74b2ce2fd6f7c4126c7614f754d690) |
| Reset the week's running total in the account's next datum | the period script checks the new total | [threats.integration.test.ts:98](off-chain/src/threats.integration.test.ts#L98) |
| Use a validity window that straddles two weeks | the period script needs the window inside one week | [threats.integration.test.ts:103](off-chain/src/threats.integration.test.ts#L103) |
| Change the team from inside the team | only the funder's key may propose | [threats.integration.test.ts:107](off-chain/src/threats.integration.test.ts#L107) |
| Rush a team change past the delay | Settings applies only after `next_apply` | [grant.integration.test.ts:150](off-chain/src/grant.integration.test.ts#L150) |
| Open or top up without the fee, or short by one lovelace | `grant_guard` | [grant_guard.test.ak:177](on-chain/validators/grant_guard.test.ak#L177), [:181](on-chain/validators/grant_guard.test.ak#L181), [:230](on-chain/validators/grant_guard.test.ak#L230), devnet [grant.integration.test.ts:122](off-chain/src/grant.integration.test.ts#L122) |
| Fund the account address directly, around the fee | that ADA never joins the account | [threats.integration.test.ts:111](off-chain/src/threats.integration.test.ts#L111) |
| Point the grant at forged fee settings | the protocol token's policy is checked | [grant_guard.test.ak:200](on-chain/validators/grant_guard.test.ak#L200) |
| Satisfy two grants with one output (double satisfaction) | each grant has its own address and token; one fee per grant, one refund per account | [grant_guard.test.ak:211](on-chain/validators/grant_guard.test.ak#L211), [:274](on-chain/validators/grant_guard.test.ak#L274), [threats.integration.test.ts:129](off-chain/src/threats.integration.test.ts#L129) |
| Close and send the refund elsewhere, short, or as someone else | `grant_guard` | [grant_guard.test.ak:255](on-chain/validators/grant_guard.test.ak#L255), [:259](on-chain/validators/grant_guard.test.ak#L259), [:263](on-chain/validators/grant_guard.test.ak#L263), devnet [grant.integration.test.ts:180](off-chain/src/grant.integration.test.ts#L180) |
| Swap the account's rules (even as funder) | `grant_guard` refuses every reconfiguration | [grant_guard.test.ak:288](on-chain/validators/grant_guard.test.ak#L288) |

Honest limits: weeks are fixed windows, so up to twice the weekly cap can move in a short time across a boundary. The funder can always close and take back the rest; that's the point. Limits are lovelace only. The library is pre-release and nothing here is audited. On the live grant the team key is public on purpose, so anyone can take up to 40 ADA a week to the listed addresses: that's the rules working.

## On preprod

The live grant ([deployments/preprod-showcase.json](deployments/preprod-showcase.json)): 500 ADA, two 15 ADA payments, and four refused attempts on chain, the last one sent from the hosted page.

| Item | Value |
|---|---|
| Opening transaction (the audit link) | [`a0b7070d…e9f6b7`](https://preprod.cexplorer.io/tx/a0b7070d95aad2351e463c61880b79cb66e30cfd8c604fead556de9ebae9f6b7) |
| Grant account address | [`addr_test1wq85jxzk…gjxyehc`](https://preprod.cexplorer.io/address/addr_test1wq85jxzk9f9crwpchl6ars6kmqx454nqy53aqqhgazm404gjxyehc) |
| Team Settings address | [`addr_test1wp72jfz4…gavtx7v`](https://preprod.cexplorer.io/address/addr_test1wp72jfz46hhd4aexkw2ehsxdu30323yfr3m9lt3372fjwvgavtx7v) |
| Published team key's address | [`addr_test1qprd7qwh…scw9l8d`](https://preprod.cexplorer.io/address/addr_test1qprd7qwhhe8zdfc9rwhrqs4vxh7tttu96ydj308t97jzg04g500utfac3r6wvsygpnvt57a5ht0edjs0n6ejlwvuytnscw9l8d) |
| Protocol Settings (fees, pause) | [`addr_test1wq5s7ll6…rrgtq8`](https://preprod.cexplorer.io/address/addr_test1wq5s7ll6hyp0fvplj0jc2r73yd9nf4cy4gphecn38897hesrrgtq8), terms in [deployments/preprod-protocol.json](deployments/preprod-protocol.json) |

A second grant ran its whole life on preprod: fee taken, payments, refusals, a delayed team change, close and refund. Every step is in [deployments/preprod.json](deployments/preprod.json).

## Run it

Needs Node 22+, [just](https://just.systems), Aiken 1.1 and Docker (for the devnet).

```bash
just build        # contracts, off-chain library, frontend
just test         # Aiken checks, unit tests, devnet end to end
just frontend     # the app on http://localhost:5173, preprod through keyless Koios
```

The frontend needs no key. To use your own provider, copy [frontend/.env.example](frontend/.env.example) to `frontend/.env.local` and set a Koios token, or a Blockfrost-compatible URL and key (Demeter or Blockfrost). The CLI reads [off-chain/.env.example](off-chain/.env.example) the same way. To rerun the live grant's script on your own wallet: `npx tsx src/showcase.ts` in `off-chain/`.

Layout: `on-chain/` (Aiken), `off-chain/` (MeshJS library and CLI), `frontend/` (Vite), `devnet/` (Yaci DevKit), `spec/`, `deployments/`. Generated with [cardano-init](https://github.com/input-output-hk/cardano-init).
