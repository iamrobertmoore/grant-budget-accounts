use cardano/address.{Address, Credential}
use cardano/assets.{AssetName, PolicyId}
use cardano/certificate.{Certificate, RegisterCredential, UnregisterCredential}
use cardano/transaction.{OutputReference, Transaction}
use contracts_library/authorization.{is_authorized}
use grant.{activity, closes_an_account, fee_rule, read_protocol, refund_rule}

/// Which job this instance does. Two instances of the same code, two hashes.
pub type Role {
  /// The grant account's admin: opening (the fee) and closing (the refund),
  /// both only with the funder's authorization. Reconfiguring is refused.
  Admin
  /// Listed in the account's `depositors`: every deposit pays the fee.
  DepositGate
}

/// Our one validator. It runs as a withdraw-0 script (the library's pluggable
/// authorization), next to the unmodified library Smart wallet.
///
/// `nonce` is the account's own seed, so every grant has its own instance.
validator grant_guard(
  role: Role,
  funder: Credential,
  refund: Address,
  _nonce: OutputReference,
  protocol_policy: PolicyId,
  protocol_name: AssetName,
) {
  withdraw(_redeemer: Data, _account: Credential, tx: Transaction) {
    let a = activity(tx)
    let p = read_protocol(tx, protocol_policy, protocol_name)
    and {
      fee_rule(p, a, tx),
      !a.reconfigured,
      when role is {
        Admin -> and {
            is_authorized(funder, tx.extra_signatories, tx.withdrawals),
            refund_rule(a, refund, tx),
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
