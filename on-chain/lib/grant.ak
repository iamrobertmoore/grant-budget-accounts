//// Grant budget accounts: the rules our own validator adds around a library
//// Smart wallet. The wallet, its spender scripts and both Settings instances
//// are the unmodified contracts-library; this module only decides
////
////   - the protocol fee, owed whenever lovelace enters a grant account
////     (at funding, and on every later deposit), and
////   - the refund, owed to the funder's refund address when an account closes,
////     and only after the funder gave notice: the team was emptied through its
////     Settings, which applies only after the announced delay, and
////   - that a grant account holds ADA and its own token, nothing else.
////
//// A grant account is any UTxO at `Script(h)` holding the token `(h, "GRANT")`.
//// Every check sums over all grant accounts touched by the transaction, so one
//// fee or refund output can never be counted for two accounts.

use aiken/collection/list
use aiken/collection/pairs
use cardano/address.{Address, Script}
use cardano/assets.{AssetName, PolicyId, lovelace_of, quantity_of}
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

/// Lovelace in the grant account output of policy `h`, or 0.
fn account_output_lovelace(tx: Transaction, h: PolicyId) -> Int {
  when list.find(tx.outputs, fn(o) { account_policy(o) == Some(h) }) is {
    Some(o) -> lovelace_of(o.value)
    None -> 0
  }
}

/// What the transaction does to grant accounts, summed.
pub type Activity {
  /// Accounts opened (their NFT minted).
  opened: Int,
  /// Lovelace placed in newly opened accounts.
  opened_lovelace: Int,
  /// Lovelace added to existing accounts by deposits.
  deposited: Int,
  /// Lovelace held by accounts being closed.
  closing: Int,
  /// An account is being reconfigured (always refused).
  reconfigured: Bool,
}

pub fn activity(tx: Transaction) -> Activity {
  let opened_policies = tx.mint
    |> assets.policies
    |> list.filter(fn(h) { quantity_of(tx.mint, h, grant_token_name) == 1 })
  let opened = list.length(opened_policies)
  let opened_lovelace = list.foldl(
    opened_policies,
    0,
    fn(h, acc) { acc + account_output_lovelace(tx, h) },
  )
  list.foldl(
    tx.inputs,
    Activity {
      opened,
      opened_lovelace,
      deposited: 0,
      closing: 0,
      reconfigured: False,
    },
    fn(input, acc) {
      when account_policy(input.output) is {
        None -> acc
        Some(h) ->
          when spend_redeemer(tx, input) is {
            Some(Deposit { .. }) -> {
              let added = account_output_lovelace(tx, h) - lovelace_of(
                input.output.value,
              )
              // The library already keeps a deposit from shrinking the
              // account; a negative or missing continuation is refused here
              // too, so it can never offset another account's fee.
              expect added >= 0
              Activity { ..acc, deposited: acc.deposited + added }
            }
            Some(Close) ->
              Activity {
                ..acc,
                closing: acc.closing + lovelace_of(input.output.value),
              }
            Some(UpdatePermissions { .. }) ->
              Activity { ..acc, reconfigured: True }
            _ -> acc
          }
      }
    },
  )
}

/// Lovelace paid to `address` by the transaction's outputs.
pub fn paid_to(tx: Transaction, address: Address) -> Int {
  list.foldl(
    tx.outputs,
    0,
    fn(o, acc) {
      if o.address == address {
        acc + lovelace_of(o.value)
      } else {
        acc
      }
    },
  )
}

/// The fee owed for this activity.
pub fn fee_owed(p: GrantProtocol, a: Activity) -> Int {
  a.opened * p.flat_fee + ( a.opened_lovelace + a.deposited ) * p.fee_bps / 10_000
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
) -> Bool {
  let entering = a.opened > 0 || a.deposited > 0
  if entering {
    let p = read_protocol(tx, protocol_policy, protocol_name)
    and {
      !p.paused,
      fee_within_cap(p),
      paid_to(tx, p.fee_address) >= fee_owed(p, a),
    }
  } else {
    True
  }
}

/// Accounts closing: the refund address receives at least what they held.
pub fn refund_rule(a: Activity, refund: Address, tx: Transaction) -> Bool {
  a.closing == 0 || paid_to(tx, refund) >= a.closing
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

/// Every grant account this transaction leaves behind holds only ADA and its
/// own token. Caps, fee and refund count lovelace, so nothing else may enter.
pub fn ada_only_rule(tx: Transaction) -> Bool {
  list.all(
    tx.outputs,
    fn(o) {
      when account_policy(o) is {
        None -> True
        Some(_) ->
          list.length(assets.flatten(assets.without_lovelace(o.value))) == 1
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
