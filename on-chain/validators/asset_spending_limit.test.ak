//// Tests for asset_spending_limit. The first group mirrors the library's own
//// tests for `lovelace_spending_limit`, counting tUSD; the rest are the
//// attacks a stablecoin cap invites.

use aiken/crypto.{ScriptHash}
use aiken/fuzz
use asset_spending_limit.{asset_delta_below_bound, within_asset_spending_limit}
use cardano/address.{Script, from_script, from_verification_key}
use cardano/assets.{Assets}
use cardano/certificate.{Certificate, RegisterCredential, UnregisterCredential}
use cardano/transaction.{
  InlineDatum, Input, NoDatum, Output, OutputReference, Transaction, placeholder,
}
use contracts_library/smart_wallet/types.{WalletDatum}
use contracts_library/smart_wallet/withdrawal_scripts/lovelace_spending_limit_logic.{
  within_lovelace_spending_limit,
}

// ---------------------------------------------------------------- fixtures

const own_hash = #"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"

const wallet_policy =
  #"bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"

const tusd_policy = #"75757575757575757575757575757575757575757575757575757575"

const tusd_name = "tUSD"

const forged_policy =
  #"d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1"

const payee_key = #"0e0e0e0e0e0e0e0e0e0e0e0e0e0e0e0e0e0e0e0e0e0e0e0e0e0e0e0e"

const tx_id =
  #"0000000000000000000000000000000000000000000000000000000000000000"

const wallet_token = "wallet"

fn nft() -> Assets {
  assets.from_asset(wallet_policy, wallet_token, 1)
}

/// 2 ADA of min-ADA plus `units` of tUSD.
fn tusd(units: Int) -> Assets {
  assets.from_lovelace(2_000_000) |> assets.add(tusd_policy, tusd_name, units)
}

fn canonical() -> Pairs<ScriptHash, Data> {
  let zero: Data = 0
  [Pair(own_hash, zero)]
}

fn wallet_output_with(
  value: Assets,
  spenders: Pairs<ScriptHash, Data>,
) -> Output {
  Output {
    address: from_script(wallet_policy),
    value: assets.merge(value, nft()),
    datum: InlineDatum(WalletDatum { spenders, depositors: [] }),
    reference_script: None,
  }
}

fn wallet_output(value: Assets) -> Output {
  wallet_output_with(value, canonical())
}

fn wallet_input(value: Assets) -> Input {
  Input {
    output_reference: OutputReference { transaction_id: tx_id, output_index: 0 },
    output: wallet_output(value),
  }
}

fn stray_output(value: Assets) -> Output {
  Output {
    address: from_script(wallet_policy),
    value,
    datum: NoDatum,
    reference_script: None,
  }
}

fn to_payee(value: Assets) -> Output {
  Output {
    address: from_verification_key(payee_key),
    value,
    datum: NoDatum,
    reference_script: None,
  }
}

/// Pay `paid` tUSD out of a wallet holding `held`.
fn payment(held: Int, paid: Int) -> Transaction {
  Transaction {
    ..placeholder,
    inputs: [wallet_input(tusd(held))],
    outputs: [
      to_payee(assets.from_asset(tusd_policy, tusd_name, paid)),
      wallet_output(tusd(held - paid)),
    ],
  }
}

fn within(tx: Transaction, bound: Int) -> Bool {
  within_asset_spending_limit(
    tx,
    Script(wallet_policy),
    wallet_token,
    tusd_policy,
    tusd_name,
    bound,
  )
}

fn withdraw(bound: Int, tx: Transaction) -> Bool {
  asset_spending_limit.asset_spending_limit.withdraw(
    Script(wallet_policy),
    wallet_token,
    tusd_policy,
    tusd_name,
    bound,
    Void,
    Script(own_hash),
    tx,
  )
}

fn publish(certificate: Certificate, tx: Transaction) -> Bool {
  asset_spending_limit.asset_spending_limit.publish(
    Script(wallet_policy),
    wallet_token,
    tusd_policy,
    tusd_name,
    100,
    Void,
    certificate,
    tx,
  )
}

// ------------------------------------ the library's tests, counting tUSD

test delta_at_bound_rejected() fail {
  // 150 in - 100 out = 50, not strictly < 50.
  asset_delta_below_bound(tusd(150), tusd(100), tusd_policy, tusd_name, 50)
}

test within_limit_counts_authenticated_continuation_only() fail {
  // 98 tUSD leave the authenticated wallet for an NFT-less stray output.
  Transaction {
    ..placeholder,
    inputs: [wallet_input(tusd(100_000_000))],
    outputs: [wallet_output(tusd(2_000_000)), stray_output(tusd(98_000_000))],
  }
    |> within(1_000_000)
}

test within_limit_under_bound() {
  Transaction {
    ..placeholder,
    inputs: [wallet_input(tusd(100_000_000))],
    outputs: [wallet_output(tusd(99_000_000))],
  }
    |> within(2_000_000)
}

test publish_register_script_credential() {
  let tx = Transaction { ..placeholder, outputs: [wallet_output(tusd(0))] }
  publish(
    RegisterCredential { credential: Script(own_hash), deposit: Never },
    tx,
  )
}

// --------------------------------------------------- the validator itself

test pays_under_the_cap() {
  withdraw(100, payment(500, 99))
}

test pays_exactly_the_cap() fail {
  // Strictly below, like the library: a cap of 100 allows 99.
  withdraw(100, payment(500, 100))
}

test lovelace_outflow_is_not_counted() {
  // A tUSD cap says nothing about ADA; the min-ADA cap is a separate spender.
  let tx = payment(500, 10)
  expect [payee, _acc] = tx.outputs
  withdraw(
    100,
    Transaction {
      ..tx,
      outputs: [
        payee,
        wallet_output(assets.from_asset(tusd_policy, tusd_name, 490)),
      ],
    },
  )
}

test a_look_alike_token_does_not_hide_outflow() fail {
  // 200 real tUSD leave; 200 fake tUSD under another policy come back.
  let tx = payment(500, 200)
  expect [payee, _acc] = tx.outputs
  withdraw(
    100,
    Transaction {
      ..tx,
      outputs: [
        payee,
        wallet_output(tusd(300) |> assets.add(forged_policy, tusd_name, 200)),
      ],
    },
  )
}

test drains_with_no_continuing_output() fail {
  // No NFT-bearing output stays behind, so the wallet's own state is gone.
  let tx = payment(500, 500)
  expect [payee, _acc] = tx.outputs
  withdraw(1_000_000, Transaction { ..tx, outputs: [payee] })
}

test rewrites_its_own_marker() fail {
  // Stateless: its entry in `spenders` must stay the canonical 0.
  let tx = payment(500, 10)
  expect [payee, _acc] = tx.outputs
  let other: Data = 1
  withdraw(
    100,
    Transaction {
      ..tx,
      outputs: [payee, wallet_output_with(tusd(490), [Pair(own_hash, other)])],
    },
  )
}

test unregistered_out_of_band() fail {
  // Dropping its registration would freeze every payment.
  publish(
    UnregisterCredential { credential: Script(own_hash), refund: Never },
    payment(500, 10),
  )
}

test unregistered_when_it_leaves_the_wallet() {
  let tx = Transaction {
    ..placeholder,
    inputs: [wallet_input(tusd(0))],
    outputs: [wallet_output_with(tusd(0), [])],
  }
  publish(
    UnregisterCredential { credential: Script(own_hash), refund: Never },
    tx,
  )
}

// --------------------------------------------------------------- properties

fn scenario() -> Fuzzer<(Int, Int, Int)> {
  fuzz.tuple3(
    fuzz.int_between(0, 1_000_000),
    fuzz.int_between(0, 1_000_000),
    fuzz.int_between(0, 1_000_000),
  )
}

test prop_delta_below_bound((input, output, bound) via scenario()) {
  let expected = input - output < bound
  fuzz.label_if(@"below", expected)
  fuzz.label_if(@"not-below", !expected)
  asset_delta_below_bound(
    tusd(input),
    tusd(output),
    tusd_policy,
    tusd_name,
    bound,
  ) == expected
}

/// Any outflow below the bound passes and any at or above it fails, through
/// the validator, whatever the wallet held.
test prop_validator_cap_is_exact((held, paid, bound) via scenario()) {
  let paid = paid % ( held + 1 )
  let expected = paid < bound
  fuzz.label_if(@"below", expected)
  fuzz.label_if(@"at-or-above", !expected)
  withdraw(bound, payment(held, paid)) == expected
}

/// Counting `("", "")`, it agrees with the library's lovelace script on any
/// wallet move.
test prop_ada_matches_the_library((input, output, bound) via scenario()) {
  let tx = Transaction {
    ..placeholder,
    inputs: [wallet_input(assets.from_lovelace(input))],
    outputs: [wallet_output(assets.from_lovelace(output))],
  }
  within_asset_spending_limit(
    tx,
    Script(wallet_policy),
    wallet_token,
    "",
    "",
    bound,
  ) == within_lovelace_spending_limit(
    tx,
    Script(wallet_policy),
    wallet_token,
    bound,
  )
}
