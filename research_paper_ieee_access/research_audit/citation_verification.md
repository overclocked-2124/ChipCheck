# Citation verification

The bibliography has 37 records. The manuscript cites all 37. These primary records identify the work and its role; DOI entries resolve to the publisher or preprint archive.

| BibTeX key | Verification record | Supports |
|---|---|---|
| bergstra | [NeurIPS proceedings](https://proceedings.neurips.cc/paper/2011/hash/86e8f7ab32cfd12577bc2619bc635690-Abstract.html) | TPE origin |
| random | [JMLR](https://www.jmlr.org/papers/v13/bergstra12a.html) | Random search baseline |
| optuna | [ACM](https://doi.org/10.1145/3292500.3330701) | Optuna framework |
| watanabe | [arXiv](https://arxiv.org/abs/2304.11127) | TPE implementation choices; preprint |
| raunak | [IEEE](https://doi.org/10.1109/MRL.2024.3355874) | Interaction testing |
| delta | [IEEE](https://doi.org/10.1109/32.988498) | Failure-inducing input isolation |
| wilson | [Publisher](https://doi.org/10.1080/01621459.1927.10502953) | Binomial score interval |

The bibliography establishes methodological context. None of these publications supplies the experimental counts in this paper.

## Expanded literature verification

The additional journal and proceedings metadata were checked against Crossref DOI records or the PMLR proceedings. The 2009 journal paper on combinatorial software testing replaces the NIST practice report in the numbered bibliography.

| Key | Verified publication | Year |
|---|---|---|
| art | [Adaptive Random Testing: The ART of test case diversity](https://doi.org/10.1016/j.jss.2009.02.022) | 2010 |
| partition | [Partition testing does not inspire confidence](https://doi.org/10.1109/wst.1988.5376) | 1988 |
| randomtest | [An Evaluation of Random Testing](https://doi.org/10.1109/tse.1984.5010257) | 1984 |
| oracle | [The Oracle Problem in Software Testing: A Survey](https://doi.org/10.1109/tse.2014.2372785) | 2015 |
| fault | [Fault injection techniques and tools](https://doi.org/10.1109/2.585157) | 1997 |
| swifi | [Software-Implemented Fault Injection at Firmware Level](https://doi.org/10.1109/depend.2010.10) | 2010 |
| interaction | [Software fault interactions and implications for software testing](https://doi.org/10.1109/tse.2004.24) | 2004 |
| survey | [A survey of combinatorial testing](https://doi.org/10.1145/1883612.1883618) | 2011 |
| aetg | [The AETG system: an approach to testing based on combinatorial design](https://doi.org/10.1109/32.605761) | 1997 |
| ipog | [IPOG: A General Strategy for T-Way Software Testing](https://doi.org/10.1109/ecbs.2007.47) | 2007 |
| lhs | [Comparison of Three Methods for Selecting Values of Input Variables in the Analysis of Output from a Computer Code](https://doi.org/10.1080/00401706.1979.10489755) | 1979 |
| design | [Design and Analysis of Computer Experiments](https://doi.org/10.1214/ss/1177012413) | 1989 |
| ego | [Efficient Global Optimization of Expensive Black-Box Functions](https://doi.org/10.1023/a:1008306431147) | 1998 |
| smbo | [Sequential Model-Based Optimization for General Algorithm Configuration](https://doi.org/10.1007/978-3-642-25566-3_40) | 2011 |
| prob | [Probabilistic Bisection Converges Almost as Quickly as Stochastic Approximation](https://doi.org/10.1287/moor.2018.0938) | 2019 |
| conf | [Interval Estimation for a Binomial Proportion](https://doi.org/10.1214/ss/1009213286) | 2001 |
| noisy | [Noisy Adaptive Group Testing via Noisy Binary Search](https://doi.org/10.1109/tit.2022.3140604) | 2022 |
| nistpaper | [Combinatorial Software Testing](https://doi.org/10.1109/mc.2009.253) | 2009 |
| bohb | [BOHB: Robust and Efficient Hyperparameter Optimization at Scale](https://proceedings.mlr.press/v80/falkner18a.html) | 2018 |
| safe | [Safe Exploration for Optimization with Gaussian Processes](https://proceedings.mlr.press/v37/sui15.html) | 2015 |
| drift | [Time-Varying Gaussian Process Bandit Optimization](https://proceedings.mlr.press/v51/bogunovic16.html) | 2016 |
| parallel | [Parallelised Bayesian Optimisation via Thompson Sampling](https://proceedings.mlr.press/v84/kandasamy18a.html) | 2018 |
| level | [High-dimensional Level Set Estimation with Trust Regions and Double Acquisition Functions](https://proceedings.mlr.press/v300/ngo26a.html) | 2026 |

## Additional records for the ML pipeline

Seven records were added when the paper was rebuilt around the active ML pipeline on branch sumukha-vf-ml (commit c6cd0ba). Each was checked against a publisher, proceedings or DOI record on 17 December 2026.

| BibTeX key | Verification record | Year | Supports |
|---|---|---|---|
| extratrees | [Machine Learning 63(1):3-42](https://doi.org/10.1007/s10994-006-6226-1) | 2006 | Extra Trees surrogate |
| gpml | MIT Press book, ISBN 026218253X; [book site](https://gaussianprocess.org/gpml/) | 2006 | ARD Matern kernel Gaussian process |
| straddle | [NeurIPS proceedings, vol. 18, pp. 163-170](https://proceedings.neurips.cc/paper/2005/hash/8e930496927757aac0dbd2438cb3f4f6-Abstract.html) | 2005 | Straddle acquisition score |
| rf | [Machine Learning 45(1):5-32](https://doi.org/10.1023/A:1010933404324) | 2001 | Permutation-based variable importance |
| sklearn | [JMLR 12:2825-2830](https://jmlr.org/papers/v12/pedregosa11a.html) | 2011 | Implementation of the Extra Trees, GP and permutation importance |
| owen | [Journal of Complexity 14(4):466-489](https://doi.org/10.1006/jcom.1998.0487) | 1998 | Scrambled Sobol sequences |
| efron | [Annals of Statistics 7(1):1-26](https://doi.org/10.1214/aos/1176344552) | 1979 | Bootstrap intervals over profiles |

The sklearn record lists the first author and "others" in the BibTeX entry; the JMLR page gives the full author list.
