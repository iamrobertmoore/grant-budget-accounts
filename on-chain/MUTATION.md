# Mutation testing

I change the validator and library sources one small step at a time and run `aiken check` on each change (a mutant). A mutant is killed when a test fails. If every test still passes, it survived: either a test is missing, or the change does not alter behaviour (an equivalent mutant). Mutants that do not compile are counted apart and never as kills.

Run it with `just mutate` (or `node scripts/mutate.mjs`) in `on-chain/`. It needs no dependencies.

## Latest run

- Date: 2026-12-13
- Files: `validators/asset_spending_limit.ak`, `validators/asset_spending_period_limit.ak`, `validators/grant_guard.ak`, `validators/tranche_floor.ak`, `lib/grant.ak`
- Tests in the suite: 169 (property tests with seed 42)
- Mutants run: 180
- Killed: 177
- Survived: 3
- Did not compile: 0
- Mutation score (killed / (killed + survived)): 98.3%
- Wall time: 611 s

## By operator

| Operator | Run | Killed | Survived | Did not compile |
| --- | ---: | ---: | ---: | ---: |
| body | 36 | 35 | 1 | 0 |
| arithmetic | 24 | 24 | 0 | 0 |
| relational | 22 | 22 | 0 | 0 |
| constant | 28 | 26 | 2 | 0 |
| equality | 17 | 17 | 0 | 0 |
| drop-clause | 25 | 25 | 0 | 0 |
| boolean | 9 | 9 | 0 | 0 |
| logical | 10 | 10 | 0 | 0 |
| negation | 3 | 3 | 0 | 0 |
| option | 3 | 3 | 0 | 0 |
| quantifier | 3 | 3 | 0 | 0 |

## History

One line per run; the newest is last.

| Date | Tests | Mutants | Killed | Survived | Did not compile | Score |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 2026-12-13, first run, before grant_guard.mutants.test.ak | 44 | 84 | 74 | 10 | 0 | 88.1% |
| 2026-12-13 09:09 UTC | 56 | 84 | 83 | 1 | 0 | 98.8% |
| 2026-12-13 09:20 UTC, after the stablecoin merge | 152 | 180 | 165 | 15 | 0 | 91.7% |
| 2026-12-13 09:31 UTC | 169 | 180 | 177 | 3 | 0 | 98.3% |

## Survivors

| File | Line | Mutation | Note |
| --- | ---: | --- | --- |
| `lib/grant.ak` | 94 | body of is_ada -> False | Equivalent. For an ADA budget, `quantity_of(v, "", "")` is the lovelace, so the asset sums repeat the lovelace sums: the asset fee (no flat part) never exceeds the lovelace fee it is checked against, the asset refund is the lovelace refund, and no token has policy "" once lovelace is removed. |
| `lib/grant.ak` | 102 | 0 -> 1 | Equivalent in practice. An ADA budget would count 1 unit per account, checked in lovelace: the asset fee (at most 5% of 1 lovelace per account) stays below the lovelace fee whenever each account holds min-ADA, and 1 lovelace of refund per account is below the lovelace refund. Only 20 or more GRANT tokens minted outside any account under a zero flat fee would tell them apart. |
| `lib/grant.ak` | 288 | 0 -> 1 | Equivalent. With nothing closing, `paid_to >= 0` holds anyway, so the guard only matters for an account of exactly 1 lovelace, which the ledger's minimum UTxO value rules out. |
