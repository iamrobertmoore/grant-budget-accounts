//// Tests for grant_guard, our own validator. Each `fail` test is an attack an
//// auditor would try first; each control is the honest transaction it is a
//// variant of, so a fixture mistake cannot make an attack test pass.

use aiken/fuzz
use cardano/address.{
  Address, Credential, Script, VerificationKey, from_script,
  from_verification_key,
}
use cardano/assets.{Assets, add, from_lovelace, merge, zero}
use cardano/certificate.{RegisterCredential, UnregisterCredential}
use cardano/transaction.{
  InlineDatum, Input, NoDatum, Output, OutputReference, Spend, Transaction,
  placeholder,
}
use contracts_library/settings/types.{SettingsDatum} as settings_types
use contracts_library/smart_wallet/types.{
  Close, Deposit, SpendRedeemer, UpdatePermissions, WalletConfig,
}
use contracts_library/smart_wallet/types.{Spend as Pay} as wallet_types
use grant.{GrantProtocol, grant_token_name, max_fee_bps, max_flat_fee}
use grant_guard.{Admin, DepositGate, Role}

// ---------------------------------------------------------------- fixtures

const funder_key = #"f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0"

const other_key = #"0e0e0e0e0e0e0e0e0e0e0e0e0e0e0e0e0e0e0e0e0e0e0e0e0e0e0e0e"

const fee_key = #"fefefefefefefefefefefefefefefefefefefefefefefefefefefefe"

const account = #"a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1"

const account_b = #"b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2"

const protocol_policy =
  #"c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1"

const forged_policy =
  #"d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1"

const protocol_name = "settings"

const team_policy = #"e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1"

const team_key = #"7e7e7e7e7e7e7e7e7e7e7e7e7e7e7e7e7e7e7e7e7e7e7e7e7e7e7e7e"

const ada = 1_000_000

fn funder() -> Credential {
  VerificationKey(funder_key)
}

fn refund() -> Address {
  from_verification_key(funder_key)
}

fn fee_address() -> Address {
  from_verification_key(fee_key)
}

/// The grant's team Settings. Empty `members` is the state notice leaves it in.
fn team_input(policy: ByteArray, members: List<ByteArray>) -> Input {
  let current: Data = WalletConfig { members, threshold: 1 }
  Input {
    output_reference: ref(98),
    output: Output {
      address: from_script(policy),
      value: from_lovelace(2 * ada) |> add(policy, protocol_name, 1),
      datum: InlineDatum(
        SettingsDatum { current, next: None, next_apply: None },
      ),
      reference_script: None,
    },
  }
}

fn ref(i: Int) -> OutputReference {
  OutputReference {
    transaction_id: #"0000000000000000000000000000000000000000000000000000000000000000",
    output_index: i,
  }
}

/// 2 ADA per grant plus 1% of everything paid in.
fn protocol(paused: Bool) -> GrantProtocol {
  GrantProtocol {
    fee_address: fee_address(),
    flat_fee: 2 * ada,
    fee_bps: 100,
    paused,
  }
}

fn protocol_input(policy: ByteArray, paused: Bool) -> Input {
  protocol_input_with(policy, protocol(paused))
}

/// The protocol Settings holding any fee terms, even ones over the cap.
fn protocol_input_with(policy: ByteArray, p: GrantProtocol) -> Input {
  let current: Data = p
  Input {
    output_reference: ref(99),
    output: Output {
      address: from_script(policy),
      value: from_lovelace(2 * ada) |> add(policy, protocol_name, 1),
      datum: InlineDatum(
        SettingsDatum { current, next: None, next_apply: None },
      ),
      reference_script: None,
    },
  }
}

fn account_output(h: ByteArray, lovelace: Int) -> Output {
  Output {
    address: from_script(h),
    value: from_lovelace(lovelace) |> add(h, grant_token_name, 1),
    datum: NoDatum,
    reference_script: None,
  }
}

fn pay(address: Address, lovelace: Int) -> Output {
  Output {
    address,
    value: from_lovelace(lovelace),
    datum: NoDatum,
    reference_script: None,
  }
}

fn base(signers: List<ByteArray>) -> Transaction {
  Transaction {
    ..placeholder,
    reference_inputs: [
      protocol_input(protocol_policy, False),
      team_input(team_policy, []),
    ],
    extra_signatories: signers,
  }
}

/// Open one grant holding `lovelace`, paying `fee` to the fee address.
fn open_tx(lovelace: Int, fee: Int) -> Transaction {
  Transaction {
    ..base([funder_key]),
    mint: zero |> add(account, grant_token_name, 1),
    outputs: [account_output(account, lovelace), pay(fee_address(), fee)],
  }
}

fn spending(h: ByteArray, i: Int, lovelace: Int) -> Input {
  Input { output_reference: ref(i), output: account_output(h, lovelace) }
}

fn with_redeemer(tx: Transaction, i: Int, r: SpendRedeemer) -> Transaction {
  let data: Data = r
  Transaction { ..tx, redeemers: [Pair(Spend(ref(i)), data), ..tx.redeemers] }
}

/// Deposit `added` into an account holding 100 ADA, paying `fee`.
fn deposit_tx(added: Int, fee: Int) -> Transaction {
  Transaction {
    ..base([]),
    inputs: [spending(account, 0, 100 * ada)],
    outputs: [
      account_output(account, 100 * ada + added),
      pay(fee_address(), fee),
    ],
  }
    |> with_redeemer(0, Deposit { out_ix: 0 })
}

/// Close an account holding 70 ADA, sending `refunded` to the refund address.
fn close_tx(signers: List<ByteArray>, refunded: Int) -> Transaction {
  Transaction {
    ..base(signers),
    inputs: [spending(account, 0, 70 * ada)],
    mint: zero |> add(account, grant_token_name, -1),
    outputs: [pay(refund(), refunded)],
  }
    |> with_redeemer(0, Close)
}

fn run(role: Role, tx: Transaction) -> Bool {
  grant_guard.grant_guard.withdraw(
    role,
    funder(),
    refund(),
    team_policy,
    protocol_name,
    protocol_policy,
    protocol_name,
    "",
    "",
    Void,
    Script(#"00"),
    tx,
  )
}

// ------------------------------------------------------------------- opening

test open_pays_flat_fee_plus_one_percent() {
  // 100 ADA: 2 ADA flat + 1 ADA (1%).
  run(Admin, open_tx(100 * ada, 3 * ada))
}

test open_fee_short_by_one_lovelace() fail {
  run(Admin, open_tx(100 * ada, 3 * ada - 1))
}

test open_without_fee_output() fail {
  let tx = open_tx(100 * ada, 0)
  run(
    Admin,
    Transaction { ..tx, outputs: [account_output(account, 100 * ada)] },
  )
}

test open_without_funder_signature() fail {
  run(
    Admin,
    Transaction { ..open_tx(100 * ada, 3 * ada), extra_signatories: [] },
  )
}

test open_while_paused() fail {
  run(
    Admin,
    Transaction {
      ..open_tx(100 * ada, 3 * ada),
      reference_inputs: [protocol_input(protocol_policy, True)],
    },
  )
}

test open_with_forged_protocol_settings() fail {
  // A look-alike Settings UTxO under another policy, claiming zero fees.
  run(
    Admin,
    Transaction {
      ..open_tx(100 * ada, 0),
      reference_inputs: [protocol_input(forged_policy, False)],
    },
  )
}

test open_two_grants_with_one_fee() fail {
  // Two accounts opened, fee paid for one: the fee is summed, not per account.
  let tx = open_tx(100 * ada, 3 * ada)
  run(
    Admin,
    Transaction {
      ..tx,
      mint: tx.mint |> add(account_b, grant_token_name, 1),
      outputs: [account_output(account_b, 100 * ada), ..tx.outputs],
    },
  )
}

// ------------------------------------------------------------------ deposits

test deposit_pays_one_percent() {
  run(DepositGate, deposit_tx(50 * ada, ada / 2))
}

test deposit_skipping_fee() fail {
  run(DepositGate, deposit_tx(50 * ada, 0))
}

test deposit_while_paused() fail {
  run(
    DepositGate,
    Transaction {
      ..deposit_tx(50 * ada, ada / 2),
      reference_inputs: [protocol_input(protocol_policy, True)],
    },
  )
}

// ------------------------------------------------------------------- closing

test close_refunds_everything_to_funder() {
  run(Admin, close_tx([funder_key], 70 * ada))
}

test close_needs_no_protocol_settings() {
  // The refund never depends on the operator: no settings read at close.
  run(
    Admin,
    Transaction {
      ..close_tx([funder_key], 70 * ada),
      reference_inputs: [team_input(team_policy, [])],
    },
  )
}

test close_by_someone_else() fail {
  run(Admin, close_tx([other_key], 70 * ada))
}

test close_refund_short() fail {
  run(Admin, close_tx([funder_key], 70 * ada - 1))
}

test close_refund_sent_elsewhere() fail {
  let tx = close_tx([funder_key], 0)
  run(
    Admin,
    Transaction {
      ..tx,
      outputs: [pay(from_verification_key(other_key), 70 * ada)],
    },
  )
}

test close_two_accounts_one_refund() fail {
  // Double satisfaction: two accounts of 70 ADA, one 70 ADA refund.
  let tx = close_tx([funder_key], 70 * ada)
  let both = Transaction {
    ..tx,
    inputs: [spending(account_b, 1, 70 * ada), ..tx.inputs],
    mint: tx.mint |> add(account_b, grant_token_name, -1),
  }
  run(Admin, both |> with_redeemer(1, Close))
}

// ------------------------------------------------------------- reconfiguring

test reconfigure_refused_even_for_funder() fail {
  let tx = Transaction {
    ..base([funder_key]),
    inputs: [spending(account, 0, 70 * ada)],
    outputs: [account_output(account, 70 * ada)],
  }
  run(Admin, tx |> with_redeemer(0, UpdatePermissions { out_ix: 0 }))
}

// --------------------------------------------------------------- publishing

fn publish(role: Role, unregister: Bool, tx: Transaction) -> Bool {
  let credential = Script(#"00")
  let certificate = if unregister {
    UnregisterCredential { credential, refund: Never }
  } else {
    RegisterCredential { credential, deposit: Never }
  }
  grant_guard.grant_guard.publish(
    role,
    funder(),
    refund(),
    team_policy,
    protocol_name,
    protocol_policy,
    protocol_name,
    "",
    "",
    Void,
    certificate,
    tx,
  )
}

test registering_is_allowed() {
  publish(Admin, False, placeholder) && publish(DepositGate, False, placeholder)
}

test gate_leaves_with_its_account() {
  publish(DepositGate, True, close_tx([funder_key], 70 * ada))
}

test gate_unregistered_out_of_band() fail {
  // Unregistering the gate without closing would let deposits skip the fee.
  publish(DepositGate, True, placeholder)
}

test admin_never_unregistered() fail {
  publish(Admin, True, close_tx([funder_key], 70 * ada))
}

// ---------------------------------------------------------------- properties

/// An amount and a fee to pay on it, with the fee near the boundary half the
/// time (a few lovelace either side of what is owed), anywhere otherwise.
fn amount_and_fee(owed: fn(Int) -> Int) -> Fuzzer<(Int, Int)> {
  let lovelace <- fuzz.and_then(fuzz.int_between(1, 100_000_000_000_000))
  let near <- fuzz.and_then(fuzz.bool())
  let fee <- fuzz.map(
    if near {
      fuzz.int_between(owed(lovelace) - 3, owed(lovelace) + 3)
    } else {
      fuzz.int_between(0, 2 * owed(lovelace))
    },
  )
  (lovelace, fee)
}

fn open_owed(l: Int) -> Int {
  2 * ada + l / 100
}

fn deposit_owed(l: Int) -> Int {
  l / 100
}

fn opening() -> Fuzzer<(Int, Int)> {
  amount_and_fee(open_owed)
}

fn topping_up() -> Fuzzer<(Int, Int)> {
  amount_and_fee(deposit_owed)
}

/// Opening any amount passes exactly when the fee covers 2 ADA + 1%.
test prop_open_fee_is_exact(c via opening()) {
  let (lovelace, fee) = c
  run(Admin, open_tx(lovelace, fee)) == ( fee >= open_owed(lovelace) )
}

/// Topping up any amount passes exactly when the fee covers 1% (no flat fee).
test prop_deposit_fee_is_exact(c via topping_up()) {
  let (added, fee) = c
  run(DepositGate, deposit_tx(added, fee)) == ( fee >= deposit_owed(added) )
}

/// A close passes exactly when the refund covers all 70 ADA the account held.
test prop_close_refund_is_exact(refunded via fuzz.int_between(0, 140_000_000)) {
  run(Admin, close_tx([funder_key], refunded)) == ( refunded >= 70 * ada )
}

// ------------------------------------------------------- v2: notice, ADA only

/// The same close, with the team Settings showing `members`.
fn close_with_team(policy: ByteArray, members: List<ByteArray>) -> Transaction {
  let tx = close_tx([funder_key], 70 * ada)
  Transaction {
    ..tx,
    reference_inputs: [
      protocol_input(protocol_policy, False),
      team_input(policy, members),
    ],
  }
}

test closes_after_notice() {
  run(Admin, close_with_team(team_policy, []))
}

test closes_without_notice_while_the_team_can_still_pay() fail {
  run(Admin, close_with_team(team_policy, [team_key]))
}

test closes_against_a_forged_empty_team() fail {
  // An empty team under another policy is not this grant's team.
  let tx = close_tx([funder_key], 70 * ada)
  run(
    Admin,
    Transaction {
      ..tx,
      reference_inputs: [
        protocol_input(protocol_policy, False),
        team_input(forged_policy, []),
      ],
    },
  )
}

test closes_with_no_team_settings_at_all() fail {
  let tx = close_tx([funder_key], 70 * ada)
  run(
    Admin,
    Transaction {
      ..tx,
      reference_inputs: [protocol_input(protocol_policy, False)],
    },
  )
}

test opens_with_a_native_token_inside() fail {
  // A token would ride outside the caps, the fee and the refund.
  let tx = open_tx(100 * ada, 3 * ada)
  expect [acc, ..rest] = tx.outputs
  let stuffed = Output {
    ..acc,
    value: acc.value |> add(forged_policy, "USD", 1_000_000),
  }
  run(Admin, Transaction { ..tx, outputs: [stuffed, ..rest] })
}

test deposits_a_native_token() fail {
  let tx = deposit_tx(10 * ada, ada / 10)
  expect [acc, ..rest] = tx.outputs
  let stuffed = Output {
    ..acc,
    value: acc.value |> add(forged_policy, "USD", 1_000_000),
  }
  run(DepositGate, Transaction { ..tx, outputs: [stuffed, ..rest] })
}

test deposits_a_negative_amount() fail {
  // 10 ADA leaves the account under a Deposit redeemer; it must not count
  // against another account's fee.
  run(DepositGate, deposit_tx(-10 * ada, 0))
}

test deposits_with_no_continuing_account() fail {
  let tx = deposit_tx(10 * ada, ada / 10)
  expect [_acc, ..rest] = tx.outputs
  run(DepositGate, Transaction { ..tx, outputs: rest })
}

// ------------------------------------------------------------- v3: fee cap

/// The live protocol Settings replaced by ones holding these fee terms.
fn with_terms(tx: Transaction, flat_fee: Int, fee_bps: Int) -> Transaction {
  Transaction {
    ..tx,
    reference_inputs: [
      protocol_input_with(
        protocol_policy,
        GrantProtocol {
          fee_address: fee_address(),
          flat_fee,
          fee_bps,
          paused: False,
        },
      ),
      team_input(team_policy, []),
    ],
  }
}

test opens_at_the_fee_cap() {
  // 10 ADA flat + 5% of 100 ADA = 15 ADA.
  run(
    Admin,
    open_tx(100 * ada, 15 * ada) |> with_terms(max_flat_fee, max_fee_bps),
  )
}

test opens_at_the_cap_paying_one_lovelace_short() fail {
  run(
    Admin,
    open_tx(100 * ada, 15 * ada - 1) |> with_terms(max_flat_fee, max_fee_bps),
  )
}

test opens_with_the_rate_one_bps_over_the_cap() fail {
  // Paying far more than owed does not help: over-cap terms refuse money in.
  run(
    Admin,
    open_tx(100 * ada, 50 * ada) |> with_terms(2 * ada, max_fee_bps + 1),
  )
}

test opens_with_the_flat_fee_one_lovelace_over_the_cap() fail {
  run(Admin, open_tx(100 * ada, 50 * ada) |> with_terms(max_flat_fee + 1, 100))
}

test opens_with_a_negative_rate() fail {
  // A negative rate would make the fee owed shrink below the flat fee.
  run(Admin, open_tx(100 * ada, 50 * ada) |> with_terms(2 * ada, -1))
}

test opens_with_a_negative_flat_fee() fail {
  run(Admin, open_tx(100 * ada, 50 * ada) |> with_terms(-1, 100))
}

test deposits_under_over_cap_terms() fail {
  run(DepositGate, deposit_tx(50 * ada, 50 * ada) |> with_terms(2 * ada, 1_000))
}

test closes_under_over_cap_terms() {
  // A close reads no protocol Settings, so the funder's refund never waits on
  // the operator fixing the fee.
  run(
    Admin,
    close_tx([funder_key], 70 * ada) |> with_terms(max_flat_fee + 1, 10_000),
  )
}

test pays_under_over_cap_terms() {
  // A team payment: no money enters, so the guard reads no fee terms.
  let tx = Transaction {
    ..base([]),
    inputs: [spending(account, 0, 100 * ada)],
    outputs: [
      account_output(account, 60 * ada),
      pay(from_verification_key(other_key), 40 * ada),
    ],
  }
  run(DepositGate, tx |> with_redeemer(0, Pay) |> with_terms(-5, 10_000))
}

fn any_terms() -> Fuzzer<(Int, Int)> {
  let flat_fee <- fuzz.and_then(fuzz.int_between(-1_000, 2 * max_flat_fee))
  let fee_bps <- fuzz.map(fuzz.int_between(-100, 2 * max_fee_bps))
  (flat_fee, fee_bps)
}

/// With the fee paid in full, opening passes exactly when the operator's
/// terms are inside the cap.
test prop_fee_cap_is_exact(c via any_terms()) {
  let (flat_fee, fee_bps) = c
  let generous = 100 * ada
  let in_cap = and {
    flat_fee >= 0,
    flat_fee <= max_flat_fee,
    fee_bps >= 0,
    fee_bps <= max_fee_bps,
  }
  run(Admin, open_tx(100 * ada, generous) |> with_terms(flat_fee, fee_bps)) == in_cap
}

// ------------------------------------------------- v3: a stablecoin budget

const tusd_policy = #"75757575757575757575757575757575757575757575757575757575"

const tusd_name = "tUSD"

/// One test dollar, in base units (6 decimals).
const usd = 1_000_000

fn tusd(units: Int) -> Assets {
  zero |> add(tusd_policy, tusd_name, units)
}

/// The guard of a tUSD grant.
fn run_usd(role: Role, tx: Transaction) -> Bool {
  grant_guard.grant_guard.withdraw(
    role,
    funder(),
    refund(),
    team_policy,
    protocol_name,
    protocol_policy,
    protocol_name,
    tusd_policy,
    tusd_name,
    Void,
    Script(#"00"),
    tx,
  )
}

/// A tUSD account: 2 ADA of min-ADA riding along, `units` of the budget.
fn usd_account(h: ByteArray, units: Int) -> Output {
  let o = account_output(h, 2 * ada)
  Output { ..o, value: o.value |> merge(tusd(units)) }
}

fn pay_both(address: Address, lovelace: Int, units: Int) -> Output {
  let o = pay(address, lovelace)
  Output { ..o, value: o.value |> merge(tusd(units)) }
}

/// Lovelace owed on opening one tUSD account: 2 ADA flat + 1% of its 2 ADA.
const usd_open_lovelace_fee = 2 * ada + 2 * ada / 100

/// Open one tUSD grant holding `units`, paying `units_fee` of tUSD (and the
/// lovelace fee in full) to the fee address.
fn open_usd_tx(units: Int, units_fee: Int) -> Transaction {
  Transaction {
    ..base([funder_key]),
    mint: zero |> add(account, grant_token_name, 1),
    outputs: [
      usd_account(account, units),
      pay_both(fee_address(), usd_open_lovelace_fee, units_fee),
    ],
  }
}

fn spending_usd(h: ByteArray, i: Int, units: Int) -> Input {
  Input { output_reference: ref(i), output: usd_account(h, units) }
}

/// Deposit `added` tUSD into an account holding 1000 tUSD, paying
/// `units_fee` of tUSD. No lovelace enters, so none is owed.
fn deposit_usd_tx(added: Int, units_fee: Int) -> Transaction {
  Transaction {
    ..base([]),
    inputs: [spending_usd(account, 0, 1_000 * usd)],
    outputs: [
      usd_account(account, 1_000 * usd + added),
      pay_both(fee_address(), 1 * ada, units_fee),
    ],
  }
    |> with_redeemer(0, Deposit { out_ix: 0 })
}

/// Close an account holding 2 ADA and 700 tUSD, refunding `lovelace` and
/// `units`.
fn close_usd_tx(lovelace: Int, units: Int) -> Transaction {
  Transaction {
    ..base([funder_key]),
    inputs: [spending_usd(account, 0, 700 * usd)],
    mint: zero |> add(account, grant_token_name, -1),
    outputs: [pay_both(refund(), lovelace, units)],
  }
    |> with_redeemer(0, Close)
}

/// Add a third asset to the first output (the account).
fn stuff_first(tx: Transaction) -> Transaction {
  expect [acc, ..rest] = tx.outputs
  let stuffed = Output {
    ..acc,
    value: acc.value |> add(forged_policy, "USD", 1_000_000),
  }
  Transaction { ..tx, outputs: [stuffed, ..rest] }
}

test usd_open_pays_fee_in_lovelace_and_tusd() {
  // 1000 tUSD: 1% is 10 tUSD, on top of the lovelace fee.
  run_usd(Admin, open_usd_tx(1_000 * usd, 10 * usd))
}

test usd_open_fee_short_by_one_unit() fail {
  run_usd(Admin, open_usd_tx(1_000 * usd, 10 * usd - 1))
}

test usd_open_fee_paid_in_lovelace_instead() fail {
  // 50 extra ADA to the fee address do not pay a tUSD fee.
  let tx = open_usd_tx(1_000 * usd, 0)
  expect [acc, _fee] = tx.outputs
  run_usd(
    Admin,
    Transaction {
      ..tx,
      outputs: [acc, pay(fee_address(), usd_open_lovelace_fee + 50 * ada)],
    },
  )
}

test usd_open_fee_paid_in_a_look_alike_token() fail {
  let tx = open_usd_tx(1_000 * usd, 0)
  expect [acc, _fee] = tx.outputs
  let fake = pay(fee_address(), usd_open_lovelace_fee)
  run_usd(
    Admin,
    Transaction {
      ..tx,
      outputs: [
        acc,
        Output {
          ..fake,
          value: fake.value |> add(forged_policy, tusd_name, 10 * usd),
        },
      ],
    },
  )
}

test usd_open_lovelace_fee_still_owed() fail {
  let tx = open_usd_tx(1_000 * usd, 10 * usd)
  expect [acc, _fee] = tx.outputs
  run_usd(
    Admin,
    Transaction {
      ..tx,
      outputs: [
        acc,
        pay_both(fee_address(), usd_open_lovelace_fee - 1, 10 * usd),
      ],
    },
  )
}

test usd_deposit_pays_one_percent_in_tusd() {
  run_usd(DepositGate, deposit_usd_tx(500 * usd, 5 * usd))
}

test usd_deposit_skipping_the_tusd_fee() fail {
  // Only tUSD enters, no lovelace: the deposit still owes its fee.
  run_usd(DepositGate, deposit_usd_tx(500 * usd, 0))
}

test usd_deposit_while_paused() fail {
  run_usd(
    DepositGate,
    Transaction {
      ..deposit_usd_tx(500 * usd, 5 * usd),
      reference_inputs: [protocol_input(protocol_policy, True)],
    },
  )
}

test usd_deposit_of_a_negative_amount() fail {
  // 100 tUSD leave under a Deposit redeemer while 10 ADA come in: it must not
  // count as a deposit, nor offset another account's fee.
  let tx = deposit_usd_tx(-100 * usd, 0)
  expect [acc, fee] = tx.outputs
  run_usd(
    DepositGate,
    Transaction {
      ..tx,
      outputs: [
        Output { ..acc, value: acc.value |> merge(from_lovelace(10 * ada)) },
        fee,
      ],
    },
  )
}

test usd_close_refunds_lovelace_and_tusd() {
  run_usd(Admin, close_usd_tx(2 * ada, 700 * usd))
}

test usd_close_refund_short_in_tusd() fail {
  run_usd(Admin, close_usd_tx(2 * ada, 700 * usd - 1))
}

test usd_close_refund_short_in_lovelace() fail {
  run_usd(Admin, close_usd_tx(2 * ada - 1, 700 * usd))
}

test usd_close_refund_in_lovelace_only() fail {
  // The funder gets ADA worth more than the tUSD, but not the tUSD.
  run_usd(Admin, close_usd_tx(800 * ada, 0))
}

test usd_close_tusd_sent_elsewhere() fail {
  let tx = close_usd_tx(2 * ada, 0)
  run_usd(
    Admin,
    Transaction {
      ..tx,
      outputs: [
        pay(refund(), 2 * ada),
        pay_both(from_verification_key(other_key), 0, 700 * usd),
      ],
    },
  )
}

test usd_close_under_over_cap_terms() {
  run_usd(Admin, close_usd_tx(2 * ada, 700 * usd) |> with_terms(-1, 10_000))
}

test usd_open_under_over_cap_terms() fail {
  run_usd(
    Admin,
    open_usd_tx(1_000 * usd, 500 * usd) |> with_terms(2 * ada, max_fee_bps + 1),
  )
}

test usd_open_at_the_fee_cap() {
  // 5% of 1000 tUSD is 50 tUSD; 10 ADA flat + 5% of 2 ADA in lovelace.
  let tx = open_usd_tx(1_000 * usd, 50 * usd)
  expect [acc, _fee] = tx.outputs
  run_usd(
    Admin,
    Transaction {
      ..tx,
      outputs: [acc, pay_both(fee_address(), 10 * ada + ada / 10, 50 * usd)],
    }
      |> with_terms(max_flat_fee, max_fee_bps),
  )
}

test usd_opens_with_a_third_asset() fail {
  run_usd(Admin, open_usd_tx(1_000 * usd, 10 * usd) |> stuff_first)
}

test usd_deposits_a_third_asset() fail {
  run_usd(DepositGate, deposit_usd_tx(500 * usd, 5 * usd) |> stuff_first)
}

test usd_opens_with_another_token_under_the_tusd_policy() fail {
  // Same policy, other name: not the budget asset.
  let tx = open_usd_tx(1_000 * usd, 10 * usd)
  expect [acc, ..rest] = tx.outputs
  let stuffed = Output {
    ..acc,
    value: acc.value |> add(tusd_policy, "tEUR", 1),
  }
  run_usd(Admin, Transaction { ..tx, outputs: [stuffed, ..rest] })
}

test ada_guard_refuses_a_tusd_account() fail {
  // An ADA grant's guard counts no tUSD, so it lets none in.
  run(Admin, open_usd_tx(1_000 * usd, 10 * usd))
}

test usd_open_two_grants_with_one_tusd_fee() fail {
  // Double satisfaction: two 1000 tUSD accounts, a tUSD fee for one (both
  // lovelace fees paid).
  let tx = open_usd_tx(1_000 * usd, 10 * usd)
  run_usd(
    Admin,
    Transaction {
      ..tx,
      mint: tx.mint |> add(account_b, grant_token_name, 1),
      outputs: [
        usd_account(account_b, 1_000 * usd),
        pay(fee_address(), usd_open_lovelace_fee),
        ..tx.outputs
      ],
    },
  )
}

test usd_open_two_grants_paying_both_fees() {
  // The control: the same two accounts with both fees paid.
  let tx = open_usd_tx(1_000 * usd, 10 * usd)
  run_usd(
    Admin,
    Transaction {
      ..tx,
      mint: tx.mint |> add(account_b, grant_token_name, 1),
      outputs: [
        usd_account(account_b, 1_000 * usd),
        pay_both(fee_address(), usd_open_lovelace_fee, 10 * usd),
        ..tx.outputs
      ],
    },
  )
}

test usd_deposit_into_two_accounts_with_one_fee() fail {
  let tx = deposit_usd_tx(500 * usd, 5 * usd)
  let both = Transaction {
    ..tx,
    inputs: [spending_usd(account_b, 1, 1_000 * usd), ..tx.inputs],
    outputs: [usd_account(account_b, 1_500 * usd), ..tx.outputs],
  }
  run_usd(DepositGate, both |> with_redeemer(1, Deposit { out_ix: 0 }))
}

test usd_close_two_accounts_one_refund() fail {
  // Double satisfaction: two accounts of 700 tUSD, one 700 tUSD refund (and
  // all the lovelace of both).
  let tx = close_usd_tx(4 * ada, 700 * usd)
  let both = Transaction {
    ..tx,
    inputs: [spending_usd(account_b, 1, 700 * usd), ..tx.inputs],
    mint: tx.mint |> add(account_b, grant_token_name, -1),
  }
  run_usd(Admin, both |> with_redeemer(1, Close))
}

test usd_close_two_accounts_full_refund() {
  let tx = close_usd_tx(4 * ada, 1_400 * usd)
  let both = Transaction {
    ..tx,
    inputs: [spending_usd(account_b, 1, 700 * usd), ..tx.inputs],
    mint: tx.mint |> add(account_b, grant_token_name, -1),
  }
  run_usd(Admin, both |> with_redeemer(1, Close))
}

test usd_pays_under_over_cap_terms() {
  // A team payment of 40 tUSD: nothing enters, no fee terms are read.
  let tx = Transaction {
    ..base([]),
    inputs: [spending_usd(account, 0, 100 * usd)],
    outputs: [
      usd_account(account, 60 * usd),
      pay_both(from_verification_key(other_key), 0, 40 * usd),
    ],
  }
  run_usd(DepositGate, tx |> with_redeemer(0, Pay) |> with_terms(-5, 10_000))
}

// ------------------------------------------ v3: properties of the arithmetic

/// Output quantities are never negative on chain, so neither are the fees and
/// refunds the fuzzers try.
fn non_negative(n: Int) -> Int {
  if n < 0 {
    0
  } else {
    n
  }
}

/// Any fee rate in the cap, any amount, a fee near what is owed half the time.
fn rate_amount_and_fee() -> Fuzzer<(Int, Int, Int)> {
  let fee_bps <- fuzz.and_then(fuzz.int_between(0, max_fee_bps))
  let units <- fuzz.and_then(fuzz.int_between(0, 10_000_000_000_000))
  let owed = units * fee_bps / 10_000
  let near <- fuzz.and_then(fuzz.bool())
  let fee <- fuzz.map(
    if near {
      fuzz.int_between(non_negative(owed - 3), owed + 3)
    } else {
      fuzz.int_between(0, 2 * owed + 1)
    },
  )
  (fee_bps, units, fee)
}

/// Opening a tUSD grant at any rate in the cap passes exactly when the tUSD
/// fee covers the rate on what went in (lovelace fee paid generously).
test prop_usd_open_fee_is_exact(c via rate_amount_and_fee()) {
  let (fee_bps, units, fee) = c
  let tx = open_usd_tx(units, fee)
  expect [acc, _] = tx.outputs
  let tx = Transaction {
    ..tx,
    outputs: [acc, pay_both(fee_address(), 20 * ada, fee)],
  }
    |> with_terms(2 * ada, fee_bps)
  run_usd(Admin, tx) == ( fee >= units * fee_bps / 10_000 )
}

/// A tUSD top-up at any rate in the cap passes exactly when its tUSD fee is
/// covered.
test prop_usd_deposit_fee_is_exact(c via rate_amount_and_fee()) {
  let (fee_bps, units, fee) = c
  let tx = deposit_usd_tx(units, fee) |> with_terms(2 * ada, fee_bps)
  run_usd(DepositGate, tx) == ( fee >= units * fee_bps / 10_000 )
}

fn two_openings() -> Fuzzer<(Int, Int, Int)> {
  let a <- fuzz.and_then(fuzz.int_between(0, 1_000_000_000_000))
  let b <- fuzz.and_then(fuzz.int_between(0, 1_000_000_000_000))
  let owed = ( a + b ) / 100
  let fee <- fuzz.map(fuzz.int_between(non_negative(owed - 3), owed + 3))
  (a, b, fee)
}

/// Two tUSD grants opened together owe the fee on the sum: one fee output is
/// never counted for both.
test prop_usd_two_openings_owe_the_sum(c via two_openings()) {
  let (a, b, fee) = c
  let tx = Transaction {
    ..base([funder_key]),
    mint: zero
      |> add(account, grant_token_name, 1)
      |> add(account_b, grant_token_name, 1),
    outputs: [
      usd_account(account, a),
      usd_account(account_b, b),
      pay_both(fee_address(), 2 * usd_open_lovelace_fee, fee),
    ],
  }
  run_usd(Admin, tx) == ( fee >= ( a + b ) / 100 )
}

fn held_and_refund() -> Fuzzer<(Int, Int, Int)> {
  let held_a <- fuzz.and_then(fuzz.int_between(0, 1_000_000_000_000))
  let held_b <- fuzz.and_then(fuzz.int_between(0, 1_000_000_000_000))
  let near <- fuzz.and_then(fuzz.bool())
  let total = held_a + held_b
  let refunded <- fuzz.map(
    if near {
      fuzz.int_between(non_negative(total - 3), total + 3)
    } else {
      fuzz.int_between(0, 2 * total)
    },
  )
  (held_a, held_b, refunded)
}

/// Closing two tUSD accounts together passes exactly when the refund covers
/// the tUSD of both (lovelace refunded in full).
test prop_usd_refund_is_exact(c via held_and_refund()) {
  let (held_a, held_b, refunded) = c
  let tx = Transaction {
    ..base([funder_key]),
    inputs: [
      spending_usd(account, 0, held_a),
      spending_usd(account_b, 1, held_b),
    ],
    mint: zero
      |> add(account, grant_token_name, -1)
      |> add(account_b, grant_token_name, -1),
    outputs: [pay_both(refund(), 4 * ada, refunded)],
  }
    |> with_redeemer(0, Close)
    |> with_redeemer(1, Close)
  run_usd(Admin, tx) == ( refunded >= held_a + held_b )
}
