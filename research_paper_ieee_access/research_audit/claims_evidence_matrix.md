# Claims and evidence

| Claim | Evidence | Scope or possible falsifier |
|---|---|---|
| A symmetric window gives a one-call center hit | Firmware constants; four center entries in data/controls.json | The [8,103] translated window excludes 128. |
| 85/96 centered campaigns recovered a region | data/trials.csv, scripts/evaluate.py | Conditional on the seeds, budget, version and deterministic executor. |
| Every found centered box had the exact planted endpoints | exact flag, checked in integer codes on every reported axis and dimension | Does not establish accuracy in measured volts. |
| Translation yielded 41/48 exact results | data/translation.csv, sections/tab_shift.tex | Equal theoretical volume guarantees no particular finite-seed outcome. |
| At most 18d boundary calls suffice | Bracket proof in sections/method.tex; observed costs in sections/tab_local.tex | Eight-bit grid, one contiguous interval per slice, valid deterministic replies. |
| Replay cost increased by three in the control | data/controls.json, replays_0 and replays_3 | One fixture and seed. No estimate of physical intermittency. |
| Localization missed a component | data/controls.json, disjoint; fixture defined in scripts/controls.py | Demonstrates one counterexample. |
| The archived run used 69 calls | Repository screenshots/tpe_nano_5led_v1_s41_7dbe4bb2 | Pi-mode display, no independently observed electrical trace. |
| Current tests disagree about the discovery trajectory | data/test_suite_summary.txt | Cause remains unresolved. |
