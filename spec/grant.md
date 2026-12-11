# Grant budget account protocol

## Overview

A **funder** gives a **team** a budget it can spend without asking, under
rules the team cannot change. A grant is one Smart wallet from the
[contracts-library](https://github.com/input-output-hk/contracts-library)
(beta), holding the money and an NFT named `GRANT`. Every payment out of it
must pass three stock spender scripts from the same library:

| Rule             | Library script                    | Check                                      |
|------------------|-----------------------------------|--------------------------------------------|
| Per-payment cap  | `lovelace_spending_limit`         | net lovelace out of the account < cap      |
| Per-period cap   | `lovelace_spending_period_limit`  | lovelace out per fixed period <= cap       |
| Payee list       | `full_recipient_allow_list`       | every output of the payment goes to a listed address |

A grant may also hold part of its money back as **milestone tranches**: a
fourth spender, `tranche_floor` (ours), refuses any payment that would leave
the account with less than a locked amount. The locked amount lives in a third
library Settings instance (the **release Settings**) that only the funder can
change. Releasing a tranche is a Settings change: propose a lower amount, apply
it after the delay.

Who may pay, and how many must sign, lives in a library Settings instance
(the **team Settings**). Only the funder may propose a change to the team, and
a change takes effect only after the Settings apply delay, so the team sees it
coming.

One validator is ours: `grant_guard`. It runs as the wallet's **admin** and as
its only **deposit script**, and enforces the protocol fee, the refund to the
funder at close, and that the rules are never reconfigured.

The protocol's fee terms live in a second library Settings instance (the
**protocol Settings**), owned by the **operator**.

## Actors

| Actor    | Role                                                                          |
|----------|-------------------------------------------------------------------------------|
| Funder   | Opens, tops up and closes grants; proposes and applies team changes and tranche releases. A key, or a committee: a native `atLeast` multisig of keys. |
| Team     | Members of the team Settings; a threshold of them signs each payment.         |
| Payee    | Any address on the grant's payee list.                                        |
| Operator | Owns the protocol Settings: fee address, flat fee, fee in basis points, pause. |
| Anyone   | May top up a grant (paying the fee).                                          |

## Assets

- **Grant NFT**: asset name `GRANT` under the Smart wallet's own policy (one
  policy per grant, one-shot on a seed UTxO). It marks the account UTxO.
- **Team Settings NFT** and **protocol Settings NFT**: the library's Settings
  tokens, one per instance.
- **Release Settings NFT** (grants with tranches only): one per grant.
- **Reference scripts**: the wallet and the three spender scripts, published
  once per grant in four outputs at the grant's **holder address** (the
  funder's payment key with the admin guard as stake credential). The funder
  reclaims them after closing. A grant with tranches publishes a fifth, the
  floor, in the transaction that launches its release Settings.

## Validators

### Library scripts (unmodified)

`smart_wallet`, `settings`, and the three spender scripts above, used as
published by contracts-library v0.2.0. Their parameters:

- Smart wallet: seed UTxO, team Settings policy, wallet token name `GRANT`,
  admin = `Script(hash of grant_guard Admin instance)`.
- Spenders: pinned to the wallet's hash and token name; caps and payee list
  as chosen by the funder at opening.
- Team Settings: seed UTxO, propose and apply both require the funder's key,
  apply delay as chosen at opening. Value: `WalletConfig { members, threshold }`.
- Protocol Settings: value `GrantProtocol { fee_address, flat_fee, fee_bps,
  paused }`, read by `grant_guard` from a reference input located by its NFT.

### `tranche_floor` (withdraw and publish)

Parameters: `wallet: Credential` and `wallet_token_name` (the account it
guards), `settings_policy` and `settings_name` (the release Settings NFT).
Release Settings value: `Tranches { locked: Int }`, propose and apply both
require the funder's key, same apply delay as the team Settings.

- Withdraw: the release Settings is a reference input found by its NFT; the
  lovelace in the transaction's NFT-bearing outputs at the wallet is at least
  `locked`; and its own entry in the wallet datum stays the canonical `0`
  (the library's `reference_withdraw`).
- Publish: the library's `reference_publish` for a stateless spender:
  registered with `0`, unregistered only when it leaves its wallet (close),
  never out of band.

### `grant_guard` (withdraw and publish)

Parameters: `role` (`Admin` or `DepositGate`), `funder: Credential`,
`refund: Address`, `team_policy`, `team_name` (the grant's own team
Settings, which also gives each grant's guard its own hash),
`protocol_policy`, `protocol_name`.

The withdraw handler reads the transaction's **activity**:

- `opened`: GRANT tokens minted (+1 each), and the lovelace locked in each new
  account output (`opened_lovelace`);
- `deposited`: lovelace added by inputs spent with the wallet's `Deposit`
  redeemer (each must be zero or more, and its account output must exist);
- `closing`: lovelace held by inputs spent with `Close`;
- `reconfigured`: any input spent with `UpdatePermissions`.

Rules, all of which must hold:

1. **Fee.** If money enters (`opened > 0` or `deposited > 0`): the protocol
   Settings is read, it is not paused, and its fee address receives at least
   `opened * flat_fee + (opened_lovelace + deposited) * fee_bps / 10000`.
   Otherwise the protocol Settings is not read at all.
2. **No reconfiguring.** No input is spent with `UpdatePermissions`.
3. **ADA only.** Every grant account output holds lovelace and its own GRANT
   token, nothing else.
4. Admin only: the funder authorises (signature, or withdrawal for a script
   funder). If an account closes, notice has been given: the team Settings
   (read by its token under `team_policy`) holds an empty `members` list, and
   the refund address receives at least the lovelace of every closing
   account.

The publish handler allows registration of either instance; it allows the
deposit gate to be unregistered only in a transaction that burns a GRANT
token, and never allows the admin to be unregistered.

## Transactions

1. **Launch protocol** (operator): library `launch` of the protocol Settings.

   A committee funder's credential is its native script's hash. Every funder
   action below then authorises by a zero withdrawal from that script, which
   `required` of its keys sign, instead of a signature; the script's stake
   credential is registered once, in its own transaction before opening.
2. **Open** (funder), three transactions to stay under 16 KB (four with
   tranches):
   1. launch the team Settings; register the admin guard's stake credential;
      put a 2 ADA seed UTxO at the holder address;
      - with tranches: launch the release Settings holding the locked amount
        on a second seed, and publish the floor's reference script at the
        holder address (its own transaction, as the library labels the
        Settings output of a launch);
   2. publish the wallet and spender scripts as reference scripts at the
      holder address;
   3. mint the GRANT NFT on that seed, locking the starting balance, the
      spenders and the deposit gate in the wallet datum; register the
      spenders and the gate; the admin guard is invoked by a zero withdrawal;
      the protocol Settings is a reference input; the fee is paid to the
      operator; the funder signs.
3. **Top up** (anyone): library `Deposit`, the gate runs by zero withdrawal,
   the protocol Settings is a reference input, the fee is paid. A fee below
   the ledger's minimum output is paid as that minimum (1 ADA).
4. **Pay** (team): library spend with the team Settings (and, with
   tranches, the release Settings) as reference input, every spender by zero
   withdrawal, a validity window inside one period,
   signed by a threshold of the team.
5. **Propose / apply team** (funder): library Settings propose, then apply
   after the delay.
5b. **Propose / apply release** (funder, tranches only): library Settings
   propose of a lower `locked`, then apply after the delay.
6. **Notice** (funder): propose an empty team through the team Settings. The
   team keeps paying inside the rules until it applies, after the delay.
6b. **Close** (funder, after the notice has applied): library `Close`; burn
   GRANT; unregister the spenders and the gate; the team Settings as a
   reference input; the admin guard checks the funder's authorisation, the
   empty team and that the refund address receives everything the account
   held.
7. **Reclaim** (funder): spend the holder address outputs back to the funder.

## Invariants

- Money leaves an open grant only through a payment every spender accepts, or
  through close to the funder's refund address.
- A payment never exceeds the per-payment cap; payments in one period never
  exceed the period cap; no payment transaction sends anything to an
  unlisted address.
- With tranches, no payment leaves the account below the locked amount in
  force; an announced release changes nothing until it is applied.
- The team cannot change the rules, the team, the locked amount, or the
  refund address.
- A team change is visible on chain for at least the apply delay before it
  takes effect. Closing is too: it needs the empty team, which is a team
  change.
- An account holds only ADA and its GRANT token.
- Every lovelace that enters a grant pays the fee in force at that moment;
  nothing enters while the protocol is paused.
- Closing never depends on the operator: it reads no protocol Settings and is
  allowed while paused.

## Known limits

- ADA only: a stablecoin grant would need the caps, fee and refund counted
  per asset.
- The payee list must include the address the paying member takes change at,
  because the library checks every output.
- The library's `Close` lets the admin send funds anywhere; `grant_guard`
  narrows that to the refund address.
- The library is pre-release and not audited.
