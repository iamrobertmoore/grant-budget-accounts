use cardano/address.{Address, Credential}
use cardano/assets.{AssetName, PolicyId}
use cardano/certificate.{Certificate, RegisterCredential, UnregisterCredential}
use cardano/transaction.{Transaction}
use contracts_library/authorization.{is_authorized}
use grant.{
  Budget, activity, budget_only_rule, closes_an_account, fee_rule, notice_rule,
  refund_rule,
}

/// Which job this instance does. Two instances of the same code, two hashes.
pub type Role {
  /// The grant account's admin: opening (the fee) and closing (notice given,
  /// then the refund), both only with the funder's authorization.
  /// Reconfiguring is refused.
  Admin
  /// Listed in the account's `depositors`: every deposit pays the fee.
  DepositGate
}

/// Our one validator. It runs as a withdraw-0 script (the library's pluggable
/// authorization), next to the unmodified library Smart wallet.
///
/// `team_policy` is the grant's own team Settings, seeded by a UTxO of the
/// funder's, so every grant has its own instance. `budget_policy` and
/// `budget_name` name the asset the budget is counted in: `""`, `""` for ADA.
validator grant_guard(
  role: Role,
  funder: Credential,
  refund: Address,
  team_policy: PolicyId,
  team_name: AssetName,
  protocol_policy: PolicyId,
  protocol_name: AssetName,
  budget_policy: PolicyId,
  budget_name: AssetName,
) {
  withdraw(_redeemer: Data, _account: Credential, tx: Transaction) {
    let budget = Budget { policy: budget_policy, name: budget_name }
    let a = activity(tx, budget)
    and {
      fee_rule(a, tx, protocol_policy, protocol_name, budget),
      budget_only_rule(tx, budget),
      !a.reconfigured,
      when role is {
        Admin -> and {
            is_authorized(funder, tx.extra_signatories, tx.withdrawals),
            notice_rule(a, tx, team_policy, team_name),
            refund_rule(a, refund, tx, budget),
          }
        DepositGate -> True
      },
    }
  }

  publish(_redeemer: Data, certificate: Certificate, tx: Transaction) {
    when certificate is {
      RegisterCredential { .. } -> True
      // Leaves only with its account: the gate when the account's NFT burns.
      UnregisterCredential { .. } ->
        when role is {
          DepositGate -> closes_an_account(tx)
          Admin -> False
        }
      _ -> False
    }
  }

  else(_) {
    fail
  }
}
