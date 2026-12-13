//// Grant budget accounts: the rules our own validator adds around a library
//// Smart wallet. The wallet, its spender scripts and both Settings instances
//// are the unmodified contracts-library; this module only decides
////
////   - the protocol fee, owed whenever money enters a grant account (at
////     funding, and on every later deposit), in lovelace and in the budget
////     asset, under terms capped by this module, and
////   - the refund, owed to the funder's refund address when an account closes,
////     and only after the funder gave notice: the team was emptied through its
////     Settings, which applies only after the announced delay, and
////   - that a grant account holds ADA, its own token and its budget asset (if
////     the budget is a stablecoin rather than ADA), nothing else.
////
//// A grant account is any UTxO at `Script(h)` holding the token `(h, "GRANT")`.
//// Every check sums over all grant accounts touched by the transaction, so one
//// fee or refund output can never be counted for two accounts.

use aiken/collection/list
use aiken/collection/pairs
use cardano/address.{Address, Script}
use cardano/assets.{AssetName, Assets, PolicyId, lovelace_of, quantity_of}
use cardano/transaction.{Input, Output, Spend, Transaction}
use contracts_library/settings/utils.{get_settings_datum}
use contracts_library/smart_wallet/types.{
  Close, Deposit, SpendRedeemer, UpdatePermissions,
}
use contracts_library/smart_wallet/utils.{get_wallet_config} as wallet_utils

/// Asset name of every grant account's NFT: "GRANT".
pub const grant_token_name: AssetName = "GRANT"

/// The highest fee rate the operator may set: 500 basis points (5%).
pub const max_fee_bps: Int = 500

/// The highest flat fee per grant the operator may set: 10 ADA.
pub const max_flat_fee: Int = 10_000_000

/// The protocol-wide configuration, held as `current` in a library Settings
/// instance (located by its NFT, whose policy is a validator parameter).
pub type GrantProtocol {
  /// Where fees are paid.
  fee_address: Address,
  /// Lovelace owed once per grant, when it is opened.
  flat_fee: Int,
  /// Basis points owed on every lovelace that enters a grant account.
  fee_bps: Int,
  /// While True, no grant can be opened or funded.
  paused: Bool,
}

/// The grant account policy of an output, if it is one.
pub fn account_policy(output: Output) -> Option<PolicyId> {
  when output.address.payment_credential is {
    Script(h) ->
      if quantity_of(output.value, h, grant_token_name) == 1 {
        Some(h)
      } else {
        None
      }
    _ -> None
  }
}

fn spend_redeemer(tx: Transaction, input: Input) -> Option<SpendRedeemer> {
  when pairs.get_first(tx.redeemers, Spend(input.output_reference)) is {
    Some(r) -> {
      let data: Data = r
      if data is SpendRedeemer {
        Some(data)
      } else {
        None
      }
    }
    None -> None
  }
}

/// The value in the grant account output of policy `h`, or nothing.
fn account_output_value(tx: Transaction, h: PolicyId) -> Assets {
  when list.find(tx.outputs, fn(o) { account_policy(o) == Some(h) }) is {
    Some(o) -> o.value
    None -> assets.zero
  }
}

/// The asset a grant's budget is counted in: ADA (`""`, `""`) or one named
/// native asset, such as a stablecoin. Caps, milestone floor, fee and refund
/// all count it.
pub type Budget {
  policy: PolicyId,
  name: AssetName,
}

pub fn is_ada(budget: Budget) -> Bool {
  budget.policy == ""
}

/// Units of the budget asset in `value`; always 0 for an ADA budget, whose
/// money is already counted as lovelace.
pub fn budget_in(value: Assets, budget: Budget) -> Int {
  if is_ada(budget) {
    0
  } else {
    quantity_of(value, budget.policy, budget.name)
  }
}

/// What the transaction does to grant accounts, summed.
pub type Activity {
  /// Accounts opened (their NFT minted).
  opened: Int,
  /// Lovelace placed in newly opened accounts.
  opened_lovelace: Int,
  /// Budget asset placed in newly opened accounts (0 for ADA grants).
  opened_asset: Int,
  /// Lovelace added to existing accounts by deposits.
  deposited: Int,
  /// Budget asset added to existing accounts by deposits.
  deposited_asset: Int,
  /// Lovelace held by accounts being closed.
  closing: Int,
  /// Budget asset held by accounts being closed.
  closing_asset: Int,
  /// An account is being reconfigured (always refused).
  reconfigured: Bool,
}

pub fn activity(tx: Transaction, budget: Budget) -> Activity {
  let opened_policies = tx.mint
    |> assets.policies
    |> list.filter(fn(h) { quantity_of(tx.mint, h, grant_token_name) == 1 })
  let opened_values = list.map(opened_policies, account_output_value(tx, _))
  let start = Activity {
    opened: list.length(opened_policies),
    opened_lovelace: list.foldl(
      opened_values,
      0,
      fn(v, acc) { acc + lovelace_of(v) },
    ),
    opened_asset: list.foldl(
      opened_values,
      0,
      fn(v, acc) { acc + budget_in(v, budget) },
    ),
    deposited: 0,
    deposited_asset: 0,
    closing: 0,
    closing_asset: 0,
    reconfigured: False,
  }
  list.foldl(
    tx.inputs,
    start,
    fn(input, acc) {
      when account_policy(input.output) is {
        None -> acc
        Some(h) -> {
          let held = input.output.value
          when spend_redeemer(tx, input) is {
            Some(Deposit { .. }) -> {
              let after = account_output_value(tx, h)
              let added = lovelace_of(after) - lovelace_of(held)
              let added_asset = budget_in(after, budget) - budget_in(
                held,
                budget,
              )
              // The library already keeps a deposit from shrinking the
              // account; a negative or missing continuation is refused here
              // too, in lovelace and in the budget asset, so it can never
              // offset another account's fee.
              expect added >= 0
              expect added_asset >= 0
              Activity {
                ..acc,
                deposited: acc.deposited + added,
                deposited_asset: acc.deposited_asset + added_asset,
              }
            }
            Some(Close) ->
              Activity {
                ..acc,
                closing: acc.closing + lovelace_of(held),
                closing_asset: acc.closing_asset + budget_in(held, budget),
              }
            Some(UpdatePermissions { .. }) ->
              Activity { ..acc, reconfigured: True }
            _ -> acc
          }
        }
      }
    },
  )
}

/// Units of `(policy, name)` paid to `address` by the transaction's outputs.
/// `("", "")` counts lovelace.
pub fn paid_to(
  tx: Transaction,
  address: Address,
  policy: PolicyId,
  name: AssetName,
) -> Int {
  list.foldl(
    tx.outputs,
    0,
    fn(o, acc) {
      if o.address == address {
        acc + quantity_of(o.value, policy, name)
      } else {
        acc
      }
    },
  )
}

/// The lovelace fee owed for this activity.
pub fn fee_owed(p: GrantProtocol, a: Activity) -> Int {
  a.opened * p.flat_fee + ( a.opened_lovelace + a.deposited ) * p.fee_bps / 10_000
}

/// The fee owed in the budget asset for this activity (0 for ADA grants).
pub fn asset_fee_owed(p: GrantProtocol, a: Activity) -> Int {
  ( a.opened_asset + a.deposited_asset ) * p.fee_bps / 10_000
}

/// Read the protocol configuration from its Settings reference input.
pub fn read_protocol(
  tx: Transaction,
  policy: PolicyId,
  name: AssetName,
) -> GrantProtocol {
  let datum = get_settings_datum(tx, policy, name)
  expect p: GrantProtocol = datum.current
  p
}

/// The operator's fee terms are inside the cap this validator hard-codes. If
/// they are not, I refuse money in rather than charge a capped fee: a funder
/// never pays more than the cap, and never pays under terms nobody meant.
pub fn fee_within_cap(p: GrantProtocol) -> Bool {
  and {
    p.fee_bps >= 0,
    p.fee_bps <= max_fee_bps,
    p.flat_fee >= 0,
    p.flat_fee <= max_flat_fee,
  }
}

/// Money entering grant accounts: the protocol is live, its fee terms are
/// inside the cap, and its fee is paid. The protocol settings are read only
/// then, so a payment or a close never depends on them: the operator cannot
/// hold a funder's refund hostage.
pub fn fee_rule(
  a: Activity,
  tx: Transaction,
  protocol_policy: PolicyId,
  protocol_name: AssetName,
  budget: Budget,
) -> Bool {
  let entering = a.opened > 0 || a.deposited > 0 || a.deposited_asset > 0
  if entering {
    let p = read_protocol(tx, protocol_policy, protocol_name)
    and {
      !p.paused,
      fee_within_cap(p),
      paid_to(tx, p.fee_address, "", "") >= fee_owed(p, a),
      asset_fee_owed(p, a) == 0 || paid_to(
        tx,
        p.fee_address,
        budget.policy,
        budget.name,
      ) >= asset_fee_owed(p, a),
    }
  } else {
    True
  }
}

/// Accounts closing: the refund address receives at least the lovelace and
/// at least the budget asset they held.
pub fn refund_rule(
  a: Activity,
  refund: Address,
  tx: Transaction,
  budget: Budget,
) -> Bool {
  and {
    a.closing == 0 || paid_to(tx, refund, "", "") >= a.closing,
    a.closing_asset == 0 || paid_to(tx, refund, budget.policy, budget.name) >= a.closing_asset,
  }
}

/// Notice before closing: an account may close only once its team Settings
/// holds no members. The funder gets there by proposing an empty team, which
/// applies only after the grant's delay; until then the team keeps paying
/// inside the rules. An empty team can sign nothing, so after notice no
/// payment can race the close.
pub fn notice_rule(
  a: Activity,
  tx: Transaction,
  team_policy: PolicyId,
  team_name: AssetName,
) -> Bool {
  a.closing == 0 || get_wallet_config(tx, team_policy, team_name).members == []
}

/// Every grant account this transaction leaves behind holds only lovelace,
/// its own token and, for a non-ADA budget, the budget asset. Caps, fee and
/// refund count lovelace and the budget asset, so nothing else may enter.
pub fn budget_only_rule(tx: Transaction, budget: Budget) -> Bool {
  list.all(
    tx.outputs,
    fn(o) {
      when account_policy(o) is {
        None -> True
        Some(h) ->
          list.all(
            assets.flatten(assets.without_lovelace(o.value)),
            fn(t) {
              let (policy, name, _) = t
              or {
                policy == h && name == grant_token_name,
                !is_ada(budget) && policy == budget.policy && name == budget.name,
              }
            },
          )
      }
    },
  )
}

/// Was any grant account NFT burned by this transaction?
pub fn closes_an_account(tx: Transaction) -> Bool {
  tx.mint
    |> assets.policies
    |> list.any(fn(h) { quantity_of(tx.mint, h, grant_token_name) < 0 })
}
