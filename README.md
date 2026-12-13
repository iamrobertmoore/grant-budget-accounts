# Grant Accounts

![The home page shows the showcase grant's published signing key, then a real preprod transaction signed with it tries to go past the weekly cap and is refused on chain by lovelace_spending_period_limit](docs/demo.gif)

**This grant's key is public. Try to take the money.**

Grant Accounts keeps grant money on Cardano in a script account that can only move inside the funder's rules. I published the showcase grant's spending key, so anyone can sign as its team. A transaction that breaks a rule is refused by the script that owns the rule; the page sends each attempt as an invalid transaction, so the refusal stays on the public record. One of the two listed payees is the key's own address, so anyone can move up to 40 ADA a week to themselves: that's the rules working. The challenge is to take more than that, or to pay anyone else. In real use a failing transaction is simply turned away by the node; the record exists here because the page sends attempts as invalid on purpose.

New for the contracts-library: `tranche_floor`, a milestone lock any Smart wallet can use, offered upstream as `lovelace_floor` in [contracts-library-aiken#4](https://github.com/input-output-hk/contracts-library-aiken/pull/4) (open). The grant protects the team as well as the funder: unlike milestone escrow, the team pays its own invoices with no approval per payment, and the funder can close only after notice on chain, so it can't pull a grant overnight.

[Try to take the money](https://grant-accounts.vercel.app/#/g/17575c3410dceaa6498dc5317e085abdd17ae3fa9cc5f65028c252e23a1de781/pay) · [Live app (preprod)](https://grant-accounts.vercel.app) · [Threat list](SECURITY.md) · [Script hashes and policy IDs](#on-preprod) · [Pitch deck (PDF)](docs/pitch.pdf) · [Run it yourself](#run-it)

Built by Robert Moore, solo.

A grant committee sends a team 500 ADA. Here it lands in a script account: the team pays its own invoices, but only to listed addresses, under a per-payment and a weekly cap, and never from a tranche the funder hasn't released yet. The funder can stop the grant after notice and take back the rest. Anyone can audit it from one link, no wallet needed. Funders pay 2 ADA plus 1% of what they put in; my validator won't let a grant open without it, and won't let money in at all if the rate is ever set above 5%. The budget can be ADA or a stablecoin.

## Try it

| Try this | Watch what happens |
|---|---|
| Open the [live grant](https://grant-accounts.vercel.app/#/g/17575c3410dceaa6498dc5317e085abdd17ae3fa9cc5f65028c252e23a1de781) | Budget left, this week against the cap, every movement marked Paid or Refused with the script that decided it, each linked to its transaction. No wallet needed. |
| Press [Try to take it](https://grant-accounts.vercel.app/#/g/17575c3410dceaa6498dc5317e085abdd17ae3fa9cc5f65028c252e23a1de781/pay), then any of the three buttons | The grant's team key is published, so the page signs as the team. Each button builds a real preprod transaction breaking one rule. The scripts fail it, and the page submits it anyway, marked invalid, so the refusal is on the record: the sender loses about 2.1 test ADA of collateral (the explorer shows it as the fee, with "collateral taken" at 0), the page shows a receipt naming the script that refused it (the explorer shows only "Script Failed"; the app names the script from the evaluation error it gets while building the transaction), and the grant keeps every lovelace. |
| Open the [milestone grant](https://grant-accounts.vercel.app/#/g/0d0041ee4566f7d85f850da5d8df2a84c5805eaaea9eace81e42ef19ee58c129) | 150 ADA with 100 ADA locked until the funder released 60 of it. In between, a 28 ADA payment that reached 3 ADA into the locked part was refused on chain by `tranche_floor`. |
| Open the [committee grant](https://grant-accounts.vercel.app/#/g/4a6f24fd38a0512cc2bfe5ebce31d5586183fadab7aeedf5711c78b889c8612e) | Owned by a 2-of-3 multisig: two of its keys approved the opening and the notice to close, two others approved the close, and the refund went back in full. |
| [Open your own grant](https://grant-accounts.vercel.app/#/open) with a CIP-30 wallet on preprod | Three transactions, then an audit page that needs only the last one's hash. |

## The business

- **Who pays:** whoever funds the account; the team spending from it never pays. The first buyers are funders too small for bespoke treasury contracts: teams funded by Project Catalyst paying their own contractors out of the grant (there the team is the funder, and its contractors never pay), DAO grant committees, and protocols paying contributors from a treasury. Catalyst's Fund 14 alone put 18.6M ADA into challenge budgets and funded 131 proposals ([fund parameters](https://docs.projectcatalyst.io/previous-funds/fund14-docs/fund-basics/fund-parameters), [results](https://forum.cardano.org/t/the-moment-weve-all-been-waiting-for-fund14-results-are-live/150420)).
- **How it earns:** 2 ADA per grant plus 1% of every ADA paid in, sent to the operator in the same transaction. On this deployment my validator (`grant_guard`) refuses an opening or a top-up that skips or underpays it (ADA a team adds through a payment transaction skips it; the operator loses that fee, never grant money). The rate is capped in `grant_guard` itself: if the fee terms ever go above 5% or 10 ADA flat, it refuses all money in, so the operator can't raise the fee past that on anyone; grants already open still pay and close. On preprod the operator can still change the rate within the cap at once; a production deployment should add an apply delay. A stablecoin grant pays the 1% in the stablecoin. The live grant paid 7 ADA when it opened with 500. The code is open, so what a funder pays for is the hosted app and audit pages, a maintained deployment and, before mainnet, an audit. The rates live in a protocol Settings that only touches money coming in; what the operator can and can't do is in [SECURITY.md](SECURITY.md#what-the-operator-can-and-cant-do).
- **What it costs to run:** close to nothing per grant. The funder pays the transaction fees, and the app is a static site reading a public indexer. The one big cost is a security audit, which I'd fund with a grant, the way most Cardano tooling is audited, rather than out of fees. After that, every 1M ADA of grants pays 10,000 ADA (for scale, not a forecast). If the audit were paid from fees instead, at an assumed 50,000 ADA, it would pay back after 5M ADA of grants, about ten DAO committees running 400,000 ADA each for a year and a quarter.
- **Why not milestone escrow, a multisig or a plain wallet:** escrow controls when money leaves; once a tranche reaches the team's wallet, nothing limits where it goes. A multisig makes the committee sign every payment. A plain wallet hands over everything at once. Here the team pays its own invoices without asking, payments off the payee list or over a cap are refused, milestones release on chain after notice, the funder can take back what's left, and anyone can check every payment against the rules from one link. What it doesn't do is check the work: a listed contractor can be paid for nothing, up to the caps, so the funder chooses the payees with care.
- **What the grantee gets:** a funder can't pull the money overnight. Closing takes notice on chain, as long as the grant's delay, and the team keeps paying inside the rules until it runs out. The funder can also raise the locked amount, which freezes spending without closing, but that is announced on chain first too.
- **Why now:** Cardano's treasury already pays its vendors through audited smart contracts with milestones and a way to sweep unspent funds back ([Intersect](https://docs.intersectmbo.org/cardano-facilitation-services/cardano-budget/intersect-administration-services/2025-treasury-withdrawal-smart-contracts)), and Catalyst's own rules return undisbursed money when a project is stopped ([termination policy](https://docs.projectcatalyst.io/current-fund/general-information/policy-on-suspension-and-termination-of-catalyst-grants/termination-by-the-fund-operator)). Catalyst itself pays by milestone, but each milestone lands in the team's wallet. Those treasury contracts are written and audited for treasury-sized budgets. A 5,000 ADA sub-grant gets payees, caps, milestones and a clawback after notice here in three transactions, with no contract work of its own. This is the self-serve version.

## How it works

One grant is up to four things, and two of them are my code:

1. **The account** is the [contracts-library](https://github.com/input-output-hk/contracts-library) Smart wallet (v0.2.0, unmodified) holding a `GRANT` token, with the library's three stock spender scripts: `lovelace_spending_limit` (per payment), `lovelace_spending_period_limit` (per week, running total in the datum) and `full_recipient_allow_list` (payees, change included). A stablecoin grant swaps the two caps for mine, `asset_spending_limit` and `asset_spending_period_limit` ([on-chain/validators](on-chain/validators)): the same rules, line for line, counted in the budget asset, plus the library's lovelace cap kept small for the ADA that rides along.
2. **The team** (keys and threshold) lives in a library Settings instance that only the funder can change, by proposing and then applying after the delay.
3. **`grant_guard`** ([on-chain/validators/grant_guard.ak](on-chain/validators/grant_guard.ak)) is mine. It is the account's admin and its only depositor: it takes the protocol fee (refusing any terms above its 5% and 10 ADA cap), refuses any reconfiguration, keeps each account to ADA, its own token and its budget asset, and lets the funder close only after notice (the team emptied through its Settings, after the delay) and only by sending everything back to the refund address, ADA and budget asset alike. Fee terms and a pause flag sit in a second Settings instance, read only when money comes in.
4. **`tranche_floor`** ([on-chain/validators/tranche_floor.ak](on-chain/validators/tranche_floor.ak)) is mine too, and optional: a fourth spender that refuses any payment leaving the account below a locked amount, in ADA or in the budget asset. The amount lives in a third Settings instance only the funder can change, so releasing a milestone is announced on chain and applies after the delay. I've offered it to the contracts-library as a general `lovelace_floor` withdrawal script ([input-output-hk/contracts-library-aiken#4](https://github.com/input-output-hk/contracts-library-aiken/pull/4)).

The funder can be one key or a committee: a 2-of-3 (or any m-of-n) native multisig owns the grant, and any m of its keys open, release, change the team and close; one key alone cannot ([committee.integration.test.ts](off-chain/src/committee.integration.test.ts)).

The opening transaction carries the grant's whole description as metadata (label 7182), so the audit page rebuilds everything from public chain data: [off-chain/src/history.ts](off-chain/src/history.ts). A grant's budget is ADA or one named asset such as a stablecoin; caps, milestone floor, fee and refund then all count that asset ([stablecoin.integration.test.ts](off-chain/src/stablecoin.integration.test.ts)). On preprod the stablecoin is tUSD, a test token I minted, with no value. The full protocol is in [spec/grant.md](spec/grant.md).

## Security

Thirty attacks, each with a test: overspending one payment or one week, paying someone off the list, forging the week's running total, straddling two weeks, changing the team from inside it, rushing a change past its delay, skipping or underpaying the fee, forged fee settings, double satisfaction across grants, redirecting the refund, closing without notice, slipping a native token into an account, a negative deposit, five against milestone tranches (spending into the locked part, spending an announced release early, forged release settings, decoy outputs, unregistering the floor), acting for a committee funder with too few keys, raising the fee above the cap, and eight against stablecoin grants (fee or refund in the wrong asset or short, one fee for two grants, a third asset, look-alike tokens hiding outflow, a forged weekly total, the floor met in ADA). Fee, refund, cap and floor arithmetic have property tests. The list, the scripts that stop each one, the tests, what the operator can and can't do, and the honest limits are in [SECURITY.md](SECURITY.md).

Test counts: 169 Aiken tests for my four validators (unit and property; the properties also pass at 2,000 runs each), 88 off-chain tests, 7 of which drive whole grants (ADA and stablecoin) and the threat cases end to end on a Yaci devnet, and 21 frontend tests. CI runs all of them, devnet included, on every push. To test the tests, [on-chain/scripts/mutate.mjs](on-chain/scripts/mutate.mjs) breaks the validators one change at a time: 180 mutants, 177 caught, and the 3 left change no behaviour ([on-chain/MUTATION.md](on-chain/MUTATION.md)).

## On preprod

The live grant ([deployments/preprod-showcase.json](deployments/preprod-showcase.json)): 500 ADA, two 15 ADA payments, and three refused attempts on chain, sent by the showcase script: [`4051e5b0…`](https://preprod.cexplorer.io/tx/4051e5b0738ca98333949175b3cc94cd7c438d5acc55e5b60cdb62ee7f3a7a21) refused by `lovelace_spending_limit`, [`0d19d476…`](https://preprod.cexplorer.io/tx/0d19d476e1115556c762937f145f4ca7587cd9773fb38dd5d11ba80f47aacdc5) refused by `full_recipient_allow_list`, [`634ed751…`](https://preprod.cexplorer.io/tx/634ed75136e8f08054183883193135504a20d9f5a884c44b20718164db143d9f) refused by `lovelace_spending_period_limit`. Attempts from the hosted page add to these.

| Item | Value |
|---|---|
| Opening transaction (the audit link) | [`17575c34…1de781`](https://preprod.cexplorer.io/tx/17575c3410dceaa6498dc5317e085abdd17ae3fa9cc5f65028c252e23a1de781) |
| Grant account address | `addr_test1wpsc97w5h45j55qrqpwzp3ncc7vgj963j6efcsr8xcvvaksf9nkxu` (it opened with 500 ADA; the key is public, so the balance drifts) |
| Grant account script hash = `GRANT` token policy ID (library Smart wallet) | `6182f9d4bd692a5003005c20c678c79889175196b29c40673618ceda` |
| `grant_guard`, Admin role (stake script) | `27348b8b35fd0f2915c1e3022da4789e2f1a0b37bae9ec0d12ac64af` |
| `grant_guard`, DepositGate role (stake script) | `a374f65f59f4b2348f9c0351841bf4f086c93e5b570b1dd38a68beb2` |
| `lovelace_spending_limit` (under 20 ADA a payment) | `2edabe27a8da8087cbad0f62f26ab1e8ea866011360ff38ba35beb7b` |
| `lovelace_spending_period_limit` (40 ADA a week) | `99a86b90c2e96ff80e03d1ed682b29919b63aaedb980c732db6ede6f` |
| `full_recipient_allow_list` (two payees) | `b2a50c2a96344cc5072b54ed90a9209de6bfdcde0fdfe7ee22ee77b7` |
| Team Settings address | `addr_test1wq7vrr6f4fuuwh0jpmgt29wxnnu6wtmjdtv3p5vj292cdlgmanw7h` |
| Team Settings script hash = NFT policy ID | `3cc18f49aa79c75df20ed0b515c69cf9a72f726ad910d192515586fd` |
| Published team key's address | [`addr_test1qzrpp6…st2urrs`](https://preprod.cexplorer.io/address/addr_test1qzrpp6nf57499st29ggxjkd4ddld53ynlgwaqj4l3cumqy4g500utfac3r6wvsygpnvt57a5ht0edjs0n6ejlwvuytnst2urrs) |
| Protocol Settings address (fee terms, pause) | [`addr_test1wq5s7ll6…rrgtq8`](https://preprod.cexplorer.io/address/addr_test1wq5s7ll6hyp0fvplj0jc2r73yd9nf4cy4gphecn38897hesrrgtq8), terms in [deployments/preprod-protocol.json](deployments/preprod-protocol.json) |
| Protocol Settings script hash = NFT policy ID | `290f7ffab902f4b03f93e5850fd1234b34d704aa037ce27139cbebe6` |

Every grant gets its own instances of these scripts, parameterised by its seeds and rules; the protocol Settings is shared.

A second grant ran its whole life on preprod: fee taken, a top-up, five refused attacks, payments, a delayed team change, a close refused before notice, notice given, close and refund ([`d59510d5…`](https://preprod.cexplorer.io/tx/d59510d5db77542e0c688f4f6f7a9ade0594d510195c877a895ca3bb1a363624)). Every step is in [deployments/preprod.json](deployments/preprod.json).

A third grant is paid by milestones ([deployments/preprod-milestones.json](deployments/preprod-milestones.json)): 150 ADA with 100 ADA locked. The team paid the 25 ADA released, tried 28 ADA and `tranche_floor` refused it on chain ([`82fafa98…`](https://preprod.cexplorer.io/tx/82fafa9833b515afef6579be06536a2ee9e7400ce50b6f221e6a52694ea313b4)), the funder announced a release down to 40 ADA locked ([`c81f8257…`](https://preprod.cexplorer.io/tx/c81f8257d34560989743b16fa6be082354060c2987012124fd9e5b4f30ed3b51)), applied it 30 minutes later ([`a810a362…`](https://preprod.cexplorer.io/tx/a810a3625bdec829e81ea64cdc9ca509e0a0b76f7b425f999507a0b8a74b1f1a)), and the team paid 25 ADA more ([`4d04217d…`](https://preprod.cexplorer.io/tx/4d04217d93142300f5f8533018c0eed6e2217e0f614553862bc99db0f24c62a3)). Its `tranche_floor` script hash is `e4e2f6bcb132e5b3205e491479ba02c6ff950f1c10e7415444f00332`; its release Settings policy is `ea28cdcf93914bfdc1eb0e6b943e9d21e27c4a5762634c50015133fa`.

A fourth grant is owned by a committee ([deployments/preprod-committee.json](deployments/preprod-committee.json)): a native 2-of-3 multisig is its funder. Keys 1 and 2 approved the opening ([`4a6f24fd…`](https://preprod.cexplorer.io/tx/4a6f24fd38a0512cc2bfe5ebce31d5586183fadab7aeedf5711c78b889c8612e)), the team paid 10 ADA, keys 1 and 2 gave notice to close ([`aa8afdb3…`](https://preprod.cexplorer.io/tx/aa8afdb3c8296d65ef107f6db6d27c85e98ae4c35057a3a2083c064208ff3a29)), and after it ran out keys 1 and 3 closed it and took back the 30 ADA left ([`eeda8f64…`](https://preprod.cexplorer.io/tx/eeda8f64b7b4689c69bc11482e00b4b2d6ab3fa1d8083bc8205516d63adc7410)).

The grants opened before close needed notice are kept in [deployments/v1](deployments/v1).

## Run it

Needs Node 22+, [just](https://just.systems), Aiken 1.1 and Docker (for the devnet).

```bash
just build        # contracts, off-chain library, frontend
just test         # Aiken checks, unit tests, devnet end to end
just frontend     # the app on http://localhost:5173, preprod through keyless Koios
```

The frontend takes a provider key and runs without one. Copy [frontend/.env.example](frontend/.env.example) to `frontend/.env.local` and set a Koios token, or a Blockfrost-compatible URL and key (Demeter or Blockfrost); with none set it uses keyless Koios. The CLI reads [off-chain/.env.example](off-chain/.env.example) the same way. To rerun the live grant's script on your own wallet: `npx tsx src/showcase.ts` in `off-chain/`.

Layout: `on-chain/` (Aiken), `off-chain/` (MeshJS library and CLI), `frontend/` (Vite), `devnet/` (Yaci DevKit), `spec/`, `deployments/`. Generated with [cardano-init](https://github.com/input-output-hk/cardano-init).
