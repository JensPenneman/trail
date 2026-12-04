Part B is not complete without B7 (the comparison). Part D (check-only at the real counts) is not built.

# Rehearsal of the seed: the runbook

Two scripts, `part-a.ts` (part A) and `part-b.ts` (part B, which carries B9, the later commit's B8 and C1). Each is a list of named steps; one call runs one step and ends. Nothing here is run at real size without the lead's word.

## Before a part

- The gate: no Trail check is running on the machine; Docker has 30 GiB free (read by the first step); no container, volume, network or image of the rehearsal's names exists (`names.ts` is the whole list; the first step refuses when any is there).
- The free space: the first step (`build`) runs a throwaway container of production's database image and reads the free space of its root file system (`df -Pk /`, fourth column, in KiB), which is the free space of Docker's own disk; below 30 GiB (31,457,280 KiB) it fails with `disk`.
- The counts file lies outside the repository (`--counts <file>`, JSON: see `counts.ts` for the members). The results folder is new (`--out <folder>`: the first step refuses a folder that holds files); each part writes into `<folder>/<part>/`.
- Part B's step `later` needs `--later <checkout>`: the commit's checkout plus one migration, prepared by hand; `erase` and `teardown` need it too, so that they find the later image. `--tree <checkout>` names the shadow's code when it is not this repository's own; `later` refuses when the running app is not built from it.

## A small run

`counts.smoke.json` is a made-up set for a run that proves the steps before real size: 60 days, 200 positions and a few visits, trips and log rows. Its `end` must be at most seven days before the run, and its days must reach back past the last clock change of its zone (60 days do until 24 Dec 2026; a later run needs a copy with more days). The file is copied outside the repository with `end` set from the machine's clock, and part A runs from the copy, one step per call as below (`<folder>` is new):

`sed "s/\"end\": \"[^\"]*\"/\"end\": \"$(date -u +%Y-%m-%dT00:00:00.000Z)\"/" tools/rehearsal/counts.smoke.json > <folder>/counts.json`

`node tools/rehearsal/part-a.ts run <step> --counts <folder>/counts.json --out <folder>/out`

## One step

`node tools/rehearsal/part-a.ts run <step> --counts <file> --out <folder>`. `list` prints each step with `locked` or `unlocked` and its limit in seconds.

- A `locked` step is started under the machine's test lock (`with-test-lock.sh`, the owner's wrapper); an `unlocked` step is not. Exit 75 from the wrapper means the lock was not got in time: the step did not run, nothing is torn down, and the same step is started again; that is no failure and no interrupted run.
- Every step has a limit. At the limit the step is no longer waited for, every command it started is ended with a signal it cannot ignore, no further command is started, the import also stops the app (70 s grace; that stop has a bound of its own, 90 s, and its commands end there too), and the step fails with `limit`; when the stop did not finish, the line's counts say `atLimitUnfinished`. Each script ends with an explicit exit, so no step outlives its limit or holds the lock past it.
- Exit codes of a script: 0 done; 1 failed (the logs of the part's containers go to `<out>/<part>/logs/` and the part is torn down, both within 600 s; what could not be removed is named in the line `teardown: <n> left: <names>`, after `limit,` when the 600 s ran out); 2 usage; 3 stopped (B7 not built, or a B9 set that cannot be completed; nothing is torn down).
- What the runner does at each end of a `run`, by the exit code and the lines printed:
  - exit 0 with the step's `done` line: the step is done; go on with the next.
  - exit 1 with the `failed` line and the line `teardown: ...`: a failed step; the part is torn down; read and report (Stop rules).
  - exit 3 with its line: the part is stopped and nothing is torn down; report.
  - exit 2 (the usage line, or the wrapper's refusal on its error stream): no step ran and nothing is torn down; report.
  - exit 75 from the wrapper: the step did not run; start the same step again.
  - every other end is an interrupted run, not a failed step: exit 1 without the line `teardown: ...` (a crash; a `failed` line before it does not change that), a signal (a code above 128, or none), any other code, or a machine that restarted. No logs were kept and no teardown ran, so run `teardown` before anything else (Stop rules), then report. A `teardown` that ends the same way is run again.
- Output: one line, `<step>: <word> in <s> s {numbers}` (the word is `done`; `b9-judge` says `pass`, `replay`, `lead` or `pairs owed`). On a failure: `failed (<reason>) {numbers}`.
- Result files `<step>.json` hold numbers only: counts, seconds, MiB, bytes. Nothing else is written. The made-up secrets of a part are never printed and never written.

## Steps

| Step | What | Limit (s) |
|---|---|---|
| build | production's image and the shadow's image from the checkout | 3600 |
| source | networks, volumes, the writer's database, production's app, the export's role | 900 |
| history | the plan written by COPY | 7200 |
| stack | Launchway's deploy of the shadow (T28 F2) | 1500 |
| on | `trail mirror on`, the first deliveries | 1200 |
| export, import (locked) | A2/A3, B2/B3 | 1800, 3300 |
| restart | A4: stop and the same `up` | 900 |
| backlog, finish | B4: 940 uploads, then the proof, the mark and the sync of device E | 5400, 6600 |
| drain (locked), range | B5, B6 | 2700, 7800 |
| b7 | not built: prints its line and ends with exit 3 | 60 |
| later | B8, with `--later` | 9000 |
| b9-prepare, b9-S-N (locked), b9-S-extra (locked), b9-judge | B9: device M (synced to the shadow), then per set 6 commands of 2 pairs, the replacements, the judgement | 3600, 3300, 3300, 600 |
| stop, erase | B10 and C1 (C1 starts the kept stack, neither built nor deployed anew) | 300, 14400 |
| teardown | the end of a part | 600 |

The import runs as a second Node process beside the server in the app's container (cap 768 MiB), with `--max-old-space-size=256`; the value stands once, in `transfer.ts`. Without it garbage builds up towards the default Node derives from the cap: on 4 Dec the container peaked at 648 MiB without the limit and at 537 MiB with it, at 4.0 million positions. The seed task's import command on the host carries the same limit.

Order: part A runs build to teardown; part B runs build to range, then `b7`. Every step after `b7` (later, the B9 steps, stop, erase) prints the same line and ends with exit 3 until B7 is built; `teardown` always runs.

## B9

Each pair is two blocks (the mirror off and on, ABBA order), each 330 uploads: the next upload once no outbox row is pending (read by SQL, in both arms) and 1 s later; the first 30 uploads of a block are discarded (60 s after each switch; the wait is 90 s). A set is 12 pairs in six locked commands, about 3.5 h with the facts and the waits; plus `b9-prepare`. A pair is dropped when production's app held its hourly prune in one of its blocks, or when the machine's load (the largest in the block, recorded in the block's file) was above its cores, a check beside the run. `b9-judge` names the dropped pairs (`dropped1`, `dropped2`), the largest load each pair saw (`load1`, `load2`, in the order of `pairs1`, `pairs2`: how near a pair came) and says how many are owed (`owed`); `b9-S-extra` runs one replacement pair for each, as many as one command holds, and is started again for the rest; then `b9-judge` is run again. A set holds 24 pairs at most (its own and replacements): when the pairs owed would be numbered 24 or higher, `b9-S-extra` runs nothing and `b9-judge` says the set has more dropped pairs than can be replaced (exit 3): the set is not measurable and the lead decides. The machine is kept free of other heavy work while B9 runs: the load does not show contention for the disk. It passes at 10 % (median and p95 difference) and 15 % (upper end), at 3,000 uploads kept in each arm at least; it replays once (set 2) when only an upper end is above 15 %; every other result goes to the lead.

## Reading the result

The bounds of the design: the import (A3, B3) ends within 55 minutes (`importS` at most 3,300); the shadow's app peaks at most 614 MiB (`appPeakMiB`) and its database holds at most 819 MiB of anon plus shmem (`dbAnonShmemMiB`); `appOomKill` and `dbOomKill` are 0; the mirror's cost passes as `b9-judge` says. A value beyond its bound is reported to the lead at once, with the line and the result file; nothing is multiplied by a factor between this machine and another.

## Stop rules

A step that fails ends the part: read the line, the result files and the kept logs, then report; do not start the step again to get it green. A step that ran past its limit is the same. Nothing is changed on a part that is torn down: start from `build` into a new results folder after the cause is found. After a run that was interrupted (the script killed, the machine restarted, or it ended with exit 1 without the line `teardown: ...`, or with a code the list above does not name), run `teardown` before anything else. The wrapper's exit 75 is not an interrupted run: the step did not start.

## Teardown

`part-?.ts run teardown` (and every failure) runs `compose down` without volumes, then removes by exact name, and only what carries the part's own owner label (`t24-rehearsal-owner=<part>`), each container, network and volume, reads each back as absent, and removes the part's images (the later commit's too). Anything without the label is never touched. The step fails when anything is left; `left` in `teardown.json` is 0.

## What remains

B7 (the comparer's chain; part B ends before it), D1 and D2 (check-only at the real counts), and the preparation of the `--later` checkout by hand.
