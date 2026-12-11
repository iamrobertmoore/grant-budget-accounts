# Security

Each attack below has a test. Devnet tests run against a local Yaci chain; Aiken checks run with `just test-on-chain`.

| An attacker tries to | What stops it | Test |
|---|---|---|
| Pay more than one payment allows | `lovelace_spending_limit` | [grant.integration.test.ts:133](off-chain/src/grant.integration.test.ts#L133), and on preprod: [`eeaa248e`](https://preprod.cexplorer.io/tx/eeaa248ecdc29c099ee9cd807d15947c8b4ad852c936980098f02066194d1855) |
| Pay an address not on the list, or keep the change | `full_recipient_allow_list` checks every output | [grant.integration.test.ts:135](off-chain/src/grant.integration.test.ts#L135), preprod: [`b757f91d`](https://preprod.cexplorer.io/tx/b757f91d7b68fe41c7976985658823e5f3062a39ab1cb1bdd7ad661c3392359e) |
| Go past the weekly cap | `lovelace_spending_period_limit` | [grant.integration.test.ts:140](off-chain/src/grant.integration.test.ts#L140), preprod: [`f42415a0`](https://preprod.cexplorer.io/tx/f42415a09e4fe7943ac725d3911599ee7e74b2ce2fd6f7c4126c7614f754d690) |
| Reset the week's running total in the account's next datum | the period script checks the new total | [threats.integration.test.ts:98](off-chain/src/threats.integration.test.ts#L98) |
| Use a validity window that straddles two weeks | the period script needs the window inside one week | [threats.integration.test.ts:103](off-chain/src/threats.integration.test.ts#L103) |
| Change the team from inside the team | only the funder's key may propose | [threats.integration.test.ts:107](off-chain/src/threats.integration.test.ts#L107) |
| Rush a team change past the delay | Settings applies only after `next_apply` | [grant.integration.test.ts:150](off-chain/src/grant.integration.test.ts#L150) |
| Open or top up without the fee, or short by one lovelace | `grant_guard` | [grant_guard.test.ak:177](on-chain/validators/grant_guard.test.ak#L177), [:181](on-chain/validators/grant_guard.test.ak#L181), [:230](on-chain/validators/grant_guard.test.ak#L230), devnet [grant.integration.test.ts:122](off-chain/src/grant.integration.test.ts#L122) |
| Fund the account address directly, around the fee | that ADA never joins the account: the balance is what sits with the GRANT token, and the wallet's spend script will not move an output without it | [threats.integration.test.ts:111](off-chain/src/threats.integration.test.ts#L111) |
| Point the grant at forged fee settings | the protocol token's policy is checked | [grant_guard.test.ak:200](on-chain/validators/grant_guard.test.ak#L200) |
| Satisfy two grants with one output (double satisfaction) | each grant has its own address and token; one fee per grant, one refund per account | [grant_guard.test.ak:211](on-chain/validators/grant_guard.test.ak#L211), [:274](on-chain/validators/grant_guard.test.ak#L274), [threats.integration.test.ts:129](off-chain/src/threats.integration.test.ts#L129) |
| Close and send the refund elsewhere, short, or as someone else | `grant_guard` | [grant_guard.test.ak:255](on-chain/validators/grant_guard.test.ak#L255), [:259](on-chain/validators/grant_guard.test.ak#L259), [:263](on-chain/validators/grant_guard.test.ak#L263), devnet [grant.integration.test.ts:180](off-chain/src/grant.integration.test.ts#L180) |
| Swap the account's rules (even as funder) | `grant_guard` refuses every reconfiguration | [grant_guard.test.ak:288](on-chain/validators/grant_guard.test.ak#L288) |

## Honest limits

Weeks are fixed windows, so up to twice the weekly cap can move in a short time across a boundary. The funder can always close and take back the rest; that's the point. Limits and the refund are lovelace only: a native token sent to the account is not covered by the caps or by the refund rule. A refused attempt on the audit page is on chain because someone sent it as an invalid transaction on purpose (the attack buttons do this); an attacker who just submits a failing transaction is turned away by the node and leaves no trace. The library is pre-release and nothing here is audited. On the live grant the team key is public on purpose, so anyone can take up to 40 ADA a week to the listed addresses: that's the rules working.
