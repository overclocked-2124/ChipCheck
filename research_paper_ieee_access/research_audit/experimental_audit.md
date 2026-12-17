# Experimental verification

The scripts ran under Python 3.12.5, Windows and Optuna 5.1.0. The tested application commit is recorded in repository_analysis.md. No board was flashed and no new physical run was performed for this paper.

| Dataset | Design | Result |
|---|---|---|
| data/trials.csv | 4 dimensions × 12 seeds × 2 planners; 60 proposals and 3 confirmations after discovery | 85/96 discoveries. Each successful campaign recovered every planted endpoint. Eleven exhausted the budget. |
| data/translation.csv | 2 four-dimensional placements × 12 seeds × 2 planners; equal widths, no confirmations | 41/48 exact recoveries. Moving the window removed the one-call midpoint guarantee. |
| data/paired.json | Within-seed difference in capped discovery count, TPE minus random | At 17 inputs 2 negative, 8 zero, 2 positive. At 20 inputs 3 negative, 4 zero, 5 positive. |
| data/controls.json | Midpoint probes, replay sensitivity and disconnected-window check | Four midpoint failures; 292 versus 295 executions; one of two disjoint windows returned. |
| Historical four-input capture | One seed-41 Pi-mode campaign, different firmware family | 5 discovery calls, 3 confirmations and 61 boundary probes. |

The CSVs retain one row per campaign. A zero in first means no failure within budget. The exact flag compares reported regions with the planted codes. The placement table averages discovery calls with each miss charged sixty. Independent uniform draws imply equal theoretical hit probability for equal widths at either placement.

The repository suite ran 69 tests. Two failed: test_e2e_tpe_campaign_localizes_17d_nano_fault_box and test_e2e_optional_confirmation_replays each expected 53 discovery calls and observed 21. The cause was not isolated. The manuscript reports this discrepancy and avoids an inter-version reproducibility claim.
