# Grant Accounts

![The home page shows the showcase grant's published signing key, then a real preprod transaction signed with it tries to go past the weekly cap and is refused on chain; the app names the script that refused it, lovelace_spending_period_limit](docs/demo.gif)

**This grant's key is public. Try to take the money.**

Grant Accounts keeps grant money on Cardano in a script account that can only move inside the funder's rules: listed payees, a cap per payment and per week, and milestone money locked until the funder releases it. The team pays its own invoices without asking anyone; the funder can stop the grant after notice and take back the rest; anyone can audit it from one link, no wallet needed. The budget can be ADA or a stablecoin.

I published the showcase grant's spending key, so anyone can sign as its team. One of its two payees is the key's own address, so anyone can move up to 40 ADA a week to themselves: that's the rules working. The challenge is to take more, or to pay anyone else. The page sends each failed attempt as an invalid transaction on purpose, so the refusal is on the public record.

New for the contracts-library: `tranche_floor`, a milestone lock any Smart wallet can use, offered upstream as `lovelace_floor` in [contracts-library-aiken#4](https://github.com/input-output-hk/contracts-library-aiken/pull/4) (open), and stablecoin versions of the library's two spending caps, offered in [#5](https://github.com/input-output-hk/contracts-library-aiken/issues/5).

[Demo video (2 min)](docs/demo-video.mp4) · [Try to take the money](https://grant-accounts.vercel.app/#/g/17575c3410dceaa6498dc5317e085abdd17ae3fa9cc5f65028c252e23a1de781/pay) · [Live app (preprod)](https://grant-accounts.vercel.app) · [Threat list](SECURITY.md) · [Script hashes and policy IDs](#on-preprod) · [Pitch deck (PDF)](docs/pitch.pdf), [as text](docs/pitch.md) · [Run it yourself](#run-it)

## Try it

| Try this | Watch what happens |
|---|---|
| Open the [live grant](https://grant-accounts.vercel.app/#/g/17575c3410dceaa6498dc5317e085abdd17ae3fa9cc5f65028c252e23a1de781) | Budget left, this week against the cap, every movement marked Paid or Refused with the script that decided it, each linked to its transaction. No wallet needed. |
| Press [Try to take it](https://grant-accounts.vercel.app/#/g/17575c3410dceaa6498dc5317e085abdd17ae3fa9cc5f65028c252e23a1de781/pay), then any of the three buttons | The grant's team key is published, so the page signs as the team. Each button builds a real preprod transaction breaking one rule. The scripts fail it, and the page submits it anyway, marked invalid, so the refusal is on the record: the sender loses about 2.1 test ADA of collateral (the explorer shows it as the fee, with "collateral taken" at 0), the page shows a receipt naming the script that refused it (the explorer shows only "Script Failed"; the app names the script from the evaluation error it gets while building the transaction), and the grant keeps every lovelace. |
| Open the [milestone grant](https://grant-accounts.vercel.app/#/g/06017f47900eaedd9891dac8b74ce6aef84ab6a47137210f2befe3d926c910d4) | 150 ADA with 100 ADA locked until the funder released 60 of it. In between, a 28 ADA payment that reached 3 ADA into the locked part was refused on chain by `tranche_floor`. |
| Open the [committee grant](https://grant-accounts.vercel.app/#/g/579cc6ec89b216d5ada7df261fbe5c79b434f41d9d0d93669d9c3e531a9b9955) | Owned by a 2-of-3 multisig: two of its keys approved the opening and the notice to close, two others approved the close, and the refund went back in full. |
| Open the [stablecoin grant](https://grant-accounts.vercel.app/#/g/8d8e47bffb85a17c8a6a14a8a44b2c58220ffdf8bb6bff573c05ab0eaa4a0f1d) | 5,000 tUSD, a test token I minted to stand in for a stablecoin, with 4,000 locked. Caps, fee and refusals all in tUSD: 550 tUSD over the cap, an unlisted payee and a dip into the locked tranche were each refused on chain. |
| [Open your own grant](https://grant-accounts.vercel.app/#/open) with a CIP-30 wallet on preprod | Three transactions, then an audit page that needs only the last one's hash. |

## The business

- **Who pays:** whoever funds the account; the team spending from it never does. The first customer I'm going after is Intersect's community hubs programme, run by its Membership & Community Committee. Its 2025 budget line was ₳1.3M to keep 46 local hubs going for four months each ([budget](https://committees.docs.intersectmbo.org/intersect-budget-committee/archive/2025-cardano-budget-proposal-a-cardano-blockchain-ecosystem-budget/innovation-budget)), and the committee's own minutes of 31 March 2026 note "a lack of granular data on spending (e.g., receipts for food/drinks)" and the need to show the community a return ([minutes](https://committees.docs.intersectmbo.org/intersect-membership-community-committee/committee-meeting-notes/2026-meeting-minutes/meeting-minutes-march-31-2026)). A hub budget is this product's exact job: a few local payees (a venue, a caterer), small weekly amounts, the rest back at the end, and one public audit link per hub. After that, other committees and sub-granters that pay out treasury money in small pieces (a grant owned by a 2-of-3 committee, mine for the demo, runs on preprod), then funded teams paying their own contractors. No customers yet, and I haven't spoken to the committee.
- **How it earns:** three ways; the first is live.
  - **The on-chain fee:** 2 ADA per grant plus 1% of what's paid in, in the grant's own asset, sent to the operator in the same transaction. `grant_guard` refuses an opening or a top-up that skips or underpays it, and refuses all money in if the terms ever go above 5% or 10 ADA. ADA a team adds through a payment, or anyone sends straight to the account's address, skips the fee; the operator loses that, never grant money. The code is open, so a funder pays for the audited, maintained deployment and the hosted audit pages. What the operator can and can't do is in [SECURITY.md](SECURITY.md#what-the-operator-can-and-cant-do).
  - **A funder plan** for committees, at $149 a month: audit pages under their name, spending reports and accounting exports. It can be billed the way Squads bills its $49 plan on Solana, through a spending limit on the customer's own account ([Squads pricing](https://docs.squads.so/main/getting-started/pricing)), and a grant account is a spending limit.
  - **Set-up for a whole programme,** such as a hub network: one account per hub, payees and caps loaded from the funder's sheet, a report per round, priced per round.
  - Funders already pay more than 1% for administration: Intersect adds a 3% fee to the treasury withdrawals it administers from 2026 ([Intersect](https://admin-services.docs.intersectmbo.org/administration/administration-fee-framework-for-intersects-2026-budget-process)), and large foundations spend a median 5.9% to 9% of what they give on administration ([Chronicle of Philanthropy](https://www.philanthropy.com/news/private-funds-spend-7-percent-on-administrative-costs-study-finds/)).
- **Break-even:** a grant costs close to nothing to run: the funder pays the network fees and the app is a static site reading a public indexer. The fixed costs are one maintainer, which I put at $60k a year, and an audit before mainnet, which I estimate at $30k to $60k and would fund with a grant. On the 1% fee alone, break-even is about $6M of grants a year, about a tenth of the ₳457M (about $57M at ADA $0.125) of treasury withdrawals Cardano enacted in 2026 by 16 October ([CryptoSlate](https://cryptoslate.com/cardano-has-42-6-million-ada-left-under-its-current-treasury-spending-limit/)). With 20 funders on the plan ($36k a year), it falls to about $2.4M, about 4%.
- **Why not a free multisig, escrow or a wallet:** milestone escrow decides when money leaves; a grant account decides where it goes. A multisig makes the committee sign every invoice. Once an escrow tranche reaches the team, nothing limits where it goes. A wallet hands over everything at once. Here the team pays without asking, off-list and over-cap payments are refused, milestones release on chain after notice, the rest comes back, and every payment is checkable from one link. It doesn't check the work: a listed contractor can be paid for nothing, up to the caps.
- **What the grantee gets:** a funder can't pull the money overnight. Closing, or raising the locked amount, is announced on chain first, and the team keeps paying inside the rules meanwhile.
- **Why now:** Cardano's treasury already pays vendors through audited milestone contracts with a sweep back of unspent funds ([Intersect](https://docs.intersectmbo.org/cardano-facilitation-services/cardano-budget/intersect-administration-services/2025-treasury-withdrawal-smart-contracts)), built for treasury-sized budgets with an administrator. What a vendor or a committee then pays out to its own payees isn't covered by them. The 2027 budget, a proposed ₳520M limit, is open for vote until 9 January 2027 ([Crypto Briefing](https://cryptobriefing.com/cardano-foundation-drep-ama-2027-net-change-limit/)), and the treasury already pays in stablecoins: its 2026 reserve contract had handled 26.1M USDCx and 4.8M USDM by October ([CryptoSlate](https://cryptoslate.com/cardano-shifts-26m-to-usdcx-as-bridge-controls-freeze-payouts/)), which a stablecoin grant account can hold. Here a 5,000 ADA sub-grant gets payees, caps, milestones and a clawback after notice in three transactions. The model is proven on Ethereum, where DAOs give teams capped budgets through Safe's [allowance module](https://help.safe.global/en/articles/40842-set-up-and-use-spending-limits) and [Zodiac Roles](https://github.com/gnosisguild/zodiac-modifier-roles); this brings it to Cardano, with milestones and refunds.

## How it works

One grant is up to four things, and two of them are my code:

1. **The account** is the [contracts-library](https://github.com/input-output-hk/contracts-library) Smart wallet (v0.2.0, unmodified) holding a `GRANT` token, with the library's three stock spender scripts: `lovelace_spending_limit` (per payment), `lovelace_spending_period_limit` (per week, running total in the datum) and `full_recipient_allow_list` (payees, change included). A stablecoin grant swaps the two caps for my ports of them, `asset_spending_limit` and `asset_spending_period_limit` ([on-chain/validators](on-chain/validators)): the same rules, line for line, counted in the budget asset, plus the library's lovelace cap kept small for the ADA that rides along.
2. **The team** (keys and threshold) lives in a library Settings instance that only the funder can change, by proposing and then applying after the delay.
3. **`grant_guard`** ([on-chain/validators/grant_guard.ak](on-chain/validators/grant_guard.ak)) is mine. It is the account's admin and its only depositor: it takes the protocol fee (refusing any terms above its 5% and 10 ADA cap), refuses any reconfiguration, keeps each account to ADA, its own token and its budget asset, and lets the funder close only after notice (the team emptied through its Settings, after the delay) and only by sending everything back to the refund address, ADA and budget asset alike. Fee terms and a pause flag sit in a second Settings instance, read only when money comes in.
4. **`tranche_floor`** ([on-chain/validators/tranche_floor.ak](on-chain/validators/tranche_floor.ak)) is mine too, and optional: a fourth spender that refuses any payment leaving the account below a locked amount, in ADA or in the budget asset. The amount lives in a third Settings instance only the funder can change, so releasing a milestone is announced on chain and applies after the delay. I've offered it to the contracts-library as a general `lovelace_floor` withdrawal script ([input-output-hk/contracts-library-aiken#4](https://github.com/input-output-hk/contracts-library-aiken/pull/4)).

The funder can be one key or a committee: a 2-of-3 (or any m-of-n) native multisig owns the grant, and any m of its keys open, release, change the team and close; one key alone cannot ([committee.integration.test.ts](off-chain/src/committee.integration.test.ts)).

The opening transaction carries the grant's whole description as metadata (label 7182), so the audit page rebuilds everything from public chain data: [off-chain/src/history.ts](off-chain/src/history.ts). A grant's budget is ADA or one named asset such as a stablecoin; caps, milestone floor, fee and refund then all count that asset ([stablecoin.integration.test.ts](off-chain/src/stablecoin.integration.test.ts)). On preprod the stablecoin is tUSD, a test token I minted, with no value. The full protocol is in [spec/grant.md](spec/grant.md).

## Security

Thirty attacks, each with a test: overspending one payment or one week, paying someone off the list, forging the week's running total, straddling two weeks, changing the team from inside it, rushing a change past its delay, skipping or underpaying the fee, forged fee settings, double satisfaction across grants, redirecting the refund, closing without notice, slipping a native token into an account, a negative deposit, five against milestone tranches (spending into the locked part, spending an announced release early, forged release settings, decoy outputs, unregistering the floor), acting for a committee funder with too few keys, raising the fee above the cap, and eight against stablecoin grants (fee or refund in the wrong asset or short, one fee for two grants, a third asset, look-alike tokens hiding outflow, a forged weekly total, the floor met in ADA). Fee, refund, cap and floor arithmetic have property tests. The list, the scripts that stop each one, the tests, what the operator can and can't do, and the honest limits are in [SECURITY.md](SECURITY.md).

One limit to know up front: on preprod the operator can change the fee terms at once, within the 5% and 10 ADA cap, and the terms aren't fixed when a grant opens; a production deployment should add an apply delay. The refusals on the audit pages are attempts the app itself sent as invalid transactions to show the rules working; a real attacker's failed transaction is simply turned away and leaves no record.

Test counts: 169 Aiken tests for the four validators in this repo (`grant_guard`, `tranche_floor` and my two stablecoin ports of the library's caps) (unit and property; the properties also pass at 2,000 runs each), 88 off-chain tests, 7 of which drive whole grants (ADA and stablecoin) and the threat cases end to end on a Yaci devnet, and 21 frontend tests. CI runs all of them, devnet included, on every push. To test the tests, [on-chain/scripts/mutate.mjs](on-chain/scripts/mutate.mjs) breaks the validators one change at a time: 180 mutants, 177 caught, and the 3 left change no behaviour ([on-chain/MUTATION.md](on-chain/MUTATION.md)).

## On preprod

The live grant ([deployments/preprod-showcase.json](deployments/preprod-showcase.json)): 500 ADA, two 15 ADA payments, and three refused attempts on chain, sent by the showcase script: [`4051e5b0…`](https://preprod.cexplorer.io/tx/4051e5b0738ca98333949175b3cc94cd7c438d5acc55e5b60cdb62ee7f3a7a21) refused by `lovelace_spending_limit`, [`0d19d476…`](https://preprod.cexplorer.io/tx/0d19d476e1115556c762937f145f4ca7587cd9773fb38dd5d11ba80f47aacdc5) refused by `full_recipient_allow_list`, [`634ed751…`](https://preprod.cexplorer.io/tx/634ed75136e8f08054183883193135504a20d9f5a884c44b20718164db143d9f) refused by `lovelace_spending_period_limit`. Attempts from the hosted page add to these.

| Item | Value |
|---|---|
| Opening transaction (the audit link) | [`17575c34…1de781`](https://preprod.cexplorer.io/tx/17575c3410dceaa6498dc5317e085abdd17ae3fa9cc5f65028c252e23a1de781) |
| Grant account address | `addr_test1wpsc97w5h45j55qrqpwzp3ncc7vgj963j6efcsr8xcvvaksf9nkxu`: opened with 500 ADA, held 470 ADA after two payments ([`acdcb22c…`](https://preprod.cexplorer.io/tx/acdcb22c6ea57c8269e749039626449a691f6aca89a134b2d167771e0576458b), output 1). The key is public, so it can drift; an explorer's address page may lag behind the chain, so the transaction is the better check. |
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

Four more grants ran on preprod, every step a real transaction: one through its whole life (fee, top-up, refused attacks, payments, a delayed team change, notice and close), one paid by [milestones](https://grant-accounts.vercel.app/#/g/06017f47900eaedd9891dac8b74ce6aef84ab6a47137210f2befe3d926c910d4), one in a [stablecoin](https://grant-accounts.vercel.app/#/g/8d8e47bffb85a17c8a6a14a8a44b2c58220ffdf8bb6bff573c05ab0eaa4a0f1d) and one owned by a [2-of-3 committee](https://grant-accounts.vercel.app/#/g/579cc6ec89b216d5ada7df261fbe5c79b434f41d9d0d93669d9c3e531a9b9955). Each is written up with its transaction hashes and script hashes in [deployments/README.md](deployments/README.md).

## Run it

Needs Node 22+, [just](https://just.systems), Aiken 1.1 and Docker (for the devnet).

```bash
just build        # contracts, off-chain library, frontend
just test         # Aiken checks, unit tests, devnet end to end
just frontend     # the app on http://localhost:5173, preprod through keyless Koios
```

The frontend takes a provider key and runs without one. Copy [frontend/.env.example](frontend/.env.example) to `frontend/.env.local` and set a Koios token, or a Blockfrost-compatible URL and key (Demeter or Blockfrost); with none set it uses keyless Koios. The CLI reads [off-chain/.env.example](off-chain/.env.example) the same way. To rerun the live grant's script on your own wallet: `npx tsx src/showcase.ts` in `off-chain/`.

Layout: `on-chain/` (Aiken), `off-chain/` (MeshJS library and CLI), `frontend/` (Vite), `devnet/` (Yaci DevKit), `spec/`, `deployments/`. Generated with [cardano-init](https://github.com/input-output-hk/cardano-init).

## Team

Robert Moore ([iamrobertmoore](https://github.com/iamrobertmoore)), solo: contracts, off-chain code, app, pitch and video.
