# Grant Accounts: pitch

The text of [pitch.pdf](pitch.pdf), slide by slide.

## 1. Grant money that can only move inside the funder's rules
*Grant Accounts · Cardano*

The team pays its own invoices. The scripts refuse anything else. Anyone can audit every payment from one link. The live grant's signing key is public: try to take it.

Robert Moore · Cardano DevX hackathon, December 2026 · grant-accounts.vercel.app

## 2. Funders hand small teams a lot of ADA, then wait for a report
*The problem*

- **18.6M ADA** Project Catalyst Fund 14's challenge budgets, across **131 funded proposals**. Each is paid out to the team, a milestone at a time.

**Send it to a wallet**, all at once or a milestone at a time, and read reports later. Once it lands, nothing limits where it goes.

**Keep it in a multisig** and sign every invoice. The committee becomes the team's bookkeeper.

Sources: docs.projectcatalyst.io, Fund 14 parameters; Cardano Forum, Fund 14 results.

## 3. The funder pays, on chain. First customer to win: Intersect's community hubs.
*Who pays*

- **Intersect's community hubs** ₳1.3M in the 2025 budget kept 46 local hubs going. The committee's minutes (31 Mar 2026) note “a lack of granular data on spending.” Each hub's audit page is that data, and the caps act before money moves. **The first customer I'm going after.**
- **Committees and sub-granters** Anyone paying out treasury money in small pieces, asked in public where it went. One audit link per grant answers that. A grant owned by a 2-of-3 committee (mine, for the demo) runs on preprod.
- **Teams that got a grant** A funded team paying contractors or a protocol paying contributors: a budget per payee instead of a signature per invoice, milestones held back until delivered.

All three are funders too small for bespoke treasury contracts and too careful for a plain wallet. The team spending from the account never pays.

## 4. One grant account. Rules set once, enforced on every payment.
*The product*

- **The funder** (a key or an m-of-n committee) sets the payees, a cap per payment, a cap per week and what stays locked until a milestone, in ADA or a stablecoin.
- **The team** pays without asking anyone, inside those rules. It can't be cut off without notice on chain.
- **Anyone** audits it from one transaction hash. No wallet, no login.

## 5. I published the team's key. Nobody has taken more than the rules allow.
*Proof, on preprod*

Anyone can sign as the team. The page's three attack buttons each build a real transaction that breaks one rule. The script that owns the rule refuses it, and the page sends it as an invalid transaction so the refusal stays on the public record.

One of the two listed payees is the key's own address, so anyone can move 40 ADA a week to themselves. That's the rules working. Taking more is the challenge.

## 6. Three ways to earn. The first is on chain today.
*How it earns*

**1. The fee, live on preprod.** 2 ADA per grant plus 1% of what's paid in, sent to the operator in the same transaction. `grant_guard` refuses an opening that skips it, and all money in if the terms go above 5% or 10 ADA.

**2. A funder plan, $49 a month,** Squads' price for multisig teams on Solana: audit pages under the funder's name, reports, exports. Squads bills through a spending limit on the customer's account; a grant account is one.

**3. Set-up for a programme.** A hub network: one account per hub, payees and caps from the funder's sheet, a report per round.

| Funder | Paid in | Fee |
|---|---|---|
| The live preprod grant | 500 ADA | 7 ADA |
| A team paying its contractors | 10,000 ADA | 102 ADA |
| A committee grant | 50,000 ADA | 502 ADA |
| A DAO committee, 40 grants a year | 400,000 ADA | 4,080 ADA |

Rates live in the contracts library's Settings. They're read only when money comes in, and the operator can't move, stop or claw back grant money. Source: docs.squads.so, pricing.

## 7. Break-even is $20k a year. Four named programmes' fees alone cover it.
*Unit economics*

- **Funders already pay more** Intersect adds 3% to the treasury withdrawals it administers. Large private foundations spend 5.9% to 9% on administration.
- **Fixed** One part-time maintainer, $20k a year: running it costs almost nothing, and sales and support are me. An audit, $30k to $60k, funded by a grant.
- **Per hub** A ₳28k hub pays ₳285 ($36). Signing 40 invoices at 15 minutes and $50 an hour: $500 (my assumption).

| Named programme (public budget) | A year | 1% fee |
|---|---|---|
| Intersect community hubs | ₳1.3M | ₳13k |
| Intersect Open Source Committee (₳4.6M over 18 months) | ₳3.1M | ₳31k |
| Cardano Builder DAO (2025) | ₳12M | ₳120k |
| Cardano Foundation Catalyst pilot | ₳2M | ₳20k |
| **All four ($2M of grants a year breaks even on the fee alone)** | **₳18.4M, $2.3M** | **₳184k, $23k** |

**On top, for growth:** 40 funders on the $49 plan ($24k) and four programme set-ups at $4k ($16k).

At ADA $0.125 (13 Dec 2026). Plan and set-up prices are my targets. Sources: Intersect pages; Cardano Cube; crypto.news; Intersect fee framework; Chronicle of Philanthropy; Coinglass.

## 8. Milestone escrow decides when money leaves. A grant account decides where it goes.
*Why pay 1%*

|  | Plain wallet | Committee multisig | Milestone escrow | Grant account |
|---|---|---|---|---|
| Team pays its own invoices | Yes | No, the committee signs each one | Yes, once a tranche is released | Yes |
| Off-list or over-cap payments refused | No | Only by reading every invoice | No, a released tranche is the team's to spend | Yes: per payment, per week, per payee |
| Later tranches held back until a milestone | No | By not signing | Yes | Yes, released on chain after notice |
| Unspent money comes back | If the team agrees | Yes | Only what wasn't released | Yes, the close refunds everything |
| Every payment checkable against rules | No rules to check | No rules to check | Releases only | Yes, from one link |

None of these checks the work. A listed contractor can be paid for nothing, up to the caps, so the funder picks payees with care. 1% of a 50,000 ADA grant is 500 ADA, about $63 today.

## 9. Cardano's treasury already pays through smart contracts. Smaller funders still don't.
*Why now, why Cardano*

- **The big treasury has it** Since 2025 Cardano's treasury pays vendors through audited smart contracts with milestones and a sweep back of unspent funds. That's for one treasury and its administrator.
- **Smaller funders don't** What a committee or a vendor pays out to its own payees isn't covered by those contracts. The 2027 budget, a proposed ₳520M limit, is open for vote until 9 January, and the treasury already pays in USDCx and USDM.
- **The pieces just arrived** The contracts library's Smart wallet, spender scripts and Settings make a grant account under 300 lines of my own on-chain code, not a new wallet. The library is pre-release and, like my code, not yet audited.

Proven elsewhere: on Ethereum, DAOs give teams capped budgets through Safe's allowance module and Zodiac Roles. This brings it to Cardano, with milestones and refunds. Sources: docs.intersectmbo.org, 2025 treasury withdrawal smart contracts; Crypto Briefing, 11 Dec 2026; CryptoSlate, 17 Oct 2026.

## 10. Start where the community is already asking where the money went
*Getting the first customers*

- **Intersect's community hubs, then other committees.** The audit page is the sales tool: the community sees every hub's payments without asking, the receipts the committee says it lacks. A committee can already own a grant as a multisig.
- **Funded teams paying contractors.** The team is the funder, so there's no procurement: one person opens a grant in three transactions and sends the contractor the audit link.
- **Grant programmes, after an audit.** A mainnet pilot with one round, milestones on chain, and unspent money swept back at the end.

No customers yet. I wrote to the committee on 15 Dec asking for a pilot with two or three hubs; no reply yet. This is a hackathon build on preprod; the order above is the plan.

## 11. Built so nobody can take more than the rules allow. Not the team, not me.
*Built to be attacked*

- **30** Attacks on the threat list, each with a test: overspending, unlisted payees, forged datums, skipped fees, fee above the cap, double satisfaction, wrong-asset refunds, early releases.
- **278** Tests: 169 in Aiken with property tests, 88 off-chain (7 run whole grants on a devnet), 21 frontend. Mutation-tested: 177 of 180 deliberate bugs caught, the other 3 change nothing.
- **0** Ways for the operator to move grant money, stop payments or block a close. Fee and pause only touch money coming in.

SECURITY.md lists each attack, the script that stops it and its test, plus the honest limits.

## 12. The contracts library does the wallet. I wrote the grant.
*How it's built*

- **Smart wallet** The account. Three stock spender scripts check every payment: per-payment cap, weekly cap, payee list.
- **Settings** The team, the locked amount and the fee terms. Changes are announced on chain and apply after a delay.
- **`grant_guard`** Mine. Takes the fee under a hard 5% cap, refuses reconfiguration, and lets the funder close only by refunding everything.
- **`tranche_floor`** Mine. Holds milestone money back. Offered to the library upstream as PR #4. Plus two stablecoin caps of mine, offered in issue #5.

contracts-library v0.2.0 · Aiken · MeshJS · Yaci devnet · Koios · github.com/iamrobertmoore/grant-budget-accounts

## 13. From preprod to a first paying round
*Next*

- **Done this week: stablecoin budgets and a fee cap in the validator.** Next, an apply delay on the operator's Settings, so even changes inside the cap are announced first.
- **A mainnet stablecoin.** The scripts take any named asset; choosing which dollar token to support is a listing decision, not new contract code.
- **DAO funders.** `grant_guard` takes any credential as the funder, so a DAO script owning a grant is off-chain work.
- **An audit, then a mainnet pilot** with one funded team and one committee.

## 14. The hard questions, answered
*Questions I expect*

- **Why not fork it and set the fee to zero?** You can: the code is open. The fee buys the audited, maintained deployment and the hosted audit pages. At $100k a year of grants, 1% is $1k, and an audit of your own costs far more.
- **Who asked for this?** Nobody directly, and there are no letters of intent. Intersect's community committee wrote in its own minutes that it lacks granular data on hub spending; that's the first conversation.
- **What if the team and a contractor collude?** Inside the caps, nothing stops them, and I say so. The funder picks the payees, the weekly cap bounds the loss, milestones hold the rest back, and the funder can close with notice.
- **Why not Intersect's open treasury contracts?** They're built for one treasury, an administrator and set-up per project. A small committee would need its own deployment and audit; here a grant is three transactions.
- **Why not milestone escrow?** Escrow decides when money leaves; once a tranche is out, nothing limits where it goes. This account does both: `tranche_floor` is the milestone lock, inside the payee list and caps.

## 15. Three things would get this to a first paying round
*The ask*

- **Funding for an audit.** It's the one big cost, and the step a funder will rightly ask for before mainnet.
- **An introduction to Intersect's Membership & Community Committee** for a mainnet pilot with a few hubs: real venues and caterers, each hub's audit page shared with the community.
- **Review of my two upstream offers** (contracts-library-aiken #4 and #5), so other Smart wallet builders can lock milestone money and cap stablecoins too.

Robert Moore, solo builder. Built in this hackathon on the contracts library, Aiken and MeshJS.

grant-accounts.vercel.app · The key is public. Try to take the money.

