//// More grant_guard tests, each written to kill a mutant that survived the
//// first suite (see MUTATION.md). Every one pins down an edge the first suite
//// never stood on: an exact fee boundary, a zero or one-lovelace deposit, an
//// opening with a live team, a stray mint next to a gate leaving, and a
//// certificate that is neither a registration nor an unregistration. The
//// second part does the same for the stablecoin budget and the fee cap.

use cardano/address.{
  Address, Credential, Script, VerificationKey, from_script,
  from_verification_key,
}
use cardano/assets.{Assets, add, from_lovelace, merge, zero}
use cardano/certificate.{
  Certificate, DelegateBlockProduction, DelegateCredential, UnregisterCredential,
}
use cardano/transaction.{
  InlineDatum, Input, NoDatum, Output, OutputReference, Spend, Transaction,
  placeholder,
}
use contracts_library/settings/types.{SettingsDatum} as settings_types
use contracts_library/smart_wallet/types.{
  Close, Deposit, SpendRedeemer, WalletConfig,
}
use grant.{GrantProtocol, grant_token_name}
use grant_guard.{Admin, DepositGate, Role}

// ---------------------------------------------------------------- fixtures

const funder_key = #"f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0"

const fee_key = #"fefefefefefefefefefefefefefefefefefefefefefefefefefefefe"

const team_key = #"7e7e7e7e7e7e7e7e7e7e7e7e7e7e7e7e7e7e7e7e7e7e7e7e7e7e7e7e"

const account = #"a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1"

const account_b = #"b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2"

const other_policy = #"d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1"

const protocol_policy =
  #"c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1"

const team_policy = #"e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1"

const settings_name = "settings"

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

fn ref(i: Int) -> OutputReference {
  OutputReference {
    transaction_id: #"0000000000000000000000000000000000000000000000000000000000000000",
    output_index: i,
  }
}

fn settings_input(i: Int, policy: ByteArray, current: Data) -> Input {
  Input {
    output_reference: ref(i),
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

/// 2 ADA per grant plus 1% of everything paid in.
fn protocol_input(paused: Bool) -> Input {
  let p: Data = GrantProtocol {
    fee_address: fee_address(),
    flat_fee: 2 * ada,
    fee_bps: 100,
    paused,
  }
  settings_input(99, protocol_policy, p)
}

fn team_input(members: List<ByteArray>) -> Input {
  let t: Data = WalletConfig { members, threshold: 1 }
  settings_input(98, team_policy, t)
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

fn base(signers: List<ByteArray>, paused: Bool, team: List<ByteArray>) {
  Transaction {
    ..placeholder,
    reference_inputs: [protocol_input(paused), team_input(team)],
    extra_signatories: signers,
  }
}

fn with_redeemer(tx: Transaction, i: Int, r: SpendRedeemer) -> Transaction {
  let data: Data = r
  Transaction { ..tx, redeemers: [Pair(Spend(ref(i)), data), ..tx.redeemers] }
}

/// Open one grant holding `lovelace` with the given team, paying `fee`.
fn open_tx(lovelace: Int, fee: Int, team: List<ByteArray>) -> Transaction {
  Transaction {
    ..base([funder_key], False, team),
    mint: zero |> add(account, grant_token_name, 1),
    outputs: [account_output(account, lovelace), pay(fee_address(), fee)],
  }
}

/// Deposit `added` into an account holding 100 ADA, paying `fee`.
fn deposit_tx(added: Int, fee: Int, paused: Bool) -> Transaction {
  Transaction {
    ..base([], paused, []),
    inputs: [
      Input {
        output_reference: ref(0),
        output: account_output(account, 100 * ada),
      },
    ],
    outputs: [
      account_output(account, 100 * ada + added),
      pay(fee_address(), fee),
    ],
  }
    |> with_redeemer(0, Deposit { out_ix: 0 })
}

/// Close an account holding 70 ADA after notice, refunding all of it.
fn close_tx() -> Transaction {
  Transaction {
    ..base([funder_key], False, []),
    inputs: [
      Input {
        output_reference: ref(0),
        output: account_output(account, 70 * ada),
      },
    ],
    mint: zero |> add(account, grant_token_name, -1),
    outputs: [pay(refund(), 70 * ada)],
  }
    |> with_redeemer(0, Close)
}

// The validator under test, with this file's fixed parameters.
fn run(role: Role, tx: Transaction) -> Bool {
  grant_guard.grant_guard.withdraw(
    role,
    funder(),
    refund(),
    team_policy,
    settings_name,
    protocol_policy,
    settings_name,
    "",
    "",
    Void,
    Script(#"00"),
    tx,
  )
}

fn publish(role: Role, certificate: Certificate, tx: Transaction) -> Bool {
  grant_guard.grant_guard.publish(
    role,
    funder(),
    refund(),
    team_policy,
    settings_name,
    protocol_policy,
    settings_name,
    "",
    "",
    Void,
    certificate,
    tx,
  )
}

// ------------------------------------------------------------ fee boundaries

test open_fee_is_rounded_down_at_the_boundary() {
  // 1% of 100 ADA less one lovelace is 999_999.99: 999_999 is owed, not a
  // lovelace more. Kills an off-by-one in where the opened sum starts.
  run(Admin, open_tx(100 * ada - 1, 2 * ada + 999_999, []))
}

test open_fee_one_lovelace_short_at_the_boundary() fail {
  run(Admin, open_tx(100 * ada - 1, 2 * ada + 999_998, []))
}

test a_grant_token_outside_any_account_adds_no_lovelace() {
  // A second GRANT token is minted but sits at no account. Only lovelace
  // actually held by an account is charged 1%; the extra grant still pays
  // its flat fee.
  let tx = open_tx(100 * ada - 1, 4 * ada + 999_999, [])
  run(
    Admin,
    Transaction { ..tx, mint: tx.mint |> add(account_b, grant_token_name, 1) },
  )
}

// ------------------------------------------------------------------ deposits

test a_zero_deposit_is_not_refused() {
  // Adding nothing is not money entering: no fee, no protocol read. The
  // library decides whether such a spend is allowed at all.
  run(DepositGate, deposit_tx(0, 0, False))
}

test a_one_lovelace_deposit_is_refused_while_paused() fail {
  // Any lovelace entering reads the protocol, however small the fee on it.
  run(DepositGate, deposit_tx(1, 0, True))
}

test a_one_lovelace_deposit_pays_nothing_when_live() {
  run(DepositGate, deposit_tx(1, 0, False))
}

// ----------------------------------------------------------------- opening

test opens_with_a_live_team() {
  // The ordinary case: the team is populated when the grant opens. Notice
  // (an empty team) is required only to close.
  run(Admin, open_tx(100 * ada, 3 * ada, [team_key]))
}

// --------------------------------------------------------------- publishing

test gate_does_not_leave_when_another_token_is_minted() fail {
  // Minting some other token is not closing an account: the gate stays.
  let tx = Transaction {
    ..placeholder,
    mint: zero |> add(other_policy, "X", 1),
  }
  publish(
    DepositGate,
    UnregisterCredential { credential: Script(#"00"), refund: Never },
    tx,
  )
}

test gate_does_not_leave_when_another_token_is_burned() fail {
  let tx = Transaction {
    ..placeholder,
    mint: zero |> add(other_policy, "X", -1),
  }
  publish(
    DepositGate,
    UnregisterCredential { credential: Script(#"00"), refund: Never },
    tx,
  )
}

test gate_leaves_with_its_account_despite_another_mint() {
  let tx = close_tx()
  publish(
    DepositGate,
    UnregisterCredential { credential: Script(#"00"), refund: Never },
    Transaction { ..tx, mint: tx.mint |> add(other_policy, "X", 1) },
  )
}

fn delegation() -> Certificate {
  DelegateCredential {
    credential: Script(#"00"),
    delegate: DelegateBlockProduction { stake_pool: #"0101" },
  }
}

test gate_cannot_be_delegated() fail {
  publish(DepositGate, delegation(), close_tx())
}

test admin_cannot_be_delegated() fail {
  publish(Admin, delegation(), close_tx())
}

// ======================================= second pass: stablecoin and fee cap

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
    settings_name,
    protocol_policy,
    settings_name,
    tusd_policy,
    tusd_name,
    Void,
    Script(#"00"),
    tx,
  )
}

/// The protocol Settings replaced by ones holding these terms.
fn with_terms(tx: Transaction, flat_fee: Int, fee_bps: Int) -> Transaction {
  let p: Data = GrantProtocol {
    fee_address: fee_address(),
    flat_fee,
    fee_bps,
    paused: False,
  }
  Transaction {
    ..tx,
    reference_inputs: [settings_input(99, protocol_policy, p), team_input([])],
  }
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

/// Open one tUSD grant holding `units`, paying the lovelace fee in full
/// (2 ADA flat + 1% of its 2 ADA) and `units_fee` of tUSD.
fn open_usd_tx(units: Int, units_fee: Int) -> Transaction {
  Transaction {
    ..base([funder_key], False, []),
    mint: zero |> add(account, grant_token_name, 1),
    outputs: [
      usd_account(account, units),
      pay_both(fee_address(), 2 * ada + 2 * ada / 100, units_fee),
    ],
  }
}

/// Deposit `added` tUSD (no lovelace) into an account holding 1000 tUSD.
fn deposit_usd_tx(added: Int, units_fee: Int, paused: Bool) -> Transaction {
  Transaction {
    ..base([], paused, []),
    inputs: [
      Input {
        output_reference: ref(0),
        output: usd_account(account, 1_000 * usd),
      },
    ],
    outputs: [
      usd_account(account, 1_000 * usd + added),
      pay_both(fee_address(), ada, units_fee),
    ],
  }
    |> with_redeemer(0, Deposit { out_ix: 0 })
}

/// Close a tUSD account holding 2 ADA and `held` tUSD, refunding all the
/// lovelace and `units` of tUSD.
fn close_usd_tx(held: Int, units: Int) -> Transaction {
  Transaction {
    ..base([funder_key], False, []),
    inputs: [
      Input { output_reference: ref(0), output: usd_account(account, held) },
    ],
    mint: zero |> add(account, grant_token_name, -1),
    outputs: [pay_both(refund(), 2 * ada, units)],
  }
    |> with_redeemer(0, Close)
}

/// Put one more token in the first output (the account).
fn with_extra_token(tx: Transaction, policy: ByteArray, name: ByteArray) {
  expect [acc, ..rest] = tx.outputs
  let stuffed = Output { ..acc, value: acc.value |> add(policy, name, 1) }
  Transaction { ..tx, outputs: [stuffed, ..rest] }
}

// ------------------------------------------------ the tUSD fee, at the edge

test usd_open_fee_is_rounded_down_at_the_boundary() {
  // 1% of 100 tUSD less one unit is 999_999.99 units: 999_999 is owed.
  run_usd(Admin, open_usd_tx(100 * usd - 1, 999_999))
}

test usd_open_fee_one_unit_short_at_the_boundary() fail {
  run_usd(Admin, open_usd_tx(100 * usd - 1, 999_998))
}

test usd_deposit_owing_one_unit_must_pay_it() fail {
  // 1% of 100 units is exactly 1 unit: the smallest fee there is.
  run_usd(DepositGate, deposit_usd_tx(100, 0, False))
}

test usd_deposit_owing_one_unit_pays_it() {
  run_usd(DepositGate, deposit_usd_tx(100, 1, False))
}

test usd_deposit_of_one_unit_is_refused_while_paused() fail {
  // No lovelace enters, only one unit of tUSD: still money in.
  run_usd(DepositGate, deposit_usd_tx(1, 0, True))
}

test usd_deposit_of_one_unit_pays_nothing_when_live() {
  run_usd(DepositGate, deposit_usd_tx(1, 0, False))
}

// --------------------------------------------- the tUSD refund, at the edge

test usd_close_of_one_unit_must_refund_it() fail {
  run_usd(Admin, close_usd_tx(1, 0))
}

test usd_close_of_one_unit_refunds_it() {
  run_usd(Admin, close_usd_tx(1, 1))
}

// ------------------------------------------------- the fee cap's lower edge

test opens_with_no_rate_at_all() {
  // A zero rate is inside the cap: only the flat fee is owed.
  run(Admin, open_tx(100 * ada, 2 * ada, []) |> with_terms(2 * ada, 0))
}

test opens_with_no_flat_fee_at_all() {
  // A zero flat fee is inside the cap: only 1% is owed.
  run(Admin, open_tx(100 * ada, ada, []) |> with_terms(0, 100))
}

test usd_opens_with_no_fee_at_all() {
  run_usd(Admin, open_usd_tx(100 * usd, 0) |> with_terms(0, 0))
}

// ----------------------------------------------- only the account's own NFT

test opens_with_a_second_token_under_the_account_policy() fail {
  // The account's policy may mint only its GRANT token into it.
  run(Admin, open_tx(100 * ada, 3 * ada, []) |> with_extra_token(account, "X"))
}

test opens_with_a_grant_named_token_of_another_policy() fail {
  run(
    Admin,
    open_tx(100 * ada, 3 * ada, [])
      |> with_extra_token(other_policy, grant_token_name),
  )
}

test usd_opens_with_a_second_token_under_the_account_policy() fail {
  run_usd(Admin, open_usd_tx(100 * usd, usd) |> with_extra_token(account, "X"))
}
