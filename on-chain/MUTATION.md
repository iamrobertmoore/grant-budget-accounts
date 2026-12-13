# Mutation testing

I change the validator and library sources one small step at a time and run `aiken check` on each change (a mutant). A mutant is killed when a test fails. If every test still passes, it survived: either a test is missing, or the change does not alter behaviour (an equivalent mutant). Mutants that do not compile are counted apart and never as kills.

Run it with `just mutate` (or `node scripts/mutate.mjs`) in `on-chain/`. It needs no dependencies.

## Latest run

- Date: 2026-12-13
- Files: `validators/grant_guard.ak`, `validators/tranche_floor.ak`, `lib/grant.ak`
- Tests in the suite: 56 (property tests with seed 42)
- Mutants run: 84
- Killed: 83
- Survived: 1
- Did not compile: 0
- Mutation score (killed / (killed + survived)): 98.8%
- Wall time: 79 s

## By operator

| Operator | Run | Killed | Survived | Did not compile |
| --- | ---: | ---: | ---: | ---: |
| body | 18 | 18 | 0 | 0 |
| drop-clause | 7 | 7 | 0 | 0 |
| negation | 2 | 2 | 0 | 0 |
| boolean | 8 | 8 | 0 | 0 |
| relational | 7 | 7 | 0 | 0 |
| equality | 8 | 8 | 0 | 0 |
| constant | 15 | 14 | 1 | 0 |
| option | 3 | 3 | 0 | 0 |
| arithmetic | 10 | 10 | 0 | 0 |
| logical | 4 | 4 | 0 | 0 |
| quantifier | 2 | 2 | 0 | 0 |

## History

One line per run; the newest is last.

| Date | Tests | Mutants | Killed | Survived | Did not compile | Score |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 2026-12-13, first run, before grant_guard.mutants.test.ak | 44 | 84 | 74 | 10 | 0 | 88.1% |
| 2026-12-13 09:09 UTC | 56 | 84 | 83 | 1 | 0 | 98.8% |

## Survivors

| File | Line | Mutation | Note |
| --- | ---: | --- | --- |
| `lib/grant.ak` | 191 | 0 -> 1 | Equivalent. With nothing closing, `paid_to >= 0` holds anyway, so the guard only matters for an account of exactly 1 lovelace, which the ledger's minimum UTxO value rules out. |
