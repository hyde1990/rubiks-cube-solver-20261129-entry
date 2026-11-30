# Rubik's Cube Solver — six-view deterministic two-phase

Entry for make.fun's **"Build the best Rubik's Cube solver, 29 November 2026"**
bounty ($175, 50 places). `main.ts` at the repository root answers a whole
set of 10 scrambled cubes in one run (Node 22, no dependencies, no network):
it reads `/input/<id>/cube.txt` (54-letter Kociemba facelet string) and writes
`/output/<id>/solution.txt` (moves in the half-turn metric, space-separated).

## How it works

Herbert Kociemba's two-phase algorithm as cubejs 1.3.2 implements it
(`twophase.mjs` / `cube.mjs`, MIT — see `NOTICE` and `LICENSE.cubejs`), driven
well past the house baseline. The baseline stops at its **first** solution of
at most 22 moves; this driver keeps searching for shorter ones, over **six
views** of every cube: 3 choices of the U-D axis × the cube and its inverse.
Different axes give different phase-1/phase-2 splits, and the shortest
solution that replays to solved over all six views wins.

Determinism is by **node budget, never by the clock**: each search is cut off
after a fixed 5,000,000 search nodes per view, move order and view order are
fixed, and ties keep the first solution. Two executions write the same bytes.
Every emitted solution is verified by replaying it on the original cube with
the kit's own Cube model before it is written.

## Measured results (1 Dec 2026, this machine, kit's own scorer)

| Set | Score | Mean length |
|---|---|---|
| Practice set (kit) | **715,552** | 18.5 moves |
| House baseline, first solution (kit) | 564,967 | 21.6 moves |
| One view, same total node budget | 662,198 | 20.1 moves |
| Fresh set 1 (kit generator, unseen seed) | **738,749** | 18.1 moves |
| Fresh set 2 (kit generator, unseen seed) | **732,200** | 18.2 moves |

The solver generalises: on two unseen fresh sets it scores 732k–739k, ~+170k
above the house baseline's practice score, with no practice-set data anywhere
in the entry.

Wall time: ~15 s for 10 cubes on this machine (table build ~1.5 s once,
~1.45 s per cube), inside the 60 s budget with margin for a slower grader CPU.
Repository size: ~35 KB, far under the 1 MiB cap.

## Local run

```sh
MAKEFUN_INPUT_DIR=<kit>/practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```

Score the output with the kit's scorer:

```sh
MAKEFUN_OUTPUT_DIR=out MAKEFUN_REFERENCE_DIR=<kit>/practice/reference \
  MAKEFUN_SCORES_DIR=scores node <kit>/program/scorer/score.ts
```

## Files

- `main.ts` — I/O driver, whole-cube rotation transforms, cube inverse, six-view search.
- `cube.mjs`, `twophase.mjs` — the two-phase solver, ported from cubejs 1.3.2 (MIT).
- `NOTICE`, `LICENSE.cubejs` — attribution and licence for the cubejs-derived files.
