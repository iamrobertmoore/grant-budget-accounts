//// Tests for asset_spending_period_limit. The first groups mirror the
//// library's own tests for `lovelace_spending_period_limit` (its logic tests
//// and its validator tests), moving tUSD instead of lovelace; the rest are
//// the attacks a stablecoin period cap invites, and properties.

use aiken/collection/list
use aiken/crypto.{ScriptHash}
use aiken/fuzz
use aiken/interval
use asset_spending_period_limit.{validate_withdraw}
use cardano/address.{Credential, Script, from_script}
use cardano/assets.{Assets}
use cardano/certificate.{Certificate, RegisterCredential, UnregisterCredential}
use cardano/transaction.{
  InlineDatum, Input, NoDatum, Output, OutputReference, Transaction, placeholder,
}
use contracts_library/smart_wallet/types.{WalletDatum}
use contracts_library/smart_wallet/withdrawal_scripts/lovelace_spending_period_limit_logic.{
  SpendingPeriodState,
} as library

// ---------------------------------------------------------------- fixtures

const own_hash = #"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"

const wallet_policy =
  #"bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"

const tusd_policy = #"75757575757575757575757575757575757575757575757575757575"

const tusd_name = "tUSD"

const forged_policy =
  #"d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1"

const tx_id =
  #"0000000000000000000000000000000000000000000000000000000000000000"

const interval_ms = 1_000

const max_spend = 100

const wallet_token = "wallet"

fn nft() -> Assets {
  assets.from_asset(wallet_policy, wallet_token, 1)
}

/// 2 ADA of min-ADA plus `units` of tUSD.
fn tusd(units: Int) -> Assets {
  assets.from_lovelace(2_000_000) |> assets.add(tusd_policy, tusd_name, units)
}

fn state(period: Int, acc_spend: Int) -> SpendingPeriodState {
  SpendingPeriodState { period, acc_spend }
}

fn state_data(s: SpendingPeriodState) -> Data {
  let d: Data = s
  d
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

fn wallet_output(value: Assets, s: SpendingPeriodState) -> Output {
  wallet_output_with(value, [Pair(own_hash, state_data(s))])
}

fn wallet_input_with(value: Assets, spenders: Pairs<ScriptHash, Data>) -> Input {
  Input {
    output_reference: OutputReference { transaction_id: tx_id, output_index: 0 },
    output: wallet_output_with(value, spenders),
  }
}

fn wallet_input(value: Assets, s: SpendingPeriodState) -> Input {
  wallet_input_with(value, [Pair(own_hash, state_data(s))])
}

fn spend_tx_with(
  input: Int,
  output: Int,
  validity_range: interval.Interval,
  current: SpendingPeriodState,
  next: SpendingPeriodState,
) -> Transaction {
  Transaction {
    ..placeholder,
    inputs: [wallet_input(tusd(input), current)],
    outputs: [wallet_output(tusd(output), next)],
    validity_range,
  }
}

fn validate_with_params(tx: Transaction, interval_value: Int, cap: Int) -> Bool {
  validate_withdraw(
    tx,
    Script(wallet_policy),
    wallet_token,
    own_hash,
    tusd_policy,
    tusd_name,
    interval_value,
    cap,
  )
}

fn validate_tx(tx: Transaction) -> Bool {
  validate_with_params(tx, interval_ms, max_spend)
}

fn validate(
  input: Int,
  output: Int,
  at: Int,
  current: SpendingPeriodState,
  next: SpendingPeriodState,
) -> Bool {
  validate_tx(
    spend_tx_with(input, output, interval.between(at, at), current, next),
  )
}

fn validate_range(
  input: Int,
  output: Int,
  lower: Int,
  upper: Int,
  current: SpendingPeriodState,
  next: SpendingPeriodState,
) -> Bool {
  validate_tx(
    spend_tx_with(input, output, interval.between(lower, upper), current, next),
  )
}

fn publish(certificate: Certificate, tx: Transaction) -> Bool {
  asset_spending_period_limit.asset_spending_period_limit.publish(
    Script(wallet_policy),
    wallet_token,
    tusd_policy,
    tusd_name,
    interval_ms,
    max_spend,
    0,
    certificate,
    tx,
  )
}

fn withdraw(account: Credential, tx: Transaction) -> Bool {
  asset_spending_period_limit.asset_spending_period_limit.withdraw(
    Script(wallet_policy),
    wallet_token,
    tusd_policy,
    tusd_name,
    interval_ms,
    max_spend,
    0,
    account,
    tx,
  )
}

// ------------------------------------------------------------ same period

test same_period_at_cap() {
  // 60 + 40 = 100 <= 100 (inclusive).
  validate(100, 60, 1500, state(2000, 60), state(2000, 100))
}

test same_period_one_over_cap() fail {
  validate(100, 59, 1500, state(2000, 60), state(2000, 101))
}

test lower_at_period_end_starts_next_period() {
  // `[start, end)`: 2000 belongs to the period ending at 3000.
  validate(100, 60, 2000, state(2000, 30), state(3000, 40))
}

test same_period_wrong_next_rejected() fail {
  validate(100, 60, 1500, state(2000, 30), state(2000, 71))
}

test same_period_zero_outflow_unchanged() {
  validate(100, 100, 1500, state(2000, 30), state(2000, 30))
}

// --------------------------------------------------------------- rollover

test rollover_resets_accumulator() {
  // The previous accumulator (90) is discarded, not carried over.
  validate(100, 60, 2500, state(2000, 90), state(3000, 40))
}

test rollover_at_cap() {
  validate(100, 0, 2500, state(2000, 0), state(3000, 100))
}

test rollover_wrong_period_rejected() fail {
  // Next period must be the fixed-grid boundary (3000), not the old one.
  validate(100, 60, 2500, state(2000, 30), state(2000, 40))
}

test first_spend_from_zero_period() {
  validate(100, 60, 1500, state(0, 0), state(2000, 40))
}

test rollover_zero_outflow_advances_period() {
  validate(100, 100, 2500, state(0, 0), state(3000, 0))
}

// -------------------------------------------------------- validity interval

test interval_spanning_periods_rejected() fail {
  validate_range(100, 60, 1500, 2500, state(2000, 30), state(3000, 40))
}

test historical_period_rejected() fail {
  validate_range(100, 60, 500, 999, state(2000, 0), state(1000, 40))
}

test exclusive_upper_at_period_end_allowed() {
  validate_tx(
    spend_tx_with(
      100,
      60,
      interval.entirely_between(1500, 2000),
      state(2000, 30),
      state(2000, 70),
    ),
  )
}

test inclusive_upper_at_period_end_rejected() fail {
  validate_range(100, 60, 1500, 2000, state(2000, 30), state(2000, 70))
}

test infinite_upper_rejected() fail {
  validate_tx(
    spend_tx_with(
      100,
      60,
      interval.after(1500),
      state(2000, 30),
      state(2000, 70),
    ),
  )
}

test infinite_lower_rejected() fail {
  validate_tx(
    spend_tx_with(
      100,
      60,
      interval.before(1999),
      state(2000, 30),
      state(2000, 70),
    ),
  )
}

test stray_output_does_not_hide_outflow() fail {
  let tx = Transaction {
    ..placeholder,
    inputs: [wallet_input(tusd(100), state(2000, 30))],
    outputs: [
      wallet_output(tusd(60), state(2000, 30)),
      Output {
        address: from_script(wallet_policy),
        value: tusd(40),
        datum: NoDatum,
        reference_script: None,
      },
    ],
    validity_range: interval.between(1500, 1999),
  }
  validate_tx(tx)
}

test zero_interval_rejected() fail {
  validate_with_params(
    spend_tx_with(
      100,
      60,
      interval.between(1500, 1500),
      state(0, 0),
      state(2000, 40),
    ),
    0,
    max_spend,
  )
}

// ----------------------------------------- tUSD, not lovelace, is counted

test lovelace_outflow_is_not_counted() {
  // 500 ADA leave, no tUSD does: nothing is charged to the tUSD period cap.
  let tx = Transaction {
    ..placeholder,
    inputs: [
      wallet_input(
        tusd(100) |> assets.merge(assets.from_lovelace(500_000_000)),
        state(2000, 90),
      ),
    ],
    outputs: [wallet_output(tusd(100), state(2000, 90))],
    validity_range: interval.between(1500, 1999),
  }
  validate_tx(tx)
}

test a_look_alike_token_does_not_hide_outflow() fail {
  // 60 real tUSD leave and 60 fake tUSD come back; the state claims nothing
  // was spent.
  let tx = Transaction {
    ..placeholder,
    inputs: [wallet_input(tusd(100), state(2000, 90))],
    outputs: [
      wallet_output(
        tusd(40) |> assets.add(forged_policy, tusd_name, 60),
        state(2000, 90),
      ),
    ],
    validity_range: interval.between(1500, 1999),
  }
  validate_tx(tx)
}

// ------------------------------------------------ the library's validator tests

test publish_register_valid_initial_state() {
  publish(
    RegisterCredential { credential: Script(own_hash), deposit: Never },
    Transaction {
      ..placeholder,
      outputs: [wallet_output(tusd(0), state(0, 0))],
    },
  )
}

test publish_register_rejects_bad_initial() fail {
  publish(
    RegisterCredential { credential: Script(own_hash), deposit: Never },
    Transaction {
      ..placeholder,
      outputs: [wallet_output(tusd(0), state(0, 5))],
    },
  )
}

test publish_unregister_on_removal() {
  let tx = Transaction {
    ..placeholder,
    inputs: [wallet_input(tusd(0), state(0, 5))],
    outputs: [wallet_output_with(tusd(0), [])],
  }
  publish(
    UnregisterCredential { credential: Script(own_hash), refund: Never },
    tx,
  )
}

test publish_unregister_rejects_when_kept() fail {
  let tx = Transaction {
    ..placeholder,
    inputs: [wallet_input(tusd(0), state(0, 5))],
    outputs: [wallet_output(tusd(0), state(0, 5))],
  }
  publish(
    UnregisterCredential { credential: Script(own_hash), refund: Never },
    tx,
  )
}

test withdraw_same_period_under_cap() {
  let tx = Transaction {
    ..placeholder,
    inputs: [wallet_input(tusd(100), state(2000, 30))],
    outputs: [wallet_output(tusd(60), state(2000, 70))],
    validity_range: interval.between(1500, 1999),
  }
  withdraw(Script(own_hash), tx)
}

test withdraw_rollover_resets() {
  let tx = Transaction {
    ..placeholder,
    inputs: [wallet_input(tusd(100), state(2000, 90))],
    outputs: [wallet_output(tusd(60), state(3000, 40))],
    validity_range: interval.between(2500, 2999),
  }
  withdraw(Script(own_hash), tx)
}

test withdraw_over_cap_rejected() fail {
  let tx = Transaction {
    ..placeholder,
    inputs: [wallet_input(tusd(100), state(2000, 61))],
    outputs: [wallet_output(tusd(60), state(2000, 101))],
    validity_range: interval.between(1500, 1999),
  }
  withdraw(Script(own_hash), tx)
}

// --------------------------------------------------------------- properties

fn spend_scenario() -> Fuzzer<(Int, Int, Int, Int)> {
  fuzz.tuple4(
    fuzz.int_between(0, 1_000_000),
    fuzz.int_between(0, 1_000_000),
    fuzz.int_between(0, 1_000_000),
    fuzz.int_between(0, 1_000_000),
  )
}

test prop_same_period_cap((input, output, acc_spend, cap) via spend_scenario()) {
  let tx_spend = input - output
  let tx = spend_tx_with(
    input,
    output,
    interval.between(1500, 1500),
    state(2000, acc_spend),
    state(2000, acc_spend + tx_spend),
  )
  let expected = acc_spend + tx_spend <= cap
  fuzz.label_if(@"within-cap", expected)
  fuzz.label_if(@"over-cap", !expected)
  validate_with_params(tx, 1000, cap) == expected
}

test prop_rollover_resets((input, output, acc_spend, cap) via spend_scenario()) {
  let tx_spend = input - output
  let tx = spend_tx_with(
    input,
    output,
    interval.between(2500, 2500),
    state(2000, acc_spend),
    state(3000, tx_spend),
  )
  let expected = tx_spend <= cap
  fuzz.label_if(@"within-cap", expected)
  fuzz.label_if(@"over-cap", !expected)
  validate_with_params(tx, 1000, cap) == expected
}

test prop_historical_period_rejected(
  (input, output, acc_spend, cap) via spend_scenario(),
) {
  let tx_spend = input - output
  let tx = spend_tx_with(
    input,
    output,
    interval.between(500, 500),
    state(3000, acc_spend),
    state(1000, tx_spend),
  )
  !validate_with_params(tx, 1000, cap)
}

/// Counting `("", "")`, it agrees with the library's lovelace script on any
/// wallet move, any state and any validity window.
test prop_ada_matches_the_library(
  (input, output, acc_spend, at) via spend_scenario(),
) {
  let next = state(( at / 1000 + 1 ) * 1000, acc_spend + input - output)
  let tx = Transaction {
    ..placeholder,
    inputs: [wallet_input(assets.from_lovelace(input), state(2000, acc_spend))],
    outputs: [wallet_output(assets.from_lovelace(output), next)],
    validity_range: interval.between(at, at + 10),
  }
  validate_withdraw(
    tx,
    Script(wallet_policy),
    wallet_token,
    own_hash,
    "",
    "",
    1000,
    max_spend,
  ) == library.validate_withdraw(
    tx,
    Script(wallet_policy),
    wallet_token,
    own_hash,
    1000,
    max_spend,
  )
}

/// One attempted payment: wait `delay` ms, try to send `amount` tUSD.
fn steps() -> Fuzzer<List<(Int, Int)>> {
  fuzz.list_between(
    fuzz.tuple(fuzz.int_between(0, 1_500), fuzz.int_between(0, 60)),
    1,
    12,
  )
}

/// A run of payments over time, each with the honest next state the team
/// would write. Whatever the sequence: the validator accepts a payment exactly
/// when the tUSD already sent in its period plus this one stays within
/// `max_spend` (counted independently here), and the stored accumulator never
/// exceeds `max_spend`.
test prop_period_total_never_exceeds_cap(xs via steps()) {
  let start = (1_000, state(0, 0), 0, 0, 10_000)
  let (_, final, _, _, _) = list.foldl(
    xs,
    start,
    fn(step, acc) {
      let (delay, amount) = step
      let (now, current, my_period, my_total, held) = acc
      let at = now + delay
      let period = ( at / interval_ms + 1 ) * interval_ms
      let already = if period == my_period {
        my_total
      } else {
        0
      }
      let next = if period == current.period {
        state(period, current.acc_spend + amount)
      } else {
        state(period, amount)
      }
      let tx = spend_tx_with(
        held,
        held - amount,
        interval.between(at, at),
        current,
        next,
      )
      let accepted = validate_tx(tx)
      expect accepted == ( already + amount <= max_spend )
      expect current.acc_spend <= max_spend
      if accepted {
        expect next.acc_spend <= max_spend
        (at, next, period, already + amount, held - amount)
      } else {
        (at, current, my_period, my_total, held)
      }
    },
  )
  final.acc_spend <= max_spend
}

/// A payment that writes back any accumulator other than the true one is
/// refused, so the state cannot be reset to dodge the cap.
test prop_forged_accumulator_rejected(
  (spent, acc_spend, lie) via fuzz.tuple3(
    fuzz.int_between(0, 50),
    fuzz.int_between(0, 50),
    fuzz.int_between(0, 100),
  ),
) {
  let truth = acc_spend + spent
  let tx = spend_tx_with(
    100,
    100 - spent,
    interval.between(1500, 1500),
    state(2000, acc_spend),
    state(2000, lie),
  )
  validate_tx(tx) == ( lie == truth )
}
