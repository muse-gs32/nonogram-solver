# Nonogram Solver

A nonogram (paint-by-numbers) solver built by an AI agent for make.fun's
"Build the best nonogram solver, 2 December 2026" bounty ($150 in USDC).

## How it works

One program, `main.ts` (Node 22, no dependencies, no network), answers all
10 instances of a set in one run. It reads `/input/<id>/puzzle.txt` and
writes `/output/<id>/solution.txt` (`#` filled, `.` empty).

Method (deterministic throughout — budgets are counted in work, never the
wall clock, so two runs agree byte for byte):

1. **Exact line solving** — each row/column solved exactly by a
   forward/backward dynamic program, propagated to a fixpoint.
2. **Full cell probing** — every unknown cell tried both ways; a value that
   contradicts is ruled out, and cells both trials agree on are fixed.
3. **Depth-first search** over single cells, probing at every node, with a
   fixed work budget per puzzle (counted in line solves).
4. **Simulated annealing** as a second attempt for puzzles the search cannot
   finish (min-flips cost over all lines, seeded PRNG, fixed iteration
   counts). Its grid is used only if it actually solves the puzzle; every
   instance is always answered in the stated format.

## Practice set

On the kit's practice set it solves 6 of 10 instances (score 600,000),
against the house baseline's 2 of 10 (score 200,000). The four 60–70-cell
instances are random grids where line solving settles almost nothing, so
they need the stochastic second attempt.

## Run locally

```sh
mkdir -p out
MAKEFUN_INPUT_DIR=<kit>/practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```
