# ChipCheck ML implementation handoff

**Assigned to Sutej · 16 December 2026 · Engineering proposal with an exploratory simulation**
Baseline commit `83ff3cd`. The [website backlog](../website-suggestions.md) owns presentation and the profile bridge. This file owns experiment selection, evidence and evaluation. In the standalone Documents copy, repository links refer to the same paths under ChipCheck.

## Decision for the first demo

Give an evaluator control of a hidden three-channel rule. Ask ChipCheck to recover a small reproducible input pattern, predict an unseen result, and demonstrate which single changes reverse the failure. Keep the LEDs. Start with a simple local search and an Extra Trees challenger. Keep the existing default available as a regression control.

**Primary question** — At 250 total device calls, does learned test selection increase the fraction of hidden sparse profiles for which we recover the exact triggering pins and verify the reduced pattern? **Secondary question** — How well can a model rank unseen patterns by failure risk? A model may improve the second while adding nothing to the first.

| Work item | Start when | Deliverable and exit condition | Website |
|---|---|---|---|
| [x] ML-01 · Evidence and budget | First | Implemented on branch `sumukha-vf-ml`: `run_active_ml_search`, guarded dispatch, hard budget cap, JSONL/manifest persistence, invalid-data exclusion. Verified in `test_active_ml.py` and mock-Pi TCP E2E. Physical Nano runs pending. | WEB-01–03 |
| [x] ML-02 · Controls and hidden profiles | ML-01 | Implemented `chipcheck/evaluation/pin17_benchmarks.py` (`S0`–`S5`, hidden variants, healthy control, blindness test, paired scorers). | WEB-04–05 |
| [x] ML-03 · Search | ML-02 | Implemented `sobol`, `local`, `extra_trees` (v1) and `subspace_gp` (v2) in `backend/planners/` while preserving legacy `tpe`/`random` defaults. | WEB-06 |
| [x] ML-04 · Reproduction | ML-02, independent of ML-03 | Implemented `backend/attribution.py` and `backend/minimizer.py` (3-replay confirm, intermittent Wilson CI abstention, delta debugging, 1-minimal verify). | WEB-07 |
| [x] ML-05 · Behaviour model | ML-03 | Implemented frozen snapshots, `/analysis`, 32×32 `/slice`, `/predict`, bench-change invalidation, and idempotent `/manual-test` verification. | WEB-08–09 |
| [x] ML-06 · Benchmark and bench | ML-01–05 | Implemented `scripts/benchmark_planners.py` (1,440 paired runs in `output/benchmarks/`) and verified mock-Pi TCP E2E. Physical Nano runs pending. | WEB-10 |
| [ ] ML-07 · Sequence testing | Repeatable reset and actual timing | Short replayable sequence whose order matters (deferred) | WEB-11 |
| [ ] ML-08 · Transfer and continuous feedback | Multiple tasks or an independent margin | Held-out improvement over cold start or margin baseline (deferred) | WEB-06, WEB-10 |
| [ ] ML-09 · Language tools | Structured evidence is stable | Validated draft tests and traceable reports with a template fallback (deferred) | WEB-12 |

Mark each item complete with commit, test command, result artifact and remaining limitations. The pilot below completes no production item. For a short deadline, ship ML-01 through ML-06 with the best validated strategy and defer the rest.

## What the existing bench can establish

- The [Nano sketch](../../nano_code/Nano18PinFaultController/Nano18PinFaultController.ino) drives 17 stimulus outputs plus D10 by default. It tests requested codes against the inclusive interval 23–232 on **every** active channel, drives the result LED and returns the computed verdict. It does not sample a second device in this path. The [mock](../../raspberry_code/nano_driver.py) implements the same default. Call this a seeded firmware experiment.
- A second board can run a hidden firmware rule. Record that as a seeded target even if the response is read independently. To claim a real functional defect, specify expected behaviour, observe the target response and log the mismatch independently. Characterize wiring, common reference, permitted signal levels and target input mode with the hardware owner before enabling a new bench. Never connect two driven outputs together.
- Check the actual board and [Arduino PWM table](https://support.arduino.cc/hc/en-us/articles/9350537961500-Use-PWM-output-with-Arduino). The sketch can collapse codes to LOW/HIGH. Classic Nano A6/A7 cannot drive outputs. A command of 128 is neither proof of a measured 1.66 V nor proof that a digital receiver sees an intermediate value. Record effective levels and timing per channel. Deduplicate by effective stimulus for measured targets, by raw code for the seeded rule. Disable unavailable pins.
- In [algorithm.py](../../backend/algorithm.py), passes all score zero and the first failure ends discovery. TPE gets no graded signal before that point. Its proposals need not be identical to uniform random draws. Confirmation and boundary work follow the discovery loop and can exceed its budget. Single-axis searches describe slices through one anchor. They do not reconstruct an arbitrary joint region.
- Under independent uniform codes the default failure chance is `(210/256)^17 ≈ 3.45%`. The all-128 midpoint already fails. A fixed midpoint probe can beat sophisticated search here. Include it in the controls and hide the fault location on other profiles. Some passing references differ from a failing pattern at only one decisive channel even when the rule mentions 17. Distinguish rule membership from a particular reproducer.

## Local pilot and what it changes

Run `python chipcheck_pilot.py` in a writable directory containing the [pilot](./chipcheck_pilot.py). It regenerates [the 180 per-run rows](./chipcheck_pilot.csv) beside itself and prints paired summaries. Reproduction environment was Python 3.12.13, NumPy 2.5.4, SciPy 1.18.1 and scikit-learn 1.9.1. Use a separate environment for these versions if required. The pilot never contacts hardware.

Each method gets 128 synthetic labels for each of 20 seeds per family. All start with 32 scrambled Sobol points and continue identically until both labels appear. Thereafter each local batch takes four global points and twelve perturbations of known failures. A local candidate independently redraws each channel with probability 0.25. The control shuffles candidates. The challenger ranks them by proximity to a 50/50 tree vote. Both use the same generation procedure. All three fit the same final 48-tree model. Average precision (AP) measures how well failures rank ahead of passes on 4,096 fresh uniform vectors per seed. Higher is better. AP is not accuracy or a probability calibration test.

| Simulated rule | Sobol mean AP | Random local mean AP | Tree-guided mean AP | Paired gain over local, descriptive 95% interval |
|---|---:|---:|---:|---:|
| Three random pins, each inside a random 102-code window | .231 | .373 | .471 | +.098 [.050, .143] |
| Sum of three random codes ≥ 560 | .674 | .711 | .789 | +.078 [.045, .115] |
| Existing 17-channel default | .041 | .050 | .050 | +.0001 [−.0052, .0055] |

Paired bootstrap over seeds, 10,000 resamples with seed 42. **Every run found a failure.** The policies deliberately agree until that event. The pilot supports further work on prediction for sparse interactions. It provides no evidence of faster initial discovery, exact pin recovery, successful transfer, real voltage faults or a win over TPE. The current default remains especially hard to predict globally. The pilot uses pure functions, wider windows than S1 below, no hardware noise, no independent board, and no confirmation or minimization. Its intervals describe this pilot only. Freeze new profiles before evaluating production code.

## ML-01 · One path from proposal to evidence

1. In [backend/schemas.py](../../backend/schemas.py) preserve `tpe` and `random` plus the existing request defaults. Add opt-in `sobol`, `local`, `extra_trees` and `subspace_gp` for pin contracts. Reserve `gp_active` for measured margin support. Reject unsupported contract/planner combinations with 422. Keep ESP32 and the legacy four-input path working. Derive channel order from the resolved contract after output selection.
2. Implement `backend/planners/base.py` with `ask(remaining) -> codes`, `tell(observation)` and optional `predict(matrix) -> score, disagreement`. Pass only ordered permitted levels, seed and valid observations. Keep rules, profile labels, benchmark identifiers, evaluation grids, hidden margin and expected pin sets outside the planner. Use separate random streams for fixture, search, repeat noise and scoring.
3. Add `run_active_ml_search` beside `run_sutej2_search` and route in [campaign_manager.py](../../backend/campaign_manager.py). Reuse validation, executor, oracle, stop handling and `on_experiment`. Every phase uses the same guarded dispatch. Validate before dispatch, reserve a call atomically, check cancellation, execute once, persist the result, then update the model. Count timeouts and retries. Rejected proposals cost zero device calls but have a finite retry limit. A timeout with unknown completion must be reconciled before any repeat. Never treat a disconnect as device failure.
4. For a 250-call run reserve up to 5 calls for replay, 40 for reduction and 5 for final checks. Use up to 200 for exploration and mapping. If no anchor exists, release the reserve for search and label late hits unconfirmed when checks cannot fit. Scale quotas down for smaller budgets, never exceed the cap. Use the same hard cap around legacy execution for comparisons, including boundary probes. Preserve original behaviour outside the benchmark. Persist partial results on abort.
5. Save one append-only record per attempt plus a campaign manifest. Pin the contract revision, ordered pins, output, board identity, software revision, seed, effective signal modes and source. Use immutable run IDs. Store restricted fixture metadata separately. Train on PASS = 0 and DUT_FAILURE = 1 only. Exclude invalid, inconclusive and safety-aborted observations. Keep repeats grouped by effective vector and condition.

Example of an illustrative record after normalization. The actual event retains the existing `inputs`, `metrics` and `channels` fields. The array follows the manifest order D2–D9, D11–D13, A2–A7.

```json
{"experiment_id":84,"trial_index":83,"phase":"map","source":"seeded_nano","codes":[0,90,0,0,0,160,0,0,0,0,0,0,0,70,0,0,0],"outcome":"DUT_FAILURE","observed_output":0,"predicted_before":0.62,"model_revision":5,"elapsed_ms":314,"repeat_of":null}
```

## ML-02 · Blind fixtures and controls

Implement `chipcheck/evaluation/pin17_benchmarks.py` and pass the fixture only to the simulator or bench driver. For each canonical fixture also generate hidden variants with different pins, thresholds and widths. Keep the output out of the stimulus list. Lock the fixture for the whole campaign. Test endpoint inclusivity with vectors immediately below, at and above each threshold.

| ID | Canonical rule on integer codes | What to evaluate |
|---|---|---|
| S0 | All active codes in [23,232] | Existing mock/sketch parity and midpoint baseline |
| S1 | D3 in [60,140] AND D7 in [130,210] AND A4 in [40,120] | Exact pin recovery against a verified all-zero reference |
| S2 | 35 D2 + 30 D5 + 25 D8 + 25 A2 ≥ 19705 | Sloped boundary. A simulated weighted rule, no measured droop claim |
| S3 | (D3 in [30,95] AND D4 in [170,240]) OR (D3 in [175,240] AND D4 in [25,95]) | Confirm both regions, count each once using scorer-only labels |
| S4 | S1 with a 20% flip within 12 codes of a box face, other coordinates inside their intervals | Replay stability, noise calibration and abstention. Count a corner once |
| S5 | Always passes | No false diagnosis, no fabricated map, finite termination |

Compare uniform random, current TPE, midpoint plus space filling, scrambled Sobol, random local and learned local. Add pairwise covering arrays on a reduced set of permitted levels as a strong non-ML baseline for digital targets. [NIST combinatorial testing](https://www.nist.gov/publications/combinatorial-testing?pub_id=910001) motivates covering low-order combinations. A pairwise design cannot guarantee a three-way interaction. Separate the cost of a missed level from the cost of search.

## ML-03 · Active selection

- Declare NumPy, SciPy and scikit-learn explicitly for the laptop ML path. Do not require them on the Pi bridge. In `backend/planners/pool.py` use a seeded scrambled Sobol stream. Generate a power-of-two block, map to legal levels, validate and deduplicate. Start at 32 if the budget permits. [SciPy documents loss of balance under thinning](https://docs.scipy.org/doc/scipy/reference/generated/scipy.stats.qmc.Sobol.html). Report actual coverage after constraints.
- While outcomes are constant, continue space filling. With both labels, reproduce the pilot first. Then compare 48 and 128 trees on development profiles only. Use `ExtraTreesClassifier` with seeded fits, bounded parallelism and retraining per batch. The [estimator documentation](https://scikit-learn.org/stable/modules/generated/sklearn.ensemble.ExtraTreesClassifier.html) describes its randomized splits. Use the mean failure vote as a score.
- Retain global exploration after hits. Test the earlier proposal of 2,048 candidates separately, with 1,024 global, 716 near failures and 308 varying only up to four highly ranked channels. Compare against the smaller pilot pool with identical budgets. Avoid duplicate proposals except intentional replays. Return an explicit exhausted state if no legal vector remains.
- Optional disagreement score is `H(mean(p_tree)) − mean(H(p_tree))` for binary entropy H. For pure leaf votes this ranks by closeness to 0.5. [BALD](https://arxiv.org/abs/1112.5745) uses a Bayesian posterior. A randomized forest is only a committee heuristic here. Do not label vote spread as calibrated confidence. Compare against shuffled selection from the same pool and retain the simpler method on a tie.
- Profile fit, proposal and serialization separately. Set a provisional p95 planning target below 150 ms per executed trial on the demo laptop. If exceeded, shrink the pool or refit less often and rerun the quality comparison. Never claim latency before measurement.

## ML-04 · Make the explanation testable

1. Replay a failing anchor from a defined reset state. For deterministic profiles require three valid failures in three fresh attempts. If results disagree, report the observed count and switch to the intermittent path. Establish a passing reference under the same setup. Never assume the midpoint or all-zero vector passes.
2. In `backend/attribution.py` use repeated [permutation importance](https://scikit-learn.org/stable/modules/permutation_importance) on a separate validation fold containing both classes, grouped by vector and replay family. Rank by mean AP drop and show spread. When samples are inadequate, use fixed or randomized order and mark ranking unavailable. Correlated features can mask one another. SHAP, if added, explains the fitted model only. Keep the final test set invisible.
3. In `backend/minimizer.py` restore half of the lowest-ranked changed pins to the passing reference. If the same failure persists, keep the simpler pattern. If it passes, split the group and try smaller removals. Never accept an invalid measurement as evidence. Finish by restoring each remaining pin individually from the same final anchor. Restart the individual pass after a successful removal.
4. Save anchor, reference, reduced vector, replay IDs and each removal vector and verdict. Call a pattern **1-minimal relative to this reference** only when it still fails and every single remaining restoration passes. [Delta debugging](https://www.cs.purdue.edu/homes/xyzhang/fall07/Papers/delta-debugging.pdf) motivates this criterion. A smaller alternative may exist. With only one outcome bit, a test may switch failure modes. State that limitation and use a matching failure signature where available.
5. For S1, start with the three active codes (90,160,70) and arbitrary distractors. From the zero reference the expected reduced pattern has only those three changes. Each individual restoration should pass. Compare ordered reduction with the identical reducer in random order. If ordering saves no calls, keep reduction and drop the ranking dependency.
6. For intermittent faults, predefine a fixed replay count and threshold before evaluation. For example, use 10 independent resets per tested condition, report failures/valid attempts and a Wilson interval, and abstain when the interval straddles the chosen threshold. Do not count repeated reads of a latched bit as independent trials. Mark incomplete checks partial. No deterministic minimality claim on noisy evidence.

## ML-05 · A limited digital twin

Reuse the fitted model as a predictor over a fixed device, firmware, pin mapping and operating condition. Freeze predictions before execution. Invalidate snapshots on any configuration or profile revision change. Persist the prediction, snapshot revision and subsequent measured outcome together. Retrain only after scoring. Compare with a constant prevalence predictor and the same model trained on Sobol-only data.

Expose a 32 × 32 slice over two input pins with every other code held at a named anchor. For digital pins use only realizable levels. Only plot trials with exactly matching fixed coordinates as measured points. Other trials are projections and must be distinguished. Do not promise a full-device digital twin, extrapolate across boards or infer coverage from model confidence.

Use independent AP for ranking and Brier score plus reliability bins for probability quality. [Calibration guidance](https://scikit-learn.org/stable/modules/calibration.html) explains the distinction. Display a score until validated calibration exists. Report sample counts and the domain assessed. If the model cannot beat a constant predictor on probability quality, hide probability labels.

### Proposed backend contract for WEB-06 through WEB-09

All paths below are proposed additions unless described as existing. Preserve existing `POST /api/campaigns` and `GET /api/campaigns/{id}/results?since_id=…`. The cursor is the last processed experiment ID, not the zero-based trial index. Accept the following opt-in start body. Existing omitted fields keep their defaults. For active planners default `n_startup_trials` to 32 capped by budget, `run_minimization` to false, and skip legacy box localization. Use the existing campaign response and status codes.

```json
{"contract_path":"contracts/nano_18pin.yaml","mode":"simulator","planner":"extra_trees","budget":250,"seed":42,"output_pin":"D10","confirmation_replays":3,"n_startup_trials":32,"run_minimization":true,"localize_pin_ranges":false}
```

- `GET /api/campaigns/{id}/analysis` returns `{campaign_id, revision, through_experiment_id, source, state, calls_used, budget, ordered_pins, effective_levels, ranking, reduction, metrics}`. Revision increases only on atomic snapshot publication. Source is `simulator | seeded_nano | seeded_target | measured_target`. State is `collecting | one_class | ready | partial | stopped | error`. Publish every completed batch and at termination. Unavailable sections are null, never zero-filled.
- `ranking` is an array of `{pin, mean_ap_drop, std_ap_drop, validation_n}`. `reduction` contains `{status, anchor_id, reference_id, reduced_id, retained_pins, replay_ids, removals:[{pin,experiment_id,outcome}], failures, valid_replays}`. Status is `unavailable | partial | intermittent | one_minimal`. Metrics include `{validation_n, average_precision, brier, calibrated, fit_ms, ask_ms}` with nullable scores. Keep protected test metrics offline until evaluation closes.
- `GET /api/campaigns/{id}/slice?revision=5&x=D3&y=D7&anchor_id=84` returns `{revision,x,y,x_codes,y_codes,fixed_codes,score,disagreement,matching_trial_ids}`. Matrices are indexed `[y][x]`. `POST /api/campaigns/{id}/predict` accepts `{revision,codes}` in manifest order and returns `{revision,codes,score,disagreement,calibrated}`. Neither endpoint dispatches hardware.
- For verification, the existing `POST /api/manual-test` takes contract-unit `inputs` keyed by pin. Convert codes using the resolved contract. Require an idle bench, matching revision and explicit operator action. Add an idempotent verification record linking the frozen prediction to the result by request ID. Repeating the same ID returns the original result. Reject changed payloads under that ID. Keep manual checks outside benchmark data.
- Unknown campaign → 404. Busy bench, stale revision or unavailable model → 409. Bad pin, shape, unachievable level or incompatible planner → 422. Lost physical connection → 503 with explicit unknown execution state where applicable. Return `{detail:{code,message,retryable}}` for new errors. Never silently substitute simulated data. Hide fixture details in blind responses and logs.

## ML-06 · Decide whether the extra complexity pays for itself

Build `scripts/benchmark_planners.py`. First reproduce the pilot. Then freeze development and test manifests separately. Use new hidden profiles, at least 20 paired instances per family for screening, and budgets 100, 250 and 500. Pair methods on the same profile, noise schedule and allowed levels. For a fixed S0 use independent search seeds. Run enough independent profiles to narrow uncertain intervals before claiming improvement. Keep the pilot seeds out of final selection. [Active learning evaluation research](https://arxiv.org/abs/2301.10625) motivates checking baseline strength and experimental choices.

- **Primary result** — S1 exact retained-set match AND successful final replay AND all single removals pass, divided by all attempted campaigns at 250 calls. Count misses and unfinished checks as unsuccessful. Compare tree-guided versus local using the same reducer. Separately compare ranked versus random removal on matched anchors. Hold the nominal reference outside every S1 window.
- **Discovery** — Report fraction hit by budget and cumulative hit curves. Count misses as censored at budget. Show restricted mean calls spent before hit or budget, with detection rate alongside. Never report a speedup from successful runs alone. For S3 score each island by hidden membership after the run.
- **Model quality** — Generate 16,384 independent global points per fixture, plus separate inside-region and near-boundary sets where defined. Keep them disjoint from training. Report AP, Brier and thresholded F1/IoU separately by set. On S4 use known flip probability for risk scoring. For S5 report false alarms and abstentions, with positive-class metrics unavailable. Compare both native outputs and a common readout trained on each strategy's data. Missing maps remain unavailable.
- **Fairness** — Record wall time, p50/p95 planning latency, invalid attempts, retries and aborts. Use paired differences and 95% bootstrap intervals resampled by independent profile, keeping repeated seeds together. For binary paired success use exact McNemar if a test is needed. Correct multiple secondary tests with Holm. Show counts and intervals even when inconclusive.
- **Decision rule proposed before the full run** — Promote the learned search only if the primary gain over local is at least 10 percentage points and the paired 95% lower bound exceeds zero, with no out-of-contract dispatch or S5 confirmed fault. Otherwise keep the simpler search. Retain a predictor independently if held-out AP improves. Require a separate calibration check for percentages. These thresholds are project choices, not published guarantees.
- **Artifacts** — Write `output/benchmarks/{manifest.json,planner_comparison_raw.csv,summary.md,convergence_curves.json}` plus per-run event logs. Include revision, dependency versions, seeds, timings, failures and denominators. Curves contain `{source,family,planner,budget,metric,n,estimate,lo,hi}` per point. Never merge hardware and simulator aggregates.

### Integration checks before the demo

- [x] Ran `.venv/bin/python -m unittest discover -s tests -v` → **153 / 153 tests passed** (covering budgets 1/32/250, cancellation inside exploration & reduction, duplicate avoidance, one-class `S5`, reordered `D11` output pin, determinism, `subspace_gp` v2, and mock-Pi fault-profile protocol).
- [x] Verified planner blindness (`S1` vs `S2` behind identical observations produce identical proposals), verified observer endpoints leak zero blind-profile keys, and ran live 2-process TCP HTTP E2E (`uvicorn backend.app:app` ↔ `pi_server.py --mock`) on blind `S1` and `S2`.
- [ ] Run a short physical S0 smoke test, then an S1 override and S5 reset control after connecting physical Raspberry Pi + Arduino Nano hardware. Record actual board, source and hashes. If there is no independent readback, demonstrate seeded diagnosis and state the measurement limit.
- [ ] Give the evaluator one unseen profile on physical hardware. Freeze the prediction, run it, show the reference, replay the reduced failure and remove each retained pin. Reveal the rule only after results are locked. If nothing fails, show “No failure observed in this budget.”

## Implemented v2 upgrade · Subspace-Interleaved ARD GP (`subspace_gp`)

On branch `sumukha-vf-ml`, [backend/planners/subspace_gp.py](../../backend/planners/subspace_gp.py) implements an opt-in v2 active learner (`planner="subspace_gp"`) designed to overcome the 17-pin curse of dimensionality on sparse faults without sacrificing multi-region or dense-fault safety:

1. **Mid-run Delta-Debugging subspace collapse (`17D → kD`).** In [backend/active_search.py](../../backend/active_search.py), when `run_minimization=True` and `budget >= 16`, the first observed `DUT_FAILURE` triggers immediate confirmation replay and Delta-Debugging reduction (`max_early_red = min(40, max(6, round(0.25 * budget)))`). Confirmed `1-minimal` pins (`k ≤ 6`) immediately seed `SubspaceGPPlanner.set_confirmed_subspace(...)`, freeing the entire remaining budget to actively map the reduced subspace instead of spending 200 calls in 17D.
2. **Dynamic 17D ExtraTrees expansion & dense fallback.** On every batch, a lightweight 17D `ExtraTreesClassifier` (`n_estimators=48`) monitors all 17 pins using the 25% global Sobol quota and random background pin assignments:
   - Any non-confirmed pin whose importance clears `max(0.085, 1.45/D, 1.5 * median)` is dynamically promoted into the GP subspace up to `max_subspace_dim = 6` (e.g., recovering the 4th pin of `S2` when a single anchor's `1-minimal` pattern used only 3 pins).
   - If Delta Debugging retains `> 6` pins (e.g., `S0` 17-pin fault) or no sparse pins rise above the flat importance floor, `SubspaceGPPlanner` falls back cleanly to 17D `ExtraTreesPlanner`.
3. **ARD Matérn-5/2 + `WhiteKernel` GP & Straddle acquisition.** Fits `ConstantKernel * Matern(nu=2.5, ARD) + WhiteKernel` over `[0, 1]^k` with bounded L-BFGS-B (`maxiter=20`) every 2nd batch and warm-started exact Cholesky refits (`optimizer=None`) on alternate batches. Scores a 1,024-point subspace pool (`768` subspace Sobol + `256` local perturbations and failure-pass boundary midpoints) via Gotovos Straddle (`1.96σ − |μ − 0.5|`) with greedy normalized-L2 diversity.
4. **Measured simulator benchmark (`scripts/benchmark_planners.py`, 20 profiles/family × 2 budgets × 6 planners = 1,440 paired runs, peak RSS `375.04 MB`):**

| Family (Hidden Variants) | Budget | Legacy `tpe` | `local` | `extra_trees` (v1) | `subspace_gp` (v2) | `subspace_gp` vs `extra_trees` AP (95% CI) |
|---|---:|---|---|---|---|---|
| **S0** (17-pin default) | 250 | 100% hit, no map | AP `0.061` | AP `0.062` | AP **`0.082`** (17D fallback) | — |
| **S1** (3-pin sparse box) | 100 | 50% exact, no map | 80% exact, AP `0.136` | 80% exact, AP `0.182` | 75% exact, AP **`0.630`** | **`+0.449`** `[+.348, +.540]` |
| **S1** (3-pin sparse box) | 250 | 100% exact, no map | 95% exact, AP `0.325` | 95% exact, AP `0.464` | 95% exact, AP **`0.874`** (Brier `0.0294`) | **`+0.410`** `[+.341, +.471]` |
| **S2** (4-pin linear droop) | 250 | 1D slice only | AP `0.792` | AP `0.829` | AP **`0.901`** (Brier `0.0342`) | `+0.072` `[-.012, +.140]` (`+.109` vs `local`) |
| **S3** (Disjoint dual-mode) | 100 | 0% both islands | 100% both, AP `0.227` | 100% both, AP `0.234` | 100% both, AP **`0.910`** | **`+0.675`** `[+.643, +.701]` |
| **S3** (Disjoint dual-mode) | 250 | 0% both islands | 100% both, AP `0.356` | 100% both, AP `0.426` | 100% both, AP **`0.983`** (Brier `0.0156`) | **`+0.557`** `[+.527, +.585]` |
| **S4** (Intermittent edge) | 250 | 4/20 no box | AP `0.293` | AP `0.386` | AP **`0.847`** (Brier `0.0172`) | **`+0.461`** `[+.390, +.526]` |
| **S5** (Healthy control) | 250 | 0% FA (`10,796 ms` wall) | 0% FA (`15.1 ms`) | 0% FA (`14.2 ms`) | 0% FA (`14.5 ms`) | — |

5. **CPU latency footprint at `budget=250` (single-threaded CPU, zero GPU):** `subspace_gp` achieved median `fit_ms p50 = 36.04 ms`, mean `fit_ms p95 = 61.04 ms` (max `136.77 ms`), `ask_ms p50 = 0.02 ms`, mean `ask_ms p95 = 30.35 ms`, and total wall time `1.31–1.42 s` per sparse campaign (compared to `~75 s` for 250 physical Arduino Nano calls at 300 ms settle). Note: because initial pre-failure exploration on a 1-bit `PASS/FAIL` oracle still receives zero gradient, `subspace_gp` does not accelerate time-to-first-failure (`42.9` mean calls on `S1`); breaking that limit requires continuous analog/timing margins (ML-08).

## ML-07 · Temporal faults

A static vector cannot reveal a sequence-dependent fault. Start with a small action alphabet such as set D3, clear D3, set D7 and wait one of two supported durations. Add episode ID, acknowledged reset, ordered steps, target timestamps, observed response and timeout to the trace. Execute timing-sensitive steps on the controller and measure achieved timing. Host HTTP arrival time cannot establish a target-side interval.

Seed a rule where A then B within a window fails. Test B then A, A alone, B alone and delayed A then B from the same reset. Enumerate short sequences first. Minimize failing traces by deleting chunks, then shrinking delays and replaying. Charge each step and log resets and elapsed time. Compare prediction with an order-insensitive baseline using identical final states.

For repeatable discrete responses, try a Mealy machine using [LearnLib](https://learnlib.de/) or equivalent and score unseen sequence outputs and shortest reproducer length. Use bounded conformance checks and report unexplored depth. If reset is unreliable, defer automata claims. For stochastic traces compare a hidden Markov model with a simple recent-history classifier. Only try a GRU/LSTM if independent episodes are plentiful and it improves held-out episode performance. Split by entire episode and firmware.

## ML-08 · Rich feedback and transfer

**Continuous extension.** A real response time minus deadline, with sign defined explicitly, can distinguish near misses. Use `R = deadline − measured_time`, so failure is R < 0. First compare TPE minimizing R and a simple linear model. Then try a Matérn 5/2 Gaussian process with per-feature length scales on normalized inputs. Minimize `μ − 2σ` before a hit and maximize `2σ − |μ|` near the boundary. [Gotovos et al.](https://las.inf.ethz.ch/files/gotovos13active-long.pdf) motivate Gaussian-process level-set learning. Treat `|μ|/σ` as a ranking diagnostic only. A finite candidate pool cannot certify the whole device. Do not expose distance to a hidden firmware rule as measured telemetry. For repeated binary outcomes keep k and n and start with a binomial estimate, not a hidden margin.

**Transfer experiment.** Collect related campaigns with consistent feature meaning. Hold out entire boards, firmware versions and generating rules. Compare cold Sobol, a library of previously informative patterns and a model trained on prior tasks then updated with 8/16/32 new labels. Match total new calls and keep a global exploration quota. Measure performance losses as well as gains and fall back to cold start on negative transfer. [TabPFN](https://arxiv.org/abs/2207.01848) illustrates synthetic prior training for tables. It does not establish transfer to this bench. With one board label the study cross-profile only.

## ML-09 · Language tools and post-training

1. **Start with a deterministic evidence report.** Join trial IDs, observed counts, retained pins and unresolved checks. Generate a reference report without an LLM. Then let a model phrase a draft from the same facts. Require `{claims:[{text,trial_ids}],hypotheses,next_test,limitations}`. Reject nonexistent IDs and mismatched numbers. Never infer a damaged component from a seeded rule.
2. **Natural-language tests.** Translate “Try D3 before D7 and reverse the order with a 100 ms gap” into `{"actions":["D3","D7"],"orders":[[0,1],[1,0]],"gap_ms":100,"replays":3}`. Ask for missing levels, check pin capability, timing, budget and limits, show the normalized draft and require review. Reject unavailable sequence support. The model has no direct bench access.
3. **Datasheet retrieval.** Index reviewed board-specific documents by revision, page and section. Retrieve only the selected target's material. Cite pages beside proposed constraints and abstain on conflicting revisions. Treat document text as data. [Retrieval-augmented generation](https://arxiv.org/abs/2005.11401) supplies context, not authority to change limits. Keep validation and verdicts in code.
4. **LoRA only after an error audit.** Build reviewed input/output pairs from evidence summaries and adjudicated reports. Exclude truth labels from inputs. Group all paraphrases and reruns by underlying device and fault generator before splitting. Compare templates, prompting, retrieval and a [LoRA adapter](https://arxiv.org/abs/2106.09685) on identical unseen tasks. Measure schema validity, supported claims, correct abstention, accepted next tests and review time. Include healthy, contradictory and missing-trace examples. Drop tuning if the simpler method ties or if unsupported safety recommendations occur. No real traces means no claim of hardware generalization.

**Handoff back to the team** — Attach the benchmark manifest and report, raw replay IDs, one negative result, source limitations, and the status of each dependent website item. Separate simulated, seeded-on-board and independently measured evidence.
