//// More asset_spending_period_limit tests, each written to kill a mutant that
//// survived the first suite (see MUTATION.md). They stand on edges the
//// library's own tests never use: a period that would end at time 0, and the
//// smallest interval there is.

use aiken/crypto.{ScriptHash}
use aiken/interval
use asset_spending_period_limit.{validate_withdraw}
use cardano/address.{Script, from_script}
use cardano/assets.{Assets}
use cardano/transaction.{
  InlineDatum, Input, Output, OutputReference, Transaction, placeholder,
}
use contracts_library/smart_wallet/types.{WalletDatum}
use contracts_library/smart_wallet/withdrawal_scripts/lovelace_spending_period_limit_logic.{
  SpendingPeriodState,
}

// ---------------------------------------------------------------- fixtures

const own_hash = #"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"

const wallet_policy =
  #"bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"

const tusd_policy = #"75757575757575757575757575757575757575757575757575757575"

const tusd_name = "tUSD"

const wallet_token = "wallet"

fn tusd(units: Int) -> Assets {
  assets.from_lovelace(2_000_000)
    |> assets.add(tusd_policy, tusd_name, units)
    |> assets.add(wallet_policy, wallet_token, 1)
}

fn wallet_output(value: Assets, s: SpendingPeriodState) -> Output {
  let d: Data = s
  let spenders: Pairs<ScriptHash, Data> = [Pair(own_hash, d)]
  Output {
    address: from_script(wallet_policy),
    value,
    datum: InlineDatum(WalletDatum { spenders, depositors: [] }),
    reference_script: None,
  }
}

/// A payment of `input - output` tUSD within `[lower, upper]`.
fn pays(
  input: Int,
  output: Int,
  lower: Int,
  upper: Int,
  current: SpendingPeriodState,
  next: SpendingPeriodState,
) -> Transaction {
  Transaction {
    ..placeholder,
    inputs: [
      Input {
        output_reference: OutputReference {
          transaction_id: #"0000000000000000000000000000000000000000000000000000000000000000",
          output_index: 0,
        },
        output: wallet_output(tusd(input), current),
      },
    ],
    outputs: [wallet_output(tusd(output), next)],
    validity_range: interval.between(lower, upper),
  }
}

fn validate(tx: Transaction, interval_ms: Int, cap: Int) -> Bool {
  validate_withdraw(
    tx,
    Script(wallet_policy),
    wallet_token,
    own_hash,
    tusd_policy,
    tusd_name,
    interval_ms,
    cap,
  )
}

fn state(period: Int, acc_spend: Int) -> SpendingPeriodState {
  SpendingPeriodState { period, acc_spend }
}

// ------------------------------------------------------- the period's start

test a_period_ending_at_zero_is_refused() fail {
  // A validity range before time 0 falls in the period that ends at 0. The
  // ledger never produces one, but the library refuses it, so I do too: a
  // period of 0 would match the initial state `{0, 0}` and skip the reset.
  validate(pays(100, 60, -500, -500, state(0, 0), state(0, 40)), 1_000, 100)
}

test the_first_period_after_zero_is_allowed() {
  // The control: the same payment at time 0 lands in the period ending 1000.
  validate(pays(100, 60, 0, 0, state(0, 0), state(1_000, 40)), 1_000, 100)
}

test the_smallest_interval_works_from_time_zero() {
  // With a 1 ms interval, time 0 is in the period ending at 1: still > 0.
  validate(pays(100, 60, 0, 0, state(0, 0), state(1, 40)), 1, 100)
}
