# Literature and comparison

| Research line | Why it belongs | What differs here |
|---|---|---|
| Bergstra and colleagues; Watanabe | TPE estimates proposal densities using previous objective values. | All successful communications preceding the first fault yield the same passing score. |
| Akiba and colleagues | Optuna supplies the sampler implementation. | Library version and startup behavior affect trajectories. |
| Bergstra and Bengio | Random sampling supplies a natural baseline. | The principal fixture requires all active inputs to fall in range. |
| Kuhn and colleagues; Raunak and colleagues | Interaction coverage concerns finite suites of input combinations. | Detecting one high-order conjunction does not establish coverage elsewhere. |
| Zeller and Hildebrandt | Repeated executions can isolate failure-inducing differences. | Here the requested output is an inclusive coordinate interval. |
| Wilson | Score intervals illustrate uncertainty in a single small binomial arm. | The paired comparison retains per-seed outcomes and does not use independent-arm intervals as a superiority test. |

This is a focused positioning review. The reviewed literature does not establish priority for a general fault-localization algorithm.

The expanded review in sections/extended_literature.tex covers random and partition testing, experimental design, sequential optimization, firmware fault injection, noisy search and level-set estimation. Source records for the full numbered bibliography appear in citation_verification.md.
