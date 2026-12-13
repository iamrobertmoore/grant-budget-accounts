//// asset_spending_period_limit: the per-period cap of a stablecoin grant.
////
//// The library's `lovelace_spending_period_limit`, counting one named asset
//// instead of lovelace: at most `max_spend` units of `(asset_policy,
//// asset_name)` leave the wallet per fixed `interval` (POSIX ms). It keeps the
//// library's state (`SpendingPeriodState { period, acc_spend }` in the
//// wallet's `spenders` map, starting at `{0, 0}`) and the library's rules:
//// periods are `[start, end)` buckets on fixed multiples of `interval`, both
//// validity bounds are finite and inside one period, a later period resets
//// the accumulator, and an earlier one is refused. Only the counted asset
//// differs; with `("", "")` it counts lovelace, exactly like the library.

use aiken/collection/list
use aiken/crypto.{ScriptHash}
use aiken/interval.{Finite}
use cardano/address.{Credential, Script}
use cardano/assets.{AssetName, PolicyId, quantity_of}
use cardano/certificate.{Certificate}
use cardano/transaction.{Transaction}
use contracts_library/smart_wallet/checks.{sum_at_credential}
use contracts_library/smart_wallet/withdrawal.{
  Spender, own_withdrawal_data, own_withdrawal_data_in, reference_publish,
}
use contracts_library/smart_wallet/withdrawal_scripts/lovelace_spending_period_limit_logic.{
  SpendingPeriodState, initial_state_valid, params_valid,
}

/// The end of the `[start, end)` period containing `time`: the next multiple
/// of `interval` strictly greater than `time`.
fn period_end(time: Int, interval: Int) -> Int {
  ( time / interval + 1 ) * interval
}

/// Net outflow of the asset at the wallet: summed input value minus summed
/// output value across the NFT-bearing UTxOs at `wallet`.
pub fn net_asset_outflow(
  tx: Transaction,
  wallet: Credential,
  wallet_token_name: AssetName,
  asset_policy: PolicyId,
  asset_name: AssetName,
) -> Int {
  let input = sum_at_credential(
    list.map(tx.inputs, fn(input) { input.output }),
    wallet,
    wallet_token_name,
  )
  let output = sum_at_credential(tx.outputs, wallet, wallet_token_name)
  quantity_of(input, asset_policy, asset_name) - quantity_of(
    output,
    asset_policy,
    asset_name,
  )
}

/// One payment, line for line the library's `validate_withdraw` with the
/// outflow counted in the asset.
pub fn validate_withdraw(
  tx: Transaction,
  wallet: Credential,
  wallet_token_name: AssetName,
  own_hash: ScriptHash,
  asset_policy: PolicyId,
  asset_name: AssetName,
  interval: Int,
  max_spend: Int,
) -> Bool {
  expect Finite(lower) = tx.validity_range.lower_bound.bound_type
  expect Finite(upper) = tx.validity_range.upper_bound.bound_type
  expect current: SpendingPeriodState = own_withdrawal_data_in(
    tx,
    wallet,
    wallet_token_name,
    own_hash,
  )
  expect next: SpendingPeriodState = own_withdrawal_data(
    tx,
    wallet,
    wallet_token_name,
    own_hash,
  )
  if params_valid(interval, max_spend) {
    let tx_spend = net_asset_outflow(
      tx,
      wallet,
      wallet_token_name,
      asset_policy,
      asset_name,
    )
    let period = period_end(lower, interval)
    let same_period = if tx.validity_range.upper_bound.is_inclusive {
      upper < period
    } else {
      upper <= period
    }
    let same_as_current = current.period == period
    let within_cap = if same_as_current {
      current.acc_spend + tx_spend <= max_spend
    } else {
      tx_spend <= max_spend
    }
    let expected_acc = if same_as_current {
      current.acc_spend + tx_spend
    } else {
      tx_spend
    }
    and {
      same_period,
      period > 0,
      period >= current.period,
      within_cap,
      next.period == period,
      next.acc_spend == expected_acc,
    }
  } else {
    False
  }
}

validator asset_spending_period_limit(
  wallet: Credential,
  wallet_token_name: AssetName,
  asset_policy: PolicyId,
  asset_name: AssetName,
  interval: Int,
  max_spend: Int,
) {
  withdraw(_redeemer: Data, account: Credential, tx: Transaction) {
    expect Script(own_hash) = account
    validate_withdraw(
      tx,
      wallet,
      wallet_token_name,
      own_hash,
      asset_policy,
      asset_name,
      interval,
      max_spend,
    )
  }

  // The library's handler: registered only with usable parameters and the
  // initial state `{0, 0}`; unregistered only when it leaves its wallet.
  publish(_redeemer: Data, certificate: Certificate, tx: Transaction) {
    reference_publish(
      certificate,
      tx,
      wallet,
      wallet_token_name,
      Spender,
      fn(d) { params_valid(interval, max_spend) && initial_state_valid(d) },
    )
  }

  else(_) {
    fail
  }
}
