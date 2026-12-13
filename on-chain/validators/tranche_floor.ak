//// tranche_floor: grant money that the team can see but cannot spend until the
//// funder releases it.
////
//// A spender script for the library Smart wallet (a withdraw-0 script listed
//// in the wallet's `spenders`, so it runs on every payment). It reads a
//// `Tranches` value from a library Settings instance that only the funder can
//// change, and refuses any payment that leaves the account holding less than
//// `locked` units of the grant's budget asset (lovelace for an ADA grant,
//// `asset_policy` and `asset_name` both `""`). Releasing a milestone is a Settings change: the funder
//// proposes a lower `locked`, and applies it after the Settings delay, so the
//// team sees it coming on chain.

use cardano/address.{Credential, Script}
use cardano/assets.{AssetName, PolicyId, quantity_of}
use cardano/certificate.{Certificate}
use cardano/transaction.{Transaction}
use contracts_library/settings/utils.{get_settings_datum}
use contracts_library/smart_wallet/checks.{sum_at_credential}
use contracts_library/smart_wallet/withdrawal.{
  Spender, reference_publish, reference_withdraw, stateless_data_valid,
}

/// What the funder holds back: the account may never drop below `locked`
/// units of the budget asset.
pub type Tranches {
  locked: Int,
}

/// Units of `(asset_policy, asset_name)` the account keeps after this
/// transaction (NFT-bearing outputs at the wallet only; anything else at the
/// address is not grant money). `("", "")` counts lovelace.
pub fn kept(
  tx: Transaction,
  wallet: Credential,
  wallet_token_name: AssetName,
  asset_policy: PolicyId,
  asset_name: AssetName,
) -> Int {
  sum_at_credential(tx.outputs, wallet, wallet_token_name)
    |> quantity_of(asset_policy, asset_name)
}

/// The floor in force: the `current` value of the funder's Settings instance,
/// found among the reference inputs by its NFT (a validator parameter, so it
/// cannot be swapped for a forged one).
pub fn locked(tx: Transaction, policy: PolicyId, name: AssetName) -> Int {
  let datum = get_settings_datum(tx, policy, name)
  expect t: Tranches = datum.current
  t.locked
}

validator tranche_floor(
  wallet: Credential,
  wallet_token_name: AssetName,
  settings_policy: PolicyId,
  settings_name: AssetName,
  asset_policy: PolicyId,
  asset_name: AssetName,
) {
  // Stateless, like the library's own spenders: its entry in the wallet's
  // `spenders` map stays the canonical 0, and the rule is the floor.
  withdraw(_redeemer: Data, account: Credential, tx: Transaction) {
    expect Script(own_hash) = account
    reference_withdraw(
      tx,
      wallet,
      wallet_token_name,
      own_hash,
      Spender,
      fn(tx) {
        kept(tx, wallet, wallet_token_name, asset_policy, asset_name) >= locked(
          tx,
          settings_policy,
          settings_name,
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
