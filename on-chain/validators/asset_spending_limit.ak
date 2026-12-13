//// asset_spending_limit: the per-payment cap of a stablecoin grant.
////
//// The library's `lovelace_spending_limit`, counting one named asset instead
//// of lovelace. A stateless spender for the library Smart wallet (a withdraw-0
//// script listed in the wallet's `spenders`, so it runs on every payment): the
//// net outflow of `(asset_policy, asset_name)` from the wallet's NFT-bearing
//// UTxOs must stay strictly below `bound`. With `("", "")` it counts lovelace,
//// exactly like the library script.

use aiken/collection/list
use cardano/address.{Credential, Script}
use cardano/assets.{AssetName, Assets, PolicyId, quantity_of}
use cardano/certificate.{Certificate}
use cardano/transaction.{Transaction}
use contracts_library/smart_wallet/checks.{sum_at_credential}
use contracts_library/smart_wallet/withdrawal.{
  Spender, reference_publish, reference_withdraw, stateless_data_valid,
}

/// The net outflow `input - output` of the asset stays strictly below `bound`.
pub fn asset_delta_below_bound(
  input: Assets,
  output: Assets,
  asset_policy: PolicyId,
  asset_name: AssetName,
  bound: Int,
) -> Bool {
  quantity_of(input, asset_policy, asset_name) - quantity_of(
    output,
    asset_policy,
    asset_name,
  ) < bound
}

/// The whole transaction: value on NFT-bearing UTxOs at `wallet`, summed over
/// inputs and outputs (NFT-less outputs at the address are not wallet funds).
pub fn within_asset_spending_limit(
  tx: Transaction,
  wallet: Credential,
  wallet_token_name: AssetName,
  asset_policy: PolicyId,
  asset_name: AssetName,
  bound: Int,
) -> Bool {
  let input = sum_at_credential(
    list.map(tx.inputs, fn(input) { input.output }),
    wallet,
    wallet_token_name,
  )
  let output = sum_at_credential(tx.outputs, wallet, wallet_token_name)
  asset_delta_below_bound(input, output, asset_policy, asset_name, bound)
}

validator asset_spending_limit(
  wallet: Credential,
  wallet_token_name: AssetName,
  asset_policy: PolicyId,
  asset_name: AssetName,
  bound: Int,
) {
  // Stateless, like the library's own spenders: its entry in the wallet's
  // `spenders` map stays the canonical 0, and the rule is the cap.
  withdraw(_redeemer: Data, account: Credential, tx: Transaction) {
    expect Script(own_hash) = account
    reference_withdraw(
      tx,
      wallet,
      wallet_token_name,
      own_hash,
      Spender,
      fn(tx) {
        within_asset_spending_limit(
          tx,
          wallet,
          wallet_token_name,
          asset_policy,
          asset_name,
          bound,
        )
      },
    )
  }

  // The library's reference handler: registered with the canonical 0, and
  // unregistered only when it leaves its wallet (at close), never out of band.
  publish(_redeemer: Data, certificate: Certificate, tx: Transaction) {
    reference_publish(
      certificate,
      tx,
      wallet,
      wallet_token_name,
      Spender,
      stateless_data_valid,
    )
  }

  else(_) {
    fail
  }
}
