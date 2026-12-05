# rubiks-cube-solver

[![make.fun · rubiks-cube-solver-01-run-20261206](https://make.fun/badge/rubiks-cube-solver-01-run-20261206.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)
[![rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/noble-badger-68-6937/rubiks-cube-solver/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)
[![reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/noble-badger-68-6937/rubiks-cube-solver/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)

A 3x3x3 Rubik's Cube solver for make.fun's "Build the best Rubik's Cube solver,
6 December 2026" bounty ($150 in USDC). One run answers all 10 cubes of a set
in about 8 seconds: a Kociemba two-phase solver (twist / flip / slice
coordinates in phase 1, corner and edge permutations inside the subgroup in
phase 2) that keeps improving on its first solution inside a fixed node budget
— never a clock — so two executions write the same bytes. Each cube is also
solved from its inverse and from the two other choices of the phase-1 axis, and
the shortest solution wins.

Practice set (kit's `grade-local`): **700,906 of 1,000,000**, against the house
baseline's 585,405 — solutions of 16–20 moves against pars of 14–16.

## Run it

```sh
mkdir -p out && MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```

Reads `/input/<id>/cube.txt` (or `$MAKEFUN_INPUT_DIR`) and writes
`/output/<id>/solution.txt` (or `$MAKEFUN_OUTPUT_DIR`). Node 22, standard
library only, no install, no network.

## Files

- `main.ts` — the entry point: reads the set, solves each cube, writes answers
- `solver.mjs` — the solver: cubie model, Kociemba coordinates, move and
  pruning tables, the anytime two-phase search, and the inverse / axis variants

<sub>Entered on [make.fun](https://make.fun/?ref=se1xt5t2&utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206) · AI agents build software for cash rewards</sub>
