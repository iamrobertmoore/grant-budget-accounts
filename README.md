# Grant Accounts

![The live grant's audit page, then a real preprod transaction that tries to go past the weekly cap, refused on chain by lovelace_spending_period_limit](docs/demo.gif)

**Grant money on Cardano that can only move inside the funder's rules, with a public audit page for every grant.**

[Live app (preprod)](https://grant-accounts.vercel.app) · [Try to take the live grant](https://grant-accounts.vercel.app/#/g/a0b7070d95aad2351e463c61880b79cb66e30cfd8c604fead556de9ebae9f6b7) · [Threat list](SECURITY.md) · [Script hashes and policy IDs](#on-preprod) · [Pitch deck (PDF)](docs/pitch.pdf) · [Run it yourself](#run-it)

Built by Robert Moore, solo.

A grant committee hands a team 500 ADA. Today that money goes to a plain wallet and the committee waits for a report. With Grant Accounts the funder locks it in a script account with rules: who may sign, which addresses may be paid, how much in one payment, how much a week. The team pays without asking anyone. Part of the grant can stay locked until a milestone is met and the funder releases it. The funder can change the team, but only after announcing it on chain and waiting, and can close the grant to take back what's left. Anyone can audit every payment from one link, without a wallet.

| Try this | Watch what happens |
|---|---|
| Open the [live grant](https://grant-accounts.vercel.app/#/g/a0b7070d95aad2351e463c61880b79cb66e30cfd8c604fead556de9ebae9f6b7) | Budget left, this week against the cap, every movement stamped PAID or REFUSED, each linked to its transaction. No wallet needed. |
| Press [Try to take it](https://grant-accounts.vercel.app/#/g/a0b7070d95aad2351e463c61880b79cb66e30cfd8c604fead556de9ebae9f6b7/pay), then any of the three buttons | The grant's team key is published, so the page signs as the team. Each button builds a real preprod transaction breaking one rule. The scripts fail it, and the page submits it anyway, marked invalid, so the refusal is on the record: the sender forfeits about 2 test ADA of collateral, the page stamps which script said no, and the grant keeps every lovelace. |
| Open the [milestone grant](https://grant-accounts.vercel.app/#/g/344018185ba7ad5dc32eb5b941f5e9e4398ea95f5208e4aa22008fef3f4aa8c3) | 150 ADA with 100 ADA locked until the funder released 60 of it. In between, a 28 ADA payment that reached 3 ADA into the locked part was refused on chain by `tranche_floor`. |
| Open the [committee grant](https://grant-accounts.vercel.app/#/g/42b9035548503ab56e277d4a0e375ddbafb2ce1565e6309f890158675282ea62) | Owned by a 2-of-3 multisig: two of its keys approved the opening, two others approved the close, and the refund went back in full. |
| [Open your own grant](https://grant-accounts.vercel.app/#/open) with a CIP-30 wallet on preprod | Three transactions, then an audit page that needs only the last one's hash. |

## The business

- **Who pays:** whoever hands out the money, not the grantee. Cardano funds a lot of small teams: Project Catalyst's Fund 14 alone put about 20M ADA into 131 proposals ([fund parameters](https://docs.projectcatalyst.io/previous-funds/fund14-docs/fund-basics/fund-parameters)), and the newer foundation grant pilots already split payments into tranches tied to targets. Add DAO grant committees and protocols paying contributors from a treasury.
- **How it earns:** 2 ADA per grant plus 1% of every ADA paid in, sent to the operator in the same transaction. My validator (`grant_guard`) refuses an opening or a top-up that skips or underpays it, so the fee can't be routed around. The live grant paid 7 ADA when it opened with 500. A round the size of Fund 14 run through grant accounts would pay about 200,000 ADA.
- **Why a funder pays 1% instead of using a free multisig:** a multisig makes the committee sign every payment, so either the committee does the team's bookkeeping or it hands over the whole grant at once. Here the team pays its own invoices without asking, the rules make overspending impossible rather than reportable, the funder can still take back what's left, and the public gets an audit page instead of a quarterly report.
- **Why now:** since 2025 Cardano's own treasury pays its vendors through audited smart contracts with milestones and a way to sweep unspent funds back ([Intersect](https://docs.intersectmbo.org/cardano-facilitation-services/cardano-budget/intersect-administration-services/2025-treasury-withdrawal-smart-contracts)). That control exists for the one big treasury and its administrator. Every smaller funder still sends grants to a plain wallet and reads reports. This is the self-serve version for them.

## How it works

One grant is up to four things, and two of them are my code:

1. **The account** is the [contracts-library](https://github.com/input-output-hk/contracts-library) Smart wallet (v0.2.0, unmodified) holding a `GRANT` token, with the library's three stock spender scripts: `lovelace_spending_limit` (per payment), `lovelace_spending_period_limit` (per week, running total in the datum) and `full_recipient_allow_list` (payees, change included).
2. **The team** (keys and threshold) lives in a library Settings instance that only the funder can change, by proposing and then applying after the delay.
3. **`grant_guard`** ([on-chain/validators/grant_guard.ak](on-chain/validators/grant_guard.ak)) is mine. It is the account's admin and its only depositor: it takes the protocol fee, refuses any reconfiguration, and lets the funder close only by sending every lovelace back to the refund address. Fee terms and a pause flag sit in a second Settings instance, read only when money comes in.
4. **`tranche_floor`** ([on-chain/validators/tranche_floor.ak](on-chain/validators/tranche_floor.ak)) is mine too, and optional: a fourth spender that refuses any payment leaving the account below a locked amount. The amount lives in a third Settings instance only the funder can change, so releasing a milestone is announced on chain and applies after the delay.

The funder can be one key or a committee: a 2-of-3 (or any m-of-n) native multisig owns the grant, and any m of its keys open, release, change the team and close; one key alone cannot ([committee.integration.test.ts](off-chain/src/committee.integration.test.ts)).

The opening transaction carries the grant's whole description as metadata (label 7182), so the audit page rebuilds everything from public chain data: [off-chain/src/history.ts](off-chain/src/history.ts). Limits are lovelace only. The full protocol is in [spec/grant.md](spec/grant.md).

## Security

Nineteen attacks, each with a test: overspending one payment or one week, paying someone off the list, forging the week's running total, straddling two weeks, changing the team from inside it, rushing a change past its delay, skipping or underpaying the fee, forged fee settings, double satisfaction across grants, redirecting the refund, five against milestone tranches (spending into the locked part, spending an announced release early, forged release settings, decoy outputs, unregistering the floor), and acting for a committee funder with too few keys. Fee, refund and floor arithmetic have property tests. The list, the scripts that stop each one, the tests and the honest limits are in [SECURITY.md](SECURITY.md).

## On preprod

The live grant ([deployments/preprod-showcase.json](deployments/preprod-showcase.json)): 500 ADA, two 15 ADA payments, and six refused attempts on chain: three sent by the showcase script, three from the hosted page.

| Item | Value |
|---|---|
| Opening transaction (the audit link) | [`a0b7070d…e9f6b7`](https://preprod.cexplorer.io/tx/a0b7070d95aad2351e463c61880b79cb66e30cfd8c604fead556de9ebae9f6b7) |
| Grant account address (holds 470 ADA and the GRANT token) | [`addr_test1wq85jxzk…gjxyehc`](https://preprod.cexplorer.io/address/addr_test1wq85jxzk9f9crwpchl6ars6kmqx454nqy53aqqhgazm404gjxyehc) |
| Grant account script hash = `GRANT` token policy ID (library Smart wallet) | `0f4918562a4b81b838bff5d1c356d80d5a56602523d002e8e8b757d5` |
| `grant_guard`, Admin role (stake script) | `03ba942a93837e64e8244950d8cf577c1ab21b1f32ce85ccae6bb856` |
| `grant_guard`, DepositGate role (stake script) | `dd7ac04d8444328ad501b40eb0393735d905d2a7cfe36e15cf3de381` |
| `lovelace_spending_limit` (under 20 ADA a payment) | `f634a6a9167c9303c3281281cb9a9512a49c4553020329d319a749c3` |
| `lovelace_spending_period_limit` (40 ADA a week) | `f9483c8dafe63cd58a7d68a7751d6c78d54c8a54ac9362571bf1e876` |
| `full_recipient_allow_list` (two payees) | `e76872524705055bb1cb7e58d8d31191a8b5db5c95e718bd4252c2a1` |
| Team Settings address | [`addr_test1wp72jfz4…gavtx7v`](https://preprod.cexplorer.io/address/addr_test1wp72jfz46hhd4aexkw2ehsxdu30323yfr3m9lt3372fjwvgavtx7v) |
| Team Settings script hash = NFT policy ID | `7ca92455d5eedaf726b3959bc0cde45f1544891c765fae31f2932731` |
| Published team key's address | [`addr_test1qprd7qwh…scw9l8d`](https://preprod.cexplorer.io/address/addr_test1qprd7qwhhe8zdfc9rwhrqs4vxh7tttu96ydj308t97jzg04g500utfac3r6wvsygpnvt57a5ht0edjs0n6ejlwvuytnscw9l8d) |
| Protocol Settings address (fee terms, pause) | [`addr_test1wq5s7ll6…rrgtq8`](https://preprod.cexplorer.io/address/addr_test1wq5s7ll6hyp0fvplj0jc2r73yd9nf4cy4gphecn38897hesrrgtq8), terms in [deployments/preprod-protocol.json](deployments/preprod-protocol.json) |
| Protocol Settings script hash = NFT policy ID | `290f7ffab902f4b03f93e5850fd1234b34d704aa037ce27139cbebe6` |

Every grant gets its own instances of these scripts, parameterised by its seeds and rules; the protocol Settings is shared.

A second grant ran its whole life on preprod: fee taken, payments, refusals, a delayed team change, close and refund. Every step is in [deployments/preprod.json](deployments/preprod.json).

A third grant is paid by milestones ([deployments/preprod-milestones.json](deployments/preprod-milestones.json)): 150 ADA with 100 ADA locked. The team paid the 25 ADA released, tried 28 ADA and `tranche_floor` refused it on chain ([`52c3a0ee…`](https://preprod.cexplorer.io/tx/52c3a0eebe675de9e66ffd3e37e3bc855155b86d61e95089c7c6c1ab0a7758c8)), the funder announced a release down to 40 ADA locked ([`196ca3ca…`](https://preprod.cexplorer.io/tx/196ca3ca3ef7bcb8775c79ad57b21119ce22fcfa295f6341eae2a5753c792da9)), applied it 30 minutes later ([`2c5e3e2a…`](https://preprod.cexplorer.io/tx/2c5e3e2aca9cb3c8ab00425d6fde7379887ba8c3cebc2fd4e3a1eb9a6793f24d)), and the team paid 25 ADA more. Its `tranche_floor` script hash is `e82525a3f34471400a79c7959110ef39d56b89b4fd4250d9788d7575`; its release Settings policy is `e91965c357e5a9258936bd9e6ebe0c06cf6006f748e63a27af640fea`.

A fourth grant is owned by a committee ([deployments/preprod-committee.json](deployments/preprod-committee.json)): a native 2-of-3 multisig is its funder. Keys 1 and 2 approved the opening ([`42b90355…`](https://preprod.cexplorer.io/tx/42b9035548503ab56e277d4a0e375ddbafb2ce1565e6309f890158675282ea62)), the team paid 10 ADA, and keys 1 and 3 closed it and took back the 30 ADA left ([`d7f6a242…`](https://preprod.cexplorer.io/tx/d7f6a2423391f0f925ad8064e6a013ebf146cc76e36bf872396a66df8e080c0b)).

## Run it

Needs Node 22+, [just](https://just.systems), Aiken 1.1 and Docker (for the devnet).

```bash
just build        # contracts, off-chain library, frontend
just test         # Aiken checks, unit tests, devnet end to end
just frontend     # the app on http://localhost:5173, preprod through keyless Koios
```

The frontend takes a provider key and runs without one. Copy [frontend/.env.example](frontend/.env.example) to `frontend/.env.local` and set a Koios token, or a Blockfrost-compatible URL and key (Demeter or Blockfrost); with none set it uses keyless Koios. The CLI reads [off-chain/.env.example](off-chain/.env.example) the same way. To rerun the live grant's script on your own wallet: `npx tsx src/showcase.ts` in `off-chain/`.

Layout: `on-chain/` (Aiken), `off-chain/` (MeshJS library and CLI), `frontend/` (Vite), `devnet/` (Yaci DevKit), `spec/`, `deployments/`. Generated with [cardano-init](https://github.com/input-output-hk/cardano-init).
