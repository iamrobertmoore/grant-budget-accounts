//// Tests for tranche_floor, our second validator. Each `fail` test is an
//// attack; each control is the honest payment it is a variant of.

use aiken/fuzz
use cardano/address.{Credential, Script, from_script, from_verification_key}
use cardano/assets.{add, from_lovelace, merge, zero}
use cardano/certificate.{Certificate, RegisterCredential, UnregisterCredential}
use cardano/transaction.{
  InlineDatum, Input, NoDatum, Output, OutputReference, Transaction, placeholder,
}
use contracts_library/settings/types.{SettingsDatum} as settings_types
use contracts_library/smart_wallet/types.{WalletDatum}
use grant.{grant_token_name}
use tranche_floor.{Tranches}

// ---------------------------------------------------------------- fixtures

const wallet_hash = #"a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1"

const own_hash = #"7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a"

const release_policy =
  #"5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e"

const forged_policy =
  #"d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1"

const settings_name = "settings"

const payee_key = #"0e0e0e0e0e0e0e0e0e0e0e0e0e0e0e0e0e0e0e0e0e0e0e0e0e0e0e0e"

const ada = 1_000_000

fn wallet() -> Credential {
  Script(wallet_hash)
}

fn ref(i: Int) -> OutputReference {
  OutputReference {
    transaction_id: #"0000000000000000000000000000000000000000000000000000000000000000",
    output_index: i,
  }
}

fn datum() -> WalletDatum {
  let zero: Data = 0
  WalletDatum { spenders: [Pair(own_hash, zero)], depositors: [] }
}

fn account(lovelace: Int) -> Output {
  Output {
    address: from_script(wallet_hash),
    value: from_lovelace(lovelace) |> add(wallet_hash, grant_token_name, 1),
    datum: InlineDatum(datum()),
    reference_script: None,
  }
}

/// The funder's Settings instance, holding `locked` lovelace back.
fn release(policy: ByteArray, locked: Int) -> Input {
  let current: Data = Tranches { locked }
  Input {
    output_reference: ref(90),
    output: Output {
      address: from_script(policy),
      value: from_lovelace(2 * ada) |> add(policy, settings_name, 1),
      datum: InlineDatum(
        SettingsDatum { current, next: None, next_apply: None },
      ),
      reference_script: None,
    },
  }
}

/// Pay `paid` out of an account holding `held`, while `locked` is held back.
fn payment(held: Int, paid: Int, locked: Int) -> Transaction {
  Transaction {
    ..placeholder,
    inputs: [Input { output_reference: ref(0), output: account(held) }],
    reference_inputs: [release(release_policy, locked)],
    outputs: [
      Output {
        address: from_verification_key(payee_key),
        value: from_lovelace(paid),
        datum: NoDatum,
        reference_script: None,
      },
      account(held - paid),
    ],
  }
}

fn run(tx: Transaction) -> Bool {
  tranche_floor.tranche_floor.withdraw(
    wallet(),
    grant_token_name,
    release_policy,
    settings_name,
    "",
    "",
    Void,
    Script(own_hash),
    tx,
  )
}

// ------------------------------------------------------------------ the floor

test pays_from_what_is_released() {
  // 500 ADA held, 300 still locked: 200 is released, 150 may go out.
  run(payment(500 * ada, 150 * ada, 300 * ada))
}

test pays_exactly_down_to_the_floor() {
  run(payment(500 * ada, 200 * ada, 300 * ada))
}

test pays_one_lovelace_into_the_locked_tranche() fail {
  run(payment(500 * ada, 200 * ada + 1, 300 * ada))
}

test pays_from_a_fully_locked_grant() fail {
  run(payment(500 * ada, 1 * ada, 500 * ada))
}

test pays_anything_once_everything_is_released() {
  run(payment(500 * ada, 499 * ada, 0))
}

test drains_the_account_with_no_continuing_output() fail {
  // Everything leaves; no NFT-bearing output stays behind to hold the floor.
  let tx = payment(500 * ada, 200 * ada, 300 * ada)
  run(
    Transaction {
      ..tx,
      outputs: [
        Output {
          address: from_verification_key(payee_key),
          value: from_lovelace(500 * ada),
          datum: NoDatum,
          reference_script: None,
        },
      ],
    },
  )
}

// ------------------------------------------------------------- forged inputs

test reads_a_forged_release_with_no_floor() fail {
  // An attacker brings their own "Settings" saying nothing is locked.
  let tx = payment(500 * ada, 400 * ada, 300 * ada)
  run(Transaction { ..tx, reference_inputs: [release(forged_policy, 0)] })
}

test without_the_release_settings_at_all() fail {
  let tx = payment(500 * ada, 100 * ada, 300 * ada)
  run(Transaction { ..tx, reference_inputs: [] })
}

test counts_a_decoy_output_without_the_grant_token() fail {
  // 400 ADA leaves; a decoy at the wallet address without the NFT "keeps" 300.
  let tx = payment(500 * ada, 400 * ada, 300 * ada)
  let decoy = Output {
    address: from_script(wallet_hash),
    value: from_lovelace(300 * ada),
    datum: InlineDatum(datum()),
    reference_script: None,
  }
  run(Transaction { ..tx, outputs: [decoy, ..tx.outputs] })
}

// -------------------------------------------------------------- registration

fn publish(tx: Transaction, certificate: Certificate) -> Bool {
  tranche_floor.tranche_floor.publish(
    wallet(),
    grant_token_name,
    release_policy,
    settings_name,
    "",
    "",
    Void,
    certificate,
    tx,
  )
}

test unregistered_out_of_band() fail {
  // Nobody may drop the floor's stake registration (which would freeze every
  // payment) while its wallet still lists it.
  let tx = payment(500 * ada, 100 * ada, 300 * ada)
  publish(
    tx,
    UnregisterCredential { credential: Script(own_hash), refund: Never },
  )
}

test registering_with_the_canonical_marker() {
  let tx = Transaction { ..placeholder, outputs: [account(500 * ada)] }
  publish(
    tx,
    RegisterCredential { credential: Script(own_hash), deposit: Never },
  )
}

// ------------------------------------------------------------------ property

fn cases() -> Fuzzer<(Int, Int, Int)> {
  let held <- fuzz.and_then(fuzz.int_between(1, 1_000_000_000))
  let locked <- fuzz.and_then(fuzz.int_between(0, 1_000_000_000))
  let paid <- fuzz.map(fuzz.int_between(0, held))
  (held, locked, paid)
}

/// For any balance, floor and payment: the payment passes exactly when what
/// the account keeps is at least the floor.
test prop_floor_is_exact(c via cases()) {
  let (held, locked, paid) = c
  run(payment(held, paid, locked)) == ( held - paid >= locked )
}

// ------------------------------------------------ v3: a stablecoin floor

const tusd_policy = #"75757575757575757575757575757575757575757575757575757575"

const tusd_name = "tUSD"

const usd = 1_000_000

fn run_usd(tx: Transaction) -> Bool {
  tranche_floor.tranche_floor.withdraw(
    wallet(),
    grant_token_name,
    release_policy,
    settings_name,
    tusd_policy,
    tusd_name,
    Void,
    Script(own_hash),
    tx,
  )
}

/// A tUSD account: `lovelace` of ADA, `units` of tUSD.
fn usd_account(lovelace: Int, units: Int) -> Output {
  let o = account(lovelace)
  Output { ..o, value: o.value |> add(tusd_policy, tusd_name, units) }
}

/// Pay `paid` tUSD out of an account holding `held`, `locked` held back.
fn usd_payment(held: Int, paid: Int, locked: Int) -> Transaction {
  Transaction {
    ..placeholder,
    inputs: [
      Input { output_reference: ref(0), output: usd_account(2 * ada, held) },
    ],
    reference_inputs: [release(release_policy, locked)],
    outputs: [
      Output {
        address: from_verification_key(payee_key),
        value: from_lovelace(ada)
          |> merge(zero |> add(tusd_policy, tusd_name, paid)),
        datum: NoDatum,
        reference_script: None,
      },
      usd_account(2 * ada, held - paid),
    ],
  }
}

test usd_pays_from_what_is_released() {
  // 500 tUSD held, 300 locked: 150 may go out.
  run_usd(usd_payment(500 * usd, 150 * usd, 300 * usd))
}

test usd_pays_exactly_down_to_the_floor() {
  run_usd(usd_payment(500 * usd, 200 * usd, 300 * usd))
}

test usd_pays_one_unit_into_the_locked_tranche() fail {
  run_usd(usd_payment(500 * usd, 200 * usd + 1, 300 * usd))
}

test usd_floor_is_not_met_by_lovelace() fail {
  // The account keeps 1000 ADA, but only 100 tUSD of a 300 tUSD floor.
  let tx = usd_payment(500 * usd, 400 * usd, 300 * usd)
  expect [payee, _acc] = tx.outputs
  run_usd(
    Transaction { ..tx, outputs: [payee, usd_account(1_000 * ada, 100 * usd)] },
  )
}

test usd_counts_a_decoy_output_without_the_grant_token() fail {
  let tx = usd_payment(500 * usd, 400 * usd, 300 * usd)
  let decoy = Output {
    address: from_script(wallet_hash),
    value: from_lovelace(2 * ada) |> add(tusd_policy, tusd_name, 300 * usd),
    datum: InlineDatum(datum()),
    reference_script: None,
  }
  run_usd(Transaction { ..tx, outputs: [decoy, ..tx.outputs] })
}

test ada_floor_is_not_met_by_tokens() fail {
  // An ADA grant's floor counts lovelace only: 300 ADA locked, 2 ADA kept.
  run(usd_payment(500 * usd, 150 * usd, 300 * ada))
}

/// For any tUSD balance, floor and payment: passes exactly when the tUSD the
/// account keeps is at least the floor.
test prop_usd_floor_is_exact(c via cases()) {
  let (held, locked, paid) = c
  run_usd(usd_payment(held, paid, locked)) == ( held - paid >= locked )
}
