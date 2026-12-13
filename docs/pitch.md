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

## 3. The funder pays, on chain. The first buyer is a DAO grant committee.
*Who pays*

- **DAO grant committees** They hand out their own treasury in public and get asked in public where it went. One audit link per grant answers that. A grant owned by a 2-of-3 committee (mine, for the demo) runs on preprod. **The first buyer.**
- **Teams that got a grant** A funded team paying contractors: each contractor sees a budget reserved for them, and the audit link replaces spend reports. Whether a Catalyst grant may pay a 1% fee is Catalyst's call, so teams come second.
- **Protocol treasuries** Protocols paying contributors, who want a budget per team rather than a signature per invoice, and milestones held back until delivered.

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

## 6. 2 ADA per grant plus 1% of every ADA paid in, taken on chain
*How it earns*

The fee goes to the operator **in the same transaction** that funds or tops up the grant. On this deployment my validator, `grant_guard`, refuses an opening or a top-up that skips or underpays it, and refuses all money in if the rate is ever set above 5%. There's no invoice to chase, and the rate can't rise past 5%.

The code is open. What a funder pays for is the hosted app and audit pages, a maintained deployment and, before mainnet, an audit.

The live grant paid 7 ADA when it opened with 500.

| Funder | Paid in | Fee |
|---|---|---|
| The live preprod grant | 500 ADA | 7 ADA |
| A team paying its contractors | 10,000 ADA | 102 ADA |
| A committee grant | 50,000 ADA | 502 ADA |
| A DAO committee, 40 grants a year | 400,000 ADA | 4,080 ADA |

Rates live in the contracts library's Settings. They're read only when money comes in, and the operator can't move, stop or claw back grant money.

## 7. Break-even is about $6M of grants a year
*Unit economics*

- **Per grant** 2 ADA plus 1% of what goes in, paid in the grant's own asset: a stablecoin grant pays in dollars. Cost per grant is close to zero; the funder pays the network fees.
- **Fixed** One maintainer, which I put at $60k a year. A security audit before mainnet, which I estimate at $30k to $60k and would fund with a grant, not from fees.
- **What has to be true** $6M a year is about a fifth of what Cardano's treasury approved for 2025. Grants alone are a stretch; the same account runs payroll and vendor budgets too.

| Grant volume a year | Fee to the operator |
|---|---|
| $1M (ten committees, $100k each) | about $10k |
| $6M | about $60k: one maintainer, break-even |
| $33M (all of the 2025 treasury approvals, ₳264M) | about $330k |

At ADA $0.125 (13 Dec 2026). Fund 14's challenge budgets, 18.6M ADA, are about $2.3M. Sources: Intersect via Bitcoinist, 19 Aug 2025; Coinglass.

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

## 9. Cardano's treasury already pays through smart contracts. Smaller funders can't.
*Why now, why Cardano*

- **The big treasury has it** Since 2025 Cardano's treasury pays vendors through audited smart contracts with milestones and a sweep back of unspent funds. That's for one treasury and its administrator.
- **Smaller funders don't** Catalyst pays by milestone, but each one lands in the team's wallet. DAO committees and funded teams send money to a wallet or sign each invoice. Catalyst's rules return undisbursed money when a project is stopped.
- **The pieces just arrived** The contracts library's Smart wallet, spender scripts and Settings make a grant account under 300 lines of my own on-chain code, not a new wallet. The library is pre-release and, like my code, not yet audited.

Proven elsewhere: on Ethereum, DAOs give teams capped budgets through Safe's allowance module and Zodiac Roles. This brings it to Cardano, with milestones and refunds. Sources: docs.intersectmbo.org, 2025 treasury withdrawal smart contracts; docs.projectcatalyst.io, policy on suspension and termination.

## 10. Start where the community is already asking where the money went
*Getting the first customers*

- **DAO grant committees.** The audit page is the sales tool: their community sees every payment without asking. A committee can already own a grant as a multisig.
- **Funded teams paying contractors.** The team is the funder, so there's no procurement: one person opens a grant in three transactions and sends the contractor the audit link.
- **Grant programmes, after an audit.** A mainnet pilot with one round, milestones on chain, and unspent money swept back at the end.

No customers yet. This is a hackathon build on preprod; the order above is the plan.

## 11. Nobody can take more than the rules allow. Not the team, not me.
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
- **`tranche_floor`** Mine. Holds milestone money back. Offered to the library upstream as PR #4. Plus two stablecoin caps of mine.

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
- **Who asked for this?** Nobody yet: no customers and no letters of intent. That's why the ask is one pilot.
- **What if the team and a contractor collude?** Inside the caps, nothing stops them, and I say so. The funder picks the payees, the weekly cap bounds the loss, milestones hold the rest back, and the funder can close with notice.
- **Why not Intersect's open treasury contracts?** They're built for one treasury, an administrator and set-up per project. A small committee would need its own deployment and audit; here a grant is three transactions.
- **Why not milestone escrow?** Escrow decides when money leaves; once a tranche is out, nothing limits where it goes. This account does both: `tranche_floor` is the milestone lock, inside the payee list and caps.

## 15. Three things would get this to a first paying round
*The ask*

- **Funding for an audit.** It's the one big cost, and the step a funder will rightly ask for before mainnet.
- **An introduction to one DAO grant committee or one funded team** for a mainnet pilot: one grant, real contractors, the audit page shared with their community.
- **Review of `tranche_floor` upstream** (contracts-library-aiken PR #4), so other Smart wallet builders can lock milestone money too.

Robert Moore, solo builder. Built in this hackathon on the contracts library, Aiken and MeshJS.

grant-accounts.vercel.app · The key is public. Try to take the money.

