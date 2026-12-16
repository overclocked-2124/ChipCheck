# ChipCheck ML & Active Learning Handoff — 17D Adaptive Fault Discovery, Attribution, and Benchmarking

**Status:** Implementation Handoff (Ready for Engineering)  
**Target Area:** `backend/`, `chipcheck/`, `scripts/`, `tests/`, `requirements.txt`  
**Related Handoff:** [`docs/website-suggestions.md`](./website-suggestions.md) (Website-configurable fault profiles, default fallback, and Nano bridge)  
**Goal:** Upgrade ChipCheck from binary-feedback TPE + axis-aligned binary search to a rigorous, evaluator-proof **17D Active-Learning, Surrogate-Modeling, and Causal-Attribution Engine**—and prove quantitatively how much better it performs than the current process.

---

## 1. Honest Diagnosis of the Current Process (Baseline Audit)

Before adding ML complexity, we must be completely clear about what the current implementation actually does in [`backend/algorithm.py`](../backend/algorithm.py) and [`nano_code/Nano18PinFaultController/Nano18PinFaultController.ino`](../nano_code/Nano18PinFaultController/Nano18PinFaultController.ino):

1. **Phase 1 Discovery (`run_sutej2_search`) is currently equivalent to Random Search:**
   - Every passing trial reports `0.0` to Optuna (`study.tell(trial, 0.0)` at `backend/algorithm.py:194`).
   - On the very first `DUT_FAILURE`, the code reports `-1.0` and immediately executes `break` (`backend/algorithm.py:178-192`).
   - **Consequence:** Optuna's `TPESampler` estimates $\ell(x) = p(x \mid y < y^*)$ versus $g(x) = p(x \mid y \ge y^*)$. Because *all* trials prior to the `break` have identical objective value `0.0`, TPE never observes a contrast between good and bad regions before terminating Phase 1. Any evaluator who reads the loop will realize TPE is not steering discovery yet.
2. **Phase 3 Localization (`localize_box`) only works on a single, noise-free, axis-aligned hyperrectangle:**
   - `localize_box` (`backend/algorithm.py:259-313`) holds 16 pins fixed at the failing anchor and runs 1D binary search along each of the 17 axes independently.
   - **Four structural failure modes:**
     - **Coupled / diagonal faults:** Fails completely on non-axis-aligned surfaces such as power-rail droop ($\sum w_i V_i > P_{\text{max}}$). Axis-aligned intervals dramatically over- or under-approximate diagonal boundaries.
     - **Disjoint multi-region faults:** Because Phase 1 stops at the first failure, any second disconnected failure mode is never discovered.
     - **High-dimensional waste on sparse faults:** In real 18-pin microcontrollers/boards, typically **2–4 pins** interact to cause a failure while the remaining 13–15 are "don't-care" dimensions. `localize_box` spends up to $2 \times 17 \times \lceil \log_2 255 \rceil \approx 272$ probes scanning all 17 axes equally without ever identifying which pins are causally responsible.
     - **Intermittent / noisy faults:** A single stochastic flip during binary search permanently bisects into the wrong half of the interval.
3. **Current Hardware Fault Geometry (`[23, 232]^17`) hides the problem:**
   - `Nano18PinFaultController.ino:46-47` fails whenever all 17 pins lie in `[23, 232]`, giving a random hit probability of $(210/256)^{17} \approx 3.45\%$ (~29 random trials on average). That makes naive random search look deceptively fast on the toy box, while failing catastrophically on realistic sparse, coupled, disjoint, or noisy hardware faults.

---

## 2. Research Foundations & Method Selection (Why These Algorithms?)

ChipCheck operates in a well-studied intersection of **Post-Silicon Hardware Validation (Shmoo Plotting)**, **Active Learning for Level-Set Estimation (LSE)**, and **Structural Reliability Analysis (AK-MCS)**.

### 2.1 Literature Mapping & Architectural Choices

| Research Stream | Key References | What It Solves for ChipCheck | Decision |
| :--- | :--- | :--- | :--- |
| **Quasi-Monte Carlo Initial Design** | Sobol' (1967); Owen (1998) Scrambled Sobol (`scipy.stats.qmc.Sobol`) | Eliminates 17D random clumping; guarantees uniform low-dimensional projections onto *every* 2-pin and 3-pin face simultaneously. | **Adopt** for Phase 0 startup ($N_0 = 32$ or $64$). |
| **Active Level-Set Estimation (Straddle / LSE)** | Bryan et al. (2005) *Active Learning for Identifying Function Threshold Boundaries*; Gotovos et al. (2013) *Active Learning for Level Set Estimation* (IJCAI) | Uses a Gaussian Process surrogate to query points with high uncertainty near the pass/fail threshold: $\text{Straddle}(\mathbf{x}) = \beta^{1/2}\sigma(\mathbf{x}) - \|\mu(\mathbf{x}) - h\|$. Maps diagonal, curved, and coupled manifolds. | **Adopt** (`gp_active` planner). |
| **AK-MCS ($U$-Learning Function)** | Echard, Gayton, & Lemaire (2011) *AK-MCS: Active learning reliability method combining Kriging and Monte Carlo Simulation* (*Structural Safety*) | Queries $\arg\min_{\mathbf{x}} U(\mathbf{x})$ where $U(\mathbf{x}) = \|\mu(\mathbf{x}) - h\| / \sigma(\mathbf{x})$, with natural stopping/confidence criterion $\min U(\mathbf{x}) \ge 2$ ($\ge 97.7\%$ classification confidence). | **Adopt** as the continuous-margin acquisition & stopping criterion inside `gp_active`. |
| **Tree-Ensemble BALD (Query-by-Committee)** | Houlsby et al. (2011) *BALD*; Breiman (2001) / Geurts et al. (2006) `ExtraTreesClassifier` | Handles sharp axis-aligned steps, sparse $k$-way boxes, and pure binary `0/1` outcomes in 17D where smooth GPs over-smooth discontinuities. Per-tree probability disagreement measures epistemic uncertainty cleanly on CPU. | **Adopt** (`rf_bald` planner). |
| **Automatic Relevance Determination (ARD)** | Rasmussen & Williams (2006) *GPML*; Eriksson & Jankowiak (2021) *SAASBO* (UAI) | Assigns one lengthscale $\ell_j$ per input pin ($j=1\dots17$). Irrelevant pins grow large $\ell_j \Rightarrow 1/\ell_j \to 0$, automatically screening out noise pins. | **Adopt** lightweight Matern-5/2 ARD in `scikit-learn` (skip full HMC SAASBO due to 10–60 s/trial CPU overhead). |
| **Trust-Region Candidate Pools (TuRBO-inspired)** | Eriksson et al. (2019) *Scalable Global Optimization via Local Bayesian Optimization* (NeurIPS); TRLSE | In 17D, pure global random pools miss narrow boundaries. Mixing **50% global Sobol candidates** (catches disjoint modes) with **50% local Gaussian trust-region perturbations** around known failures/uncertain points yields sharp local resolution without trapping. | **Adopt** for both `gp_active` and `rf_bald`. |
| **Delta-Debugging Counterfactual Minimization** | Zeller & Hildebrandt (2002) *Simplifying and Isolating Failure-Inducing Input* (IEEE TSE) | Deterministically relaxes non-causal pins back to nominal and re-verifies on hardware to **prove** the minimal set of culprit pins. Ordering relaxation by ML attribution scores cuts required trials from $O(d^2)$ to $\sim 7\text{--}12$. | **Adopt** (`backend/minimizer.py`). |

### 2.2 Why NOT Heavy Deep Learning or Full HMC SAASBO?
- **Sample regime ($N = 30\text{--}500$ trials):** Neural ensembles heavily overfit at $N < 200$ in 17D and produce poorly calibrated uncertainty without large pretraining sets.
- **Latency budget:** Each physical Nano trial takes ~50–350 ms (`settle_ms`). Full HMC/NUTS inference (BoTorch SAASBO) takes 10–60 seconds per step on CPU, making the planner 100x slower than the hardware.
- **Practical stack:** `numpy`, `scipy`, and `scikit-learn` run in **15–120 ms per step on any laptop CPU** with zero PyTorch/CUDA bloat and full deterministic reproducibility via seeds.

---

## 3. Target Architecture: The 4-Phase ML Active-Learning Loop

Replace the single-shot "random until 1st fail -> 1D binary search" flow with a unified, contract-driven **4-Phase Engine** that keeps the planner **100% blind** to any hidden fault configuration:

```text
Phase 0: Space-Filling Exploration (Scrambled Sobol QMC, N0 = min(32, 20% budget))
    │   Guarantees uniform 2D/3D subspace projections across all 17 pins
    ▼
Phase 1: Adaptive Discovery + Active Boundary Refinement (GP-Straddle or RF-BALD)
    │   - Does NOT stop at trial 1 failure when mapping manifold / multi-region
    │   - Hybrid Candidate Pool: 50% Global Sobol + 50% Local Trust-Region
    │   - Updates Surrogate p_hat(fail | x), Uncertainty sigma(x), and Pin Attribution a_1..a_17
    │   - Optional early stop when min U(x) >= 2.0 (high confidence) or budget exhausted
    ▼
Phase 2: Confirmation Replays (k replays on top failing anchor(s))
    │   Quantifies reproduction rate (distinguishes deterministic vs intermittent faults)
    ▼
Phase 3: Attribution-Guided Counterfactual Minimization (Hardware-Verified Proof)
    │   Relaxes lowest-attribution pins first -> proves minimal causal pin subset
    │   + Extracts localized bounding intervals & 2D Top-Pair Surrogate Shmoo Slice
    ▼
Structured Campaign Evidence Output (API + UI + Benchmark Metrics)
```

### 3.1 Handling Three Levels of Feedback Signal (No Hardware Changes Required)

The ML engine automatically adapts to whatever observation richness the DUT returns:

| Signal Level | What the DUT / Simulator Returns | Target $y$ for Surrogate | Best Planner |
| :--- | :--- | :--- | :--- |
| **Level 0 (Current Nano)** | Binary `output_working` $\in \{0, 1\}$ | $y \in \{0, 1\}$ (`1 = fail`, `0 = pass`) | `rf_bald` (default for binary) & `gp_active` (Laplace/logit GP) |
| **Level 1 (Multi-Sample Nano)** | $M$ fast reads per trial (e.g., $M=10$) -> `fail_rate` $\in [0, 1]$ | Continuous $y = \hat{p}_{\text{fail}} \in [0, 1]$ | `gp_active` (Heteroscedastic/RBF+Matern GP Regression) |
| **Level 2 (Continuous Margin)** | Signed robustness $R(\mathbf{x}) \in [-1, 1]$ (e.g., ESP32 timing margin or analog/droop margin) | Continuous $y = R(\mathbf{x})$ with threshold $h = 0$ | `gp_active` (AK-MCS $U$-function + Expected Improvement before 1st fail!) |

> **Key Insight:** Even on **Level 0 (pure binary `0/1`)**, the new active learners dramatically outperform current `tpe` + `localize_box` on sparse, coupled, disjoint, and noisy faults because they: (a) use Sobol startup instead of random clumping, (b) do NOT stop at the first failure, (c) fit a joint 17D surrogate across all trials, and (d) prove the minimal causal pin set via attribution-guided delta debugging. Adding Level 1 (`fail_rate` from $M$ rapid reads) or Level 2 (`robustness` margin) unlocks an even bigger leap on `gp_active`.

---

## 4. Mathematical Specification of Core Components

All input vectors $\mathbf{x} \in [0, 3.3]^d$ ($d = 17$ for `nano_18pin.yaml`) are normalized to the unit hypercube $\tilde{\mathbf{x}} \in [0, 1]^d$ internally, then snapped to the exact contract 8-bit grid (`code = round(u * 255)`) before safety validation (`chipcheck/contract/safety.py`).

### 4.1 Hybrid Candidate Pool Generator (`CandidatePool`)
At each active-learning step $t$, generate $M_{\text{pool}} = 2048$ legal candidate points in $[0, 1]^d$:
1. **Global Exploration Set ($50\%$, $1024$ points):** Next block from a stateful scrambled `scipy.stats.qmc.Sobol(d, scramble=True, seed=seed)` sequence. Guarantees non-zero discovery probability for disconnected fault islands.
2. **Local Trust-Region Set ($35\%$, $716$ points):** Sample anchors from previously observed failures (or highest-uncertainty / lowest-robustness points if no failure yet) and apply isotropic + **attribution-weighted** Gaussian perturbations $\tilde{\mathbf{x}}' = \text{clip}(\tilde{\mathbf{x}}_{\text{anchor}} + \mathcal{N}(0, \tau^2 \mathbf{I}), 0, 1)$ across multiple scales $\tau \in \{0.03, 0.08, 0.18\}$.
3. **Subspace Perturbation Set ($15\%$, $308$ points):** Perturb *only* the top-$k$ attributed pins ($k = \min(4, d)$) around an anchor while keeping the remaining pins fixed or randomized—rapidly sharpening boundaries once causal pins emerge.
4. **Deduplication & Exclusion:** Filter out any grid code already evaluated in the current campaign (unless confirming an intermittent fault).

### 4.2 Planner 1: `rf_bald` (ExtraTrees / RandomForest Ensemble + BALD + Exploitation)
- **Surrogate:** `ExtraTreesClassifier(n_estimators=128, min_samples_leaf=1, max_features="sqrt", bootstrap=True, random_state=seed)` (use `ExtraTreesRegressor` for Level 1/2 continuous targets).
- **Per-Tree Predictions:** For each candidate $\mathbf{x}$ in the pool, obtain individual tree failure probabilities $\{p_1(\mathbf{x}), \dots, p_T(\mathbf{x})\}$, mean $\bar{p}(\mathbf{x})$, and variance $s^2(\mathbf{x})$.
- **Acquisition Function (Dynamic Phase Weighting):**
  - **Before any failure is found** (pure binary `0/1` has only class `0`): fall back to **Maximin Space-Filling** (pick the Sobol candidate maximizing minimum Euclidean distance to all evaluated points—strictly better coverage than random).
  - **Once $\ge 1$ failure is observed:** Score each candidate using **BALD (Mutual Information) + Boundary Straddle**:
    $$\text{BALD}(\mathbf{x}) = H(\bar{p}(\mathbf{x})) - \frac{1}{T}\sum_{t=1}^T H(p_t(\mathbf{x}))$$
    where $H(p) = -p\log_2 p - (1-p)\log_2(1-p)$.
    $$\alpha_{\text{RF}}(\mathbf{x}) = \text{BALD}(\mathbf{x}) + \lambda_{\text{bdy}} \cdot \max\!\left(0,\; 1.96\,s(\mathbf{x}) - |\bar{p}(\mathbf{x}) - 0.5|\right)$$
    with $\lambda_{\text{bdy}} = 0.5$.
  - **Exploration Guard ($\epsilon$-Global Injection):** Every 5th step (or with $\epsilon = 0.15$), restrict the argmax to the **Global Sobol** half of the pool to prevent missing disjoint second fault regions.

### 4.3 Planner 2: `gp_active` (ARD Gaussian Process + Straddle / AK-MCS $U$-Function)
- **Surrogate:**
  - For continuous robustness $R(\mathbf{x})$ or failure rate $\hat{f}(\mathbf{x})$: `GaussianProcessRegressor` with kernel:
    $$k(\tilde{\mathbf{x}}, \tilde{\mathbf{x}}') = \sigma_f^2 \cdot \text{Matern}_{\nu=2.5}\!\left(\tilde{\mathbf{x}}, \tilde{\mathbf{x}}';\; \boldsymbol{\ell} \in \mathbb{R}_+^d\right) + \sigma_n^2 \delta$$
    (`length_scale=np.ones(d)`, `length_scale_bounds=(1e-2, 1e2)` — this is **ARD**!).
  - For binary `0/1` outcomes: `GaussianProcessRegressor` on transformed pseudo-targets $y \in \{-1, +1\}$ (or `GaussianProcessClassifier` with Laplace approximation; regression on $\{-1, +1\}$ with calibrated `WhiteKernel` is ~5x faster on CPU and gives direct analytical $\mu(\mathbf{x}), \sigma(\mathbf{x})$ for the $U$-function and Straddle!).
  - **Runtime cap:** Refit ARD hyperparameters every 5 trials (and reuse learned lengthscales on intermediate steps) so average step time stays **< 80 ms** up to $N = 400$. For $N > 400$, cap GP fit to the 400 most informative points (all failures + nearest passing boundary points + stratified global subset).
- **Acquisition Function:**
  - **Before 1st failure (if continuous margin $R(\mathbf{x})$ available):** Lower Confidence Bound (LCB) minimizing robustness: $\text{LCB}(\mathbf{x}) = \mu(\mathbf{x}) - 2.0\,\sigma(\mathbf{x})$ (finds failures *exponentially* faster than random!).
  - **Before 1st failure (if purely binary):** Maximin Sobol exploration.
  - **After $\ge 1$ failure (Boundary Mapping & Discovery):** **Randomized Straddle / AK-MCS**:
    $$\alpha_{\text{GP}}(\mathbf{x}) = \kappa_t\,\sigma(\mathbf{x}) - |\mu(\mathbf{x}) - h|$$
    where $h = 0.0$ (for $R(\mathbf{x})$ or $\{-1, +1\}$ encoding) or $h = 0.5$ (for $[0, 1]$ fail rate), and $\kappa_t \sim \text{Uniform}(1.5, 2.5)$ (randomized confidence multiplier avoids getting stuck on a single boundary facet).
  - **Confidence Metric (AK-MCS $U$-statistic):** Track $U_{\min} = \min_{\mathbf{x} \in \mathcal{P}_{\text{global}}} \frac{|\mu(\mathbf{x}) - h|}{\sigma(\mathbf{x})}$. Report the fraction of global space classified with $>97.7\%$ confidence ($U(\mathbf{x}) \ge 2.0$) live in the UI!

### 4.4 Causal Pin Attribution (`backend/attribution.py`)
After every batch of 5 trials (once $\ge 1$ failure exists), compute a normalized **Causal Pin Relevance Score** $a_j \in [0, 1]$ ($\sum_{j=1}^d a_j = 1$) for every pin $j$:
1. **Surrogate Importance ($w^{\text{surr}}$):**
   - For `gp_active`: Inverse ARD lengthscale $w_j^{\text{ARD}} = \frac{1/\ell_j}{\sum_m 1/\ell_m}$.
   - For `rf_bald`: Permutation importance on out-of-bag / validation fold (or Gini/MDI importance when $N < 40$).
2. **Model-Free Statistical Screen ($w^{\text{stat}}$):**
   - Mann-Whitney / point-biserial rank separation or Mutual Information (`sklearn.feature_selection.mutual_info_classif`) between pin $j$'s voltages and outcomes.
3. **Blended Score:** $a_j = 0.7\,w_j^{\text{surr}} + 0.3\,w_j^{\text{stat}}$.
4. **2D Shmoo Projection Payload:** Select the top-2 pins $(j_1, j_2) = \text{top2}(\mathbf{a})$, hold remaining 15 pins at the best failing anchor (or nominal if none), evaluate the surrogate over a $32 \times 32$ grid on $(V_{j_1}, V_{j_2})$, and emit `{pin_x, pin_y, grid_x, grid_y, prob_fail, uncertainty}` for real-time contour rendering in the web UI!

### 4.5 Attribution-Guided Counterfactual Minimization (`backend/minimizer.py`)
Given the highest-confidence failing anchor $\mathbf{x}^*$ and a verified passing nominal reference $\mathbf{x}_{\text{nom}}$ (e.g., the passing trial closest to the center `[1.65V]^17`, or `[0.0V]^17`):
1. Sort all 17 pins in **ascending order of causal attribution** $a_j$ (least likely to matter first).
2. **Bulk Screening (Binary-Split `ddmin`):** Try relaxing the bottom half (e.g., the 8–12 lowest-attribution pins) simultaneously to $\mathbf{x}_{\text{nom}}$.
   - Execute 1 real trial on the DUT (or $k$ replays if stochastic).
   - If the DUT **still fails**, all those pins are **proven non-causal** in a single trial!
   - If it passes, split that subset in half and recurse (standard `ddmin`).
3. **Individual Verification:** For the small remaining candidate subset (typically 2–5 pins), verify each pin individually by relaxing only pin $j$ to $\mathbf{x}_{\text{nom}}$; if relaxing pin $j$ makes the DUT pass, pin $j$ is **proven causally necessary**.
4. **Output:**
   ```json
   {
     "anchor_experiment_id": 84,
     "nominal_baseline": {"D2": 0.0, "...": 0.0},
     "causal_pins": ["D3", "D7", "A4"],
     "irrelevant_pins": ["D2", "D4", "..."],
     "minimal_reproducer": {"D3": 1.15, "D7": 2.42, "A4": 0.88},
     "minimization_trials_used": 9,
     "verified_on_dut": true
   }
   ```
   **Evaluator impact:** Turns a 17-variable opaque failure into a compact, hardware-verified 3-pin counterexample in ~9 extra tests.

---

## 5. Step-by-Step Implementation Plan

### Step 1: Add Lightweight ML Dependencies
Update [`requirements.txt`](../requirements.txt):
```txt
optuna>=3.5
pyyaml>=6.0
pyserial>=3.5
fastapi>=0.115
uvicorn[standard]>=0.30
httpx>=0.27
numpy>=1.26
scipy>=1.12
scikit-learn>=1.4
```
Verify installation in `.venv`:
```bash
pip install -r requirements.txt
```

### Step 2: Create Modular Planner Architecture (`backend/planners/`)
Create a clean package so all planners share **one exact interface** and obey identical safety validation (`validate_configuration`) and budget accounting:
- `backend/planners/__init__.py` — registry mapping `"random"`, `"tpe"`, `"sobol"`, `"rf_bald"`, `"gp_active"` to planner classes.
- `backend/planners/base.py`:
  - `TrialObservation(codes: list[int], params: dict[str, float], outcome: OracleOutcome, fail_prob: float, robustness: Optional[float])`
  - `BasePinPlanner` ABC with:
    - `ask() -> list[int]` (returns next 8-bit grid vector)
    - `tell(obs: TrialObservation) -> None`
    - `predict_proba(X_norm: np.ndarray) -> tuple[np.ndarray, np.ndarray]` (mean fail probability + epistemic std)
    - `get_pin_attribution() -> dict[str, float]`
    - `get_confidence_stats() -> dict[str, float]` (e.g., fraction of space with $U \ge 2$, mean entropy, active trust-region radius)
- `backend/planners/pool.py` — `HybridCandidatePool` (scrambled Sobol global + trust-region local + top-pin subspace perturbations, grid-snapped & deduplicated).
- `backend/planners/sobol_planner.py` — pure scrambled QMC Sobol baseline (`"sobol"`).
- `backend/planners/rf_bald_planner.py` — `ExtraTrees` ensemble + BALD + boundary straddle (`"rf_bald"`).
- `backend/planners/gp_active_planner.py` — ARD Matern-5/2 GP + Randomized Straddle / AK-MCS $U$-function (`"gp_active"`).

### Step 3: Implement Attribution, 2D Shmoo Projection, and Minimizer
- `backend/attribution.py`:
  - `compute_pin_attribution(planner, observations, param_names) -> list[PinAttribution]`
  - `build_top2_surrogate_slice(planner, observations, param_names, grid_size=28) -> dict[str, Any]`
- `backend/minimizer.py`:
  - `minimize_failure_counterexample(anchor_codes, nominal_codes, attribution_order, probe_fn, max_probes=40) -> MinimizationResult`
  - Implements Attribution-Guided `ddmin` so irrelevant pins are eliminated in bulk before testing individual culprit pins.

### Step 4: Integrate Unified Active Campaign Runner into `backend/algorithm.py` & `backend/campaign_manager.py`
1. **Preserve backward compatibility:** Keep `run_sutej2_search` intact for legacy `"tpe"` and `"random"` (so our "before" baseline remains untouched and directly benchmarkable!).
2. **Add `run_active_ml_search(...)` in `backend/algorithm.py`:**
   - Executes Phase 0 (Sobol startup) -> Phase 1 (Active ML discovery + boundary refinement) -> Phase 2 (Confirmation replays) -> Phase 3 (Attribution-Guided Minimization + optional box-projection intervals around causal pins).
   - Emits live `surrogate_snapshot` every 5 trials inside `on_experiment(...)` containing:
     - `pin_attribution`: sorted `[{pin, score, rank}]`
     - `confidence_coverage`: % of global space with $U \ge 2$ (or low entropy)
     - `top2_slice`: 2D grid of `prob_fail` and `uncertainty` for the top 2 pins
     - `discovered_modes`: count of distinct failure clusters (via simple distance clustering on failing anchors)
3. **Update `backend/schemas.py`:**
   - Extend `StartCampaignRequest.planner`:
     `Literal["tpe", "random", "sobol", "rf_bald", "gp_active"] = "gp_active"`
   - Add `run_minimization: bool = Field(default=True)` and `n_startup_trials: int = Field(default=32, ge=4, le=256)`.
   - Add `pin_attribution`, `minimal_reproducer`, `surrogate_slice`, `confidence_coverage` to `CampaignSummary` and `ManagedCampaign.to_dict()`.
4. **Update `backend/campaign_manager.py`:**
   - Route `"sobol"`, `"rf_bald"`, `"gp_active"` to `run_active_ml_search(...)`.
   - Keep `"tpe"` and `"random"` routed to `run_sutej2_search(...)` (and optionally add `"tpe_continuous"` when continuous telemetry is enabled).
   - Expose `GET /api/campaigns/{campaign_id}/analysis` returning full surrogate attribution, minimal reproducer, and 2D shmoo grid.

### Step 5: Build the 6-Scenario Synthetic Benchmark Suite (Shared by Simulator & Evaluation)
Create `chipcheck/evaluation/pin17_benchmarks.py` implementing 6 deterministic ground-truth fault physics models in 17D (all inheriting a clean `FaultPhysics` interface that also maps 1:1 onto the Arduino Nano fault profiles in [`docs/website-suggestions.md`](./website-suggestions.md)):

| ID | Scenario Name | Mathematical Ground Truth (17D, codes `0..255`) | What It Tests |
| :--- | :--- | :--- | :--- |
| `S0` | `LegacyFullBox` | $\forall i \in \{1..17\}: 23 \le c_i \le 232$ | Backward compatibility with current `Nano18PinFaultController.ino` |
| `S1` | `Sparse3PinNarrow` | $c_{D3} \in [60, 140] \land c_{D7} \in [130, 210] \land c_{A4} \in [40, 120]$; other 14 pins ignored | High-D sparsity & causal pin attribution (3 of 17 pins) |
| `S2` | `CoupledPowerDroop` | $0.35 V_{D2} + 0.30 V_{D5} + 0.25 V_{D8} + 0.25 V_{A2} > 2.55\text{V}$ (diagonal hyperplane; continuous margin $= 2.55 - \sum w_i V_i$) | Non-axis-aligned boundary where `localize_box` fails geometrically |
| `S3` | `DisjointDualMode` | Mode A: $(c_{D3} \in [30, 95] \land c_{D4} \in [170, 240])$ OR Mode B: $(c_{D3} \in [175, 240] \land c_{D4} \in [25, 95])$ | Multi-region exploration (stopping at 1st failure loses 50% of fault space) |
| `S4` | `IntermittentEdge` | $p(\text{fail} \mid \mathbf{x}) = \sigma\!\left(\frac{V_{D3} + V_{D6} - 4.4}{0.18}\right)$ (noisy stochastic transition band) | Robustness against noise where binary search collapses |
| `S5` | `NoFaultClean` | Never fails ($0\%$ failure volume) | Zero false alarms / calibrated safe-space confidence |

---

## 6. How to Test & Prove Quantitatively That ML Beats the Current Process

To convince evaluators rigorously (and avoid cherry-picked single-seed demos), build `scripts/benchmark_planners.py` to run a **controlled, paired, multi-seed scientific study**.

### 6.1 Experimental Protocol
- **Planners Compared:**
  1. `random` *(Current random baseline — `run_sutej2_search`)*
  2. `tpe` *(Current production algorithm — `run_sutej2_search` + `localize_box`)*
  3. `sobol` *(Space-filling QMC baseline)*
  4. `rf_bald` *(New Tree-Ensemble BALD + Trust-Region + Minimizer)*
  5. `gp_active` *(New ARD GP Straddle/U-Function + Trust-Region + Minimizer)*
- **Scenarios:** All 6 benchmarks (`S0` through `S5`).
- **Budgets:** `B in [100, 250, 500]` total DUT evaluations (counting discovery + boundary + confirmation + minimization probes **fairly inside the same total evaluation accounting**!).
- **Seeds:** **20 paired random seeds** (`seed = 0..19`) per `(planner, scenario, budget)` cell -> $5 \times 6 \times 3 \times 20 = 1,800$ simulated campaigns (runs in ~5–10 minutes total on a laptop CPU).
- **Ground-Truth Evaluation Grid:** Pre-generate a fixed **20,000-point stratified holdout set** per scenario:
  - 10,000 global Sobol points (measures global volume & false-positive accuracy),
  - 5,000 inside-fault points (measures failure recall),
  - 5,000 near-boundary shell points within $\pm 5\%$ of the true decision surface (measures boundary sharpness!).

### 6.2 Primary Quantitative Metrics

| Metric | Formula / Definition | Why Evaluators Care |
| :--- | :--- | :--- |
| **1. Boundary F1 & Failure-Region IoU** | Evaluate each planner's predicted failure region (`localized_regions` box for current `tpe`/`random`, surrogate $\hat{p}(\mathbf{x}) \ge 0.5$ for `gp_active`/`rf_bald`) on the 20,000-point holdout set. $\text{IoU} = \frac{TP}{TP + FP + FN}$. | Directly proves how accurately the full 17D failure boundary was mapped (especially on `S2` diagonal and `S3` disjoint!). |
| **2. Trials-to-First-Failure (TTFF) & Discovery Rate** | Median (and IQR) trials until first `DUT_FAILURE`; % of seeds that find $\ge 1$ failure within budget. | Proves faster initial fault discovery (Sobol + continuous LCB vs. random). |
| **3. Multi-Mode Recall (`S3`)** | % of seeds discovering *both* disconnected failure islands in `S3_DisjointDualMode`. | Current `tpe` scores **0%** (stops at 1st failure); new ML targets **$\ge 85\%$**. |
| **4. Causal Pin Attribution F1 (Top-$k$ Recall)** | On `S1` (3 true pins) & `S2` (4 true pins): overlap between top-$k$ attributed pins (and minimal reproducer pins) vs. true ground-truth culprit pins. | Current process has **no attribution** (reports all 17 pins); new ML targets **$\ge 90\%$ exact causal pin recovery**. |
| **5. Sample Efficiency Ratio (Speedup)** | Ratio of trials needed by `random`/`tpe` vs. `gp_active`/`rf_bald` to reach the same target Boundary F1 (e.g., F1 $\ge 0.85$). | Single headline number for presentations (e.g., *"3.8x fewer hardware tests to reach 0.85 boundary F1"*). |
| **6. Wall-Clock Overhead** | Mean planner `ask()+tell()` latency in milliseconds. | Proves real-time feasibility on a laptop alongside 300 ms hardware trials. |

### 6.3 Statistical Significance Testing
In `scripts/benchmark_planners.py`, automatically compute for every `(scenario, budget)` comparing `gp_active` and `rf_bald` against current `tpe` and `random`:
- **Paired Wilcoxon signed-rank test** (`scipy.stats.wilcoxon`) across the 20 matched seeds (reports exact $p$-value, Holm-Bonferroni adjusted).
- **Cliff's Delta ($\delta$)** non-parametric effect size (`|delta| >= 0.474` = large effect).
- **Bootstrap 95% Confidence Intervals** (2,000 resamples) for median Boundary IoU and TTFF.
- **Outputs:**
  - `output/benchmarks/planner_comparison_raw.csv` (all 1,800 runs)
  - `output/benchmarks/planner_comparison_summary.md` (clean Markdown table with medians, IQRs, $p$-values, Cliff's $\delta$, and speedup ratios—ready to paste straight into your final report & slides!)
  - `output/benchmarks/convergence_curves.json` (Boundary F1 vs. Trials Used at `t = 32, 60, 100, 150, 250, 500` for plotting in the web gallery!)

### 6.4 Quantitative Acceptance Gates ("Definition of Better")
Do not declare the ML upgrade complete until the benchmark report passes **all** of these gates (at `budget = 250`, 20 seeds):
- [ ] **No regression on `S0_LegacyFullBox`:** `rf_bald` and `gp_active` achieve $\ge 95\%$ discovery rate and zero safety violations.
- [ ] **Coupled Boundary (`S2_CoupledPowerDroop`):** `gp_active` achieves **Boundary F1 $\ge 0.85$** and beats current `tpe` + `localize_box` with $p < 0.01$ and large effect size ($\delta > 0.5$).
- [ ] **Disjoint Modes (`S3_DisjointDualMode`):** `rf_bald` / `gp_active` achieve **Multi-Mode Recall $\ge 80\%$** (vs. `0%` for current single-region `tpe`).
- [ ] **Sparse Attribution (`S1_Sparse3PinNarrow`):** Attribution-Guided Minimizer recovers the exact 3 causal pins (`D3, D7, A4`) with **F1 $\ge 0.90$** in $\le 15$ minimization probes.
- [ ] **Noisy Edge (`S4_IntermittentEdge`):** `gp_active` maintains Boundary F1 $\ge 0.80$ despite stochastic flips, outperforming binary search with $p < 0.01$.
- [ ] **Clean Benchmark (`S5_NoFaultClean`):** **0% false positives** across all 20 seeds.
- [ ] **Latency:** Median planner step latency **$< 150\text{ ms}$** on CPU.

---

## 7. Verification & Unit Test Checklist

Add `tests/test_ml_planners.py` covering:
1. **Safety Invariant:** Zero proposals outside `[0.0, 3.3]` or off the 8-bit grid across 500 trials for `sobol`, `rf_bald`, and `gp_active`.
2. **Blindness Invariant:** Verify `BasePinPlanner` receives only `ExperimentContract` and `TrialObservation`—never any fault profile or ground-truth object.
3. **Determinism:** Identical `seed` produces identical trial sequences for every planner.
4. **Minimizer Correctness:** Given a known 3-pin fault (`S1`), `minimize_failure_counterexample` reduces a 17-pin failing anchor to the exact 3 causal pins in $\le 15$ probes.
5. **API Compatibility:** Existing `POST /api/campaigns` calls with `planner: "tpe"` or `"random"` continue working with zero breaking changes to [`web/lib/source.ts`](../web/lib/source.ts).
6. **Hardware Smoke Test:** Run 1 campaign with `planner: "gp_active"` and `budget: 60` against the real Raspberry Pi + Arduino Nano (`mode: "pi"`) and verify live attribution + minimal reproducer appear in `/api/campaigns/{id}/analysis`.
