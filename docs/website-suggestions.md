# ChipCheck Website Suggestions & Arduino Fault-Bridge Handoff

**Status:** Design & Implementation Handoff (Ready for Review & Engineering)  
**Target Area:** `web/`, `backend/`, `raspberry_code/`, `nano_code/`  
**Related Handoff:** [`docs/ml-active-learning-handoff.md`](./ml-active-learning-handoff.md) (17D Active Learning, Attribution, & Benchmark Suite)  
**Goal:** Make realistic multi-mode hardware faults **configurable directly from the ChipCheck website** while guaranteeing a **built-in General Default Fault** whenever no website override is supplied—and define the cleanest, safest bridge from the Website all the way down to the Arduino Nano controller.

---

## 1. Core Requirement: General Default Fault + Website Override

Right now, the Arduino Nano firmware ([`Nano18PinFaultController.ino:46-47`](../nano_code/Nano18PinFaultController/Nano18PinFaultController.ino#L46-L47)) hardcodes one static fault box (`FAULT_LOW_CODE = 23`, `FAULT_HIGH_CODE = 232` across all 17 inputs). Changing the fault scenario requires editing C++ and reflashing the Arduino.

### Required Fallback & Override Contract
1. **General Default Fault (Zero-Input Baseline):**
   - Compiled directly into `Nano18PinFaultController.ino` (and mirrored identically in `MockNanoDriver` for simulator mode).
   - Active immediately on power-up, after any Arduino reset, or whenever no override has been pushed from the website.
   - If the user simply opens the website and clicks **Start campaign** without touching any fault settings, the bench runs against this General Default Fault automatically.
2. **Website Override (Runtime Reconfiguration, Zero Reflashing):**
   - From the website, an engineer or evaluator can select a fault preset (**Sparse k-Pin Interaction**, **Coupled Power-Rail Droop**, **Disjoint Dual-Mode**, **Intermittent / Stochastic Edge**, or **Clean / No-Fault**) or customize exact pins, voltage ranges, weights, or noise levels.
   - Applying an override pushes the profile through the bridge (`Website -> Laptop Backend -> Raspberry Pi -> Arduino Nano`) into **volatile Nano RAM**.
   - Clicking **Reset to General Default** (or power-cycling the Nano standalone) immediately restores the General Default Fault.
3. **Strict Planner Blindness Firewall (Critical for Scientific Honesty):**
   - The website-configured fault profile is **bench/DUT physics configuration only**—it represents the ground-truth defect inside the Device Under Test.
   - **Rule:** The backend MUST **never** pass the active fault profile into `ExperimentContract`, `run_sutej2_search`, `run_active_ml_search`, or any ML planner. The planner sees only the 17 pin bounds (`0.0–3.3 V`) and trial outcomes returned by the Nano/simulator.
   - *(Optional Evaluator Mode)*: Post-campaign, the backend may compare the planner's discovered boundary / causal pins against the active fault profile **strictly for read-only scoring** (Boundary F1, IoU, Pin Attribution Recall) and for an explicit **"Reveal Ground Truth"** overlay in the UI.

---

## 2. Thinking Through the Bridge: Website <-> Arduino Nano Controller

Because ChipCheck already runs a proven 4-tier stack:

```text
[Next.js Website :3000]
        │  HTTP JSON (REST polling)
        ▼
[Laptop FastAPI Backend :8000]  ──(simulator mode)──▶  [_LocalMockNanoExecutor / MockNanoDriver]
        │  HTTP JSON (Bearer token optional)
        ▼
[Raspberry Pi Bridge :8001]     (pi_server.py + nano_driver.py)
        │  USB Serial 115200 baud, newline-delimited ASCII
        ▼
[Arduino Nano Controller]       (Nano18PinFaultController.ino)
```

We evaluated three ways to bridge website fault configuration to the Arduino Nano:

### Option A: Extend Existing Serial Protocol (`FLT,...` Command via Pi Bridge) — **RECOMMENDED**
Reuse the exact same pattern already proven by dynamic output-pin reconfiguration (`POST /api/bench/config` -> `POST /api/config` -> `CFG,<n>,<pins>,<out>\n` in [`campaign_manager.py:345`](../backend/campaign_manager.py#L345), [`pi_server.py:344`](../raspberry_code/pi_server.py#L344), and [`Nano18PinFaultController.ino:140`](../nano_code/Nano18PinFaultController/Nano18PinFaultController.ino#L140)).

- **Pros:**
  - **Zero new hardware or wiring**; works over the existing USB serial link.
  - **Physical DUT authenticity:** The Arduino Nano itself evaluates the active fault law in real time and physically turns the testing/output LED OFF/ON—the Pi is strictly a transport bridge, not faking verdicts.
  - **Tiny SRAM footprint on Nano:** Fixed-size C structs for all fault modes fit in **< 160 bytes of SRAM** (safe even on a classic ATmega328P with 2 KB SRAM, and trivial on Nano 33 IoT/BLE with 32 KB SRAM).
  - **Identical simulator parity:** `MockNanoDriver` parses and executes the exact same fault profile object, so simulator mode and Pi hardware mode behave identically.
- **Key Edge Case Solved (Auto-Resync on Reset):**
  - If the Arduino Nano resets or USB reconnects, Nano boots cleanly into its compiled-in **General Default Fault**.
  - Inside `NanoSerialDriver.connect()` (right after `H -> READY` and `CFG,...`), if the Pi Bridge currently holds an active website override, it automatically re-sends `FLT,...` so the physical board never silently drifts out of sync with the UI.

### Option B: Evaluate Fault Rules on the Raspberry Pi (Nano as Dumb Pin Driver) — *Rejected*
- **Why not:** If the Pi computes pass/fail and just tells the Nano "turn LED 10 off", the fault no longer lives inside the Arduino controller at all. Evaluators asking *"where is the fault actually happening?"* will view that as weaker than having the Arduino controller execute the fault law itself.

### Option C: Persist Overrides to Arduino EEPROM — *Rejected*
- **Why not:** Writing EEPROM on every UI edit wears flash memory and—worse—violates the General Default fallback requirement: if someone brings the Nano to a demo standalone without pushing a website config, stale EEPROM state from yesterday's experiment could silently break the demo. **Volatile Nano RAM + Pi/Backend session override** guarantees clean default behavior on every fresh boot.

---

## 3. Exact 4-Tier Protocol & API Specification

### 3.1 Tier 4 — Arduino Nano Serial Protocol (`Nano18PinFaultController.ino`)

> **Important Buffer Constraint:** `Nano18PinFaultController.ino:59` uses `static char lineBuffer[256]`. Every `FLT,...` command below is engineered to stay well under **120 bytes** (even with 17 pins) and uses **integer fixed-point arithmetic only** (zero `atof`/`float` parsing overhead on AVR/SAMD).

#### New Serial Commands (100% Backward Compatible with `H`, `CFG`, `T`, `SAFE`)

1. **Reset to General Default Fault**
   ```text
   Pi -> Nano:   FLT,DEFAULT\n
   Nano -> Pi:   FLT_OK,DEFAULT\n
   ```
   *(General Default Fault recommendation: Keep a clean, well-documented default—either the existing `[23..232]` window across active inputs, OR a General Default Sparse 3-Pin + Margin profile configurable in the `#define` MODIFIER SECTION at the top of the `.ino` file.)*

2. **Query Active Fault Mode**
   ```text
   Pi -> Nano:   FLT,GET\n
   Nano -> Pi:   FLT_STATE,<mode>,<active_clauses>,<noise_pct>\n
   ```
   Example: `FLT_STATE,DEFAULT,1,0` or `FLT_STATE,BOX,3,0` or `FLT_STATE,LIN,4,15`.

3. **Mode 1 — Sparse $k$-Pin Box (`BOX`)**  
   Fails when all $k$ specified pins simultaneously satisfy `lo <= pwm[pin] <= hi` ($1 \le k \le 17$; unlisted pins are **don't-care**).
   ```text
   Pi -> Nano:   FLT,BOX,<k>,<pin1>,<lo1>,<hi1>,...,<pinK>,<loK>,<hiK>\n
   Nano -> Pi:   FLT_OK,BOX,<k>\n
   ```
   *Example (3-pin sparse fault on D3, D7, A4=18):*
   `FLT,BOX,3,3,60,140,7,130,210,18,40,120\n` (41 bytes).

4. **Mode 2 — Coupled Power-Rail Droop (`LIN` — Non-Axis-Aligned Hyperplane)**  
   Fails when $\sum_{i=1}^{k} w_i \cdot \text{pwm}[\text{pin}_i] \ge T$ where $w_i \in [-100, 100]$ (integer scaled weights) and $T \in \mathbb{Z}$ (integer threshold).
   ```text
   Pi -> Nano:   FLT,LIN,<threshold>,<k>,<pin1>,<w1>,...,<pinK>,<wK>\n
   Nano -> Pi:   FLT_OK,LIN,<k>\n
   ```
   *Example (coupled power droop across D2, D5, D8, A2=16):*
   `FLT,LIN,5200,4,2,35,5,30,8,25,16,25\n` (37 bytes).

5. **Mode 3 — Disjoint Multi-Mode Fault (`DUAL` via Safe 2-Line Transaction)**  
   Because two boxes could exceed a single short serial line if many pins are listed, use a 2-step staged commit (fails if **Box 0 OR Box 1** matches):
   ```text
   Pi -> Nano:   FLT,MBOX,0,<k0>,<pin1>,<lo1>,<hi1>,...\n   -> FLT_OK,MBOX,0,<k0>\n
   Pi -> Nano:   FLT,MBOX,1,<k1>,<pin1>,<lo1>,<hi1>,...\n   -> FLT_OK,MBOX,1,<k1>\n
   Pi -> Nano:   FLT,MCOMMIT,2\n                             -> FLT_OK,MCOMMIT,2\n
   ```
   If any clause fails validation, Nano replies `ERR,BAD_FLT\n` and leaves the previously committed fault untouched (atomic swap!).

6. **Mode 4 — Intermittent / Stochastic Edge Noise (`NOISE`)**  
   Overlays probabilistic boundary noise on the currently active `BOX` or `LIN` rule (using a fast `xorshift32` PRNG on the Nano, seedable for reproducible demos!):
   ```text
   Pi -> Nano:   FLT,NOISE,<edge_band_codes>,<flip_prob_pct>,<seed>\n
   Nano -> Pi:   FLT_OK,NOISE,<edge_band_codes>,<flip_prob_pct>\n
   ```
   When a test vector lies within `edge_band_codes` of the active fault boundary, the verdict flips with probability `flip_prob_pct / 100` (e.g., `edge_band = 12`, `flip_prob = 20%`).

7. **Mode 5 — Clean / No-Fault (`NONE`)**  
   Never triggers a failure (verifies zero false positives during evaluator demos):
   ```text
   Pi -> Nano:   FLT,NONE\n
   Nano -> Pi:   FLT_OK,NONE\n
   ```

8. **Validation & Safety on Nano:**
   - Every pin inside `FLT,...` MUST pass `isAllowedPin(pin)` AND MUST NOT equal `outputPin` (if invalid, return `ERR,BAD_FLT_PIN\n`).
   - Every `lo <= hi <= 255` MUST hold (else `ERR,BAD_FLT_RANGE\n`).
   - If `CFG,...` changes `outputPin` to a pin currently referenced in an active override, Nano automatically clears the conflicting override back to `DEFAULT` and notifies Pi (and Pi/Backend also prevent this conflict upfront).
   - **Optional Rich Telemetry (Phase 2 upgrade for Continuous ML):** Extend reply optionally when requested (`T2,...` or flag) to append normalized signed margin (`margin_milli`, e.g. `-125` to `+1000`) or multi-sample pass count (`pass_k/M`), keeping the default `R,<id>,<P|F>,...` format 100% untouched for backward compatibility.

---

### 3.2 Tier 3 — Raspberry Pi Bridge (`raspberry_code/pi_server.py` & `nano_driver.py`)

Add a typed `FaultProfile` model and 3 clean endpoints on the Pi Bridge (`:8001`):

- **`GET /api/fault-profile`**
  - Returns `{ "source": "default" | "override", "synced_to_nano": true, "profile": { ... } }`.
- **`POST /api/fault-profile`**
  - Rejects `409 Conflict` if `state.active_experiment_id is not None`.
  - Validates all referenced pins exist in `state.config.inputs` (rejects `output_pin` with `400 Bad Request`).
  - Translates JSON profile -> exact `FLT,...` serial command(s) via `driver.configure_fault_profile(profile)`.
  - Stores active override in `state.fault_profile` (volatile in-memory or optional `active_fault_profile.json` if persistence across Pi restarts is desired).
- **`DELETE /api/fault-profile`**
  - Sends `FLT,DEFAULT\n` to Nano and clears `state.fault_profile` back to `"default"`.
- **Status Sync:** Include compact metadata in `GET /api/results`:
  ```json
  "fault_status": {
    "source": "default",
    "mode": "default",
    "label": "General Default (Built-in)",
    "synced_to_nano": true
  }
  ```

---

### 3.3 Tier 2 — Laptop FastAPI Backend (`backend/app.py`, `backend/campaign_manager.py`, `backend/schemas.py`)

Expose matching endpoints to the Next.js frontend and mirror the exact same behavior in both **Pi mode** and **Simulator mode**:

- **`GET /api/bench/fault-profile`** — returns active fault profile, whether it is `"default"` or `"override"`, and `pi_synced: bool`.
- **`POST /api/bench/fault-profile`** — validates profile against current `input_pins` (excluding `output_pin`), stores override in `CampaignManager._fault_profile_override`, pushes to Pi via `RaspiHttpExecutor.configure_fault_profile(...)` if reachable (else sets `pi_synced: false` and auto-pushes before the next `mode="pi"` campaign starts—matching the exact pattern of `configure_bench_output_pin` in [`campaign_manager.py:345-408`](../backend/campaign_manager.py#L345-L408)!).
- **`DELETE /api/bench/fault-profile`** — clears override, sends `DELETE /api/fault-profile` to Pi, reverts both Pi and `_LocalMockNanoExecutor` to the General Default Fault.

#### Canonical JSON Schema (`FaultProfileRequest`)
```json
{
  "mode": "sparse_box",
  "label": "Sparse 3-Pin Interaction (D3, D7, A4)",
  "clauses": [
    {
      "pins": [
        { "pin": "D3", "low_v": 0.78, "high_v": 1.81 },
        { "pin": "D7", "low_v": 1.68, "high_v": 2.72 },
        { "pin": "A4", "low_v": 0.52, "high_v": 1.55 }
      ]
    }
  ],
  "linear": null,
  "noise": { "edge_band_v": 0.0, "flip_prob": 0.0, "seed": 42 }
}
```
Supported `mode` values: `"default"`, `"sparse_box"`, `"linear_droop"`, `"disjoint_dual"`, `"intermittent"`, `"no_fault"`.

#### Output-Pin Reassignment Safety Rule
When the user calls `POST /api/bench/config` to change `output_pin` (e.g., `D10` -> `D3`) while an override references `D3`:
- Backend checks for pin collision.
- Either reject with a clear `409` message (*"Pin D3 is currently used in the active fault override; reset or edit the fault profile first"*) **or** accept an optional `reset_conflicting_fault: true` flag that resets the override back to General Default automatically and returns `"fault_reset_to_default": true` so the UI displays a crisp toast/notification.

---

## 4. Website UI & UX Suggestions (`web/`)

Preserve ChipCheck's established visual direction (deliberate, quiet engineering console built with BoardUI components in [`web/components/dashboard/`](../web/components/dashboard), clean typography, tabular numerals, restrained accent colors, zero generic AI-slop widgets).

### 4.1 Feature 1: DUT Fault Profile Panel (With Default Fallback & Blind-Demo Toggle)
Add a collapsible panel or drawer (accessible from `Controls` in [`web/components/dashboard/controls.tsx`](../web/components/dashboard/controls.tsx) or right below the `BenchFigure` / `Controls` row):

1. **Clear Status Header (Always Visible):**
   - Badge showing either:
     - `Fault source: General Default (firmware)` (neutral chip) — when no website override is set.
     - `Fault source: Website Override (<Preset Name>)` (accent/yellow chip) — plus a one-click **Reset to Default** button.
   - Sync indicator when in Pi mode: `Synced to Nano` vs `Pending Pi sync`.
2. **Preset Quick-Bar (One-Click Demo Scenarios):**
   - `General Default` (clears override -> `DELETE /api/bench/fault-profile`)
   - `Sparse 3-Pin` (`D3`, `D7`, `A4`)
   - `Coupled Power Droop` (diagonal linear combination on `D2, D5, D8, A2`)
   - `Disjoint Dual-Mode` (two separate windows on `D3, D4`)
   - `Intermittent Noise` (stochastic boundary flips)
   - `No Fault (Clean)` (zero-false-positive check)
3. **Custom Rule Editor (Progressive Disclosure — Collapsed by Default):**
   - Lets the engineer pick specific input pins (automatically excluding the active `outputPin`), set voltage intervals (`0.00–3.30 V`) or linear weights, and adjust edge noise %.
   - **Apply to Bench** button disabled while a campaign is actively running (`active === true`).
4. **Evaluator Blind Mode ("Hide Ground Truth During Run"):**
   - A simple switch: **`Hide fault rule during demo`**.
   - When ON, the fault configuration details collapse behind a masked state (*"DUT fault active — hidden from planner & display"*).
   - Once the campaign finishes, the presenter clicks **`Reveal Ground Truth`** to overlay the true fault boundary directly onto the 2D Surrogate Shmoo Contour and Pin Attribution chart—letting evaluators visually confirm how closely the ML recovered the hidden hardware fault!

### 4.2 Feature 2: Surfaces to Showcase Point 1 ML Depth Live
Once [`docs/ml-active-learning-handoff.md`](./ml-active-learning-handoff.md) is implemented, expose its invisible 17D math cleanly in the dashboard:

1. **Expanded Planner Selector in [`controls.tsx:99-111`](../web/components/dashboard/controls.tsx#L99-L111):**
   - `GP Active (Straddle)` (recommended default for coupled/noisy/continuous faults)
   - `RF BALD (Tree)` (recommended default for sparse binary boxes & multi-mode faults)
   - `Sobol (QMC)` (space-filling baseline)
   - `TPE (Legacy)` & `Random` (kept side-by-side so evaluators can run live comparisons!)
2. **Live Causal Pin Attribution Panel (`web/components/dashboard/attribution.tsx`):**
   - Clean horizontal bar chart of all 17 input pins ranked by causal relevance (`0–100%`, `tabular-nums`), updating every 5 trials.
   - Once Phase 3 Minimization finishes, highlights the **Hardware-Verified Minimal Reproducer** pins with a concise badge (e.g., *"Verified minimal fault: 3 of 17 pins — D3, D7, A4"*).
3. **Live 2D Surrogate Shmoo Contour (`web/components/dashboard/shmoo-contour.tsx`):**
   - Automatically selects the **top-2 highest-attribution pins** (with dropdown override to inspect any pin pair).
   - Plots the live surrogate failure probability field $\hat{p}(\text{fail} \mid V_x, V_y)$, epistemic uncertainty boundary band, sampled `PASS`/`FAIL` points, and optional **Ground Truth Reveal** overlay.
4. **Benchmark Comparison View (Extend [`web/app/gallery/page.tsx`](../web/app/gallery/page.tsx)):**
   - Render the multi-seed convergence curves (`Boundary F1 vs. Trials Used`) and summary metrics table loaded from `output/benchmarks/convergence_curves.json`, directly proving **New ML (`gp_active` / `rf_bald`) vs. Old Process (`tpe` / `random`)** with $p$-values and speedup ratios.

### 4.3 Simulator Mode Parity (`web/lib/sim.ts`)
- When the website runs disconnected from the backend (`source.simulated === true`), keep the Fault Profile selector functional against the browser simulator so demos work even without a live backend/Pi—while retaining the existing honest `Simulated data` chip in [`dashboard.tsx:58`](../web/components/dashboard/dashboard.tsx#L58).

---

## 5. Step-by-Step Implementation Order & Test Plan

### Phase A: Firmware & Serial Driver
1. Update [`Nano18PinFaultController.ino`](../nano_code/Nano18PinFaultController/Nano18PinFaultController.ino):
   - Add fixed-size `FaultConfig` struct (mode enum, up to 2 boxes of up to 17 `(pinIdx, lo, hi)` clauses, linear weight array + int32 threshold, noise edge band/prob/xorshift32 state).
   - Implement `handleFaultCommand(...)` for `FLT,DEFAULT`, `FLT,GET`, `FLT,BOX`, `FLT,LIN`, `FLT,MBOX`, `FLT,MCOMMIT`, `FLT,NOISE`, `FLT,NONE`.
   - Keep `DEFAULT` compiled-in and active on `setup()`.
2. Update [`raspberry_code/nano_driver.py`](../raspberry_code/nano_driver.py):
   - Add `FaultProfile` dataclass + serializer to `FLT,...` wire commands.
   - Add `configure_fault_profile(...)` and `reset_fault_profile()` to `BaseNanoDriver`, `NanoSerialDriver` (with reconnect auto-resync), and `MockNanoDriver` (executing identical integer math to the Nano!).

### Phase B: Pi Bridge & Laptop Backend
3. Update [`raspberry_code/pi_server.py`](../raspberry_code/pi_server.py):
   - Add `GET/POST/DELETE /api/fault-profile` + include `fault_status` in `GET /api/results`.
4. Update [`chipcheck/executor/raspi_http_executor.py`](../chipcheck/executor/raspi_http_executor.py):
   - Add `configure_fault_profile(...)`, `reset_fault_profile()`, and `get_fault_profile()`.
5. Update [`backend/schemas.py`](../backend/schemas.py), [`backend/campaign_manager.py`](../backend/campaign_manager.py), and [`backend/app.py`](../backend/app.py):
   - Add `GET/POST/DELETE /api/bench/fault-profile`.
   - Sync override to Pi on apply & on campaign start (`mode="pi"`), and pass override into `_LocalMockNanoExecutor` (`mode="simulator"`).
   - Enforce output-pin collision check and **strict planner blindness** (never leak fault profile to contract/planner).

### Phase C: Website UI (`web/`)
6. Update [`web/lib/contract.ts`](../web/lib/contract.ts) and [`web/lib/source.ts`](../web/lib/source.ts):
   - Add `FaultProfile`, `FaultStatus`, `setFaultProfile(...)`, and `resetFaultProfile()`.
7. Build `web/components/dashboard/fault-profile-panel.tsx`:
   - Preset switcher, custom pin/range/weight editor, General Default fallback badge, Reset button, Blind-Demo toggle, and Ground Truth reveal control.
8. Add ML visualization panels (`attribution.tsx`, `shmoo-contour.tsx`, expanded planner controls) once Point 1 backend endpoints land.

### Verification Checklist
- [ ] **Boot Default Test:** Power-cycle Nano -> do NOT send any `FLT,...` command -> run a test -> confirm General Default Fault works identically to today.
- [ ] **Override & Reset Test:** Apply `Sparse 3-Pin` from website -> confirm `FLT_OK,BOX,3` on Nano -> verify testing LED turns OFF when only those 3 pins hit the window (regardless of the other 14 pins!) -> click **Reset to Default** -> confirm `FLT_OK,DEFAULT` restores built-in behavior.
- [ ] **Reconnect Resync Test:** Apply override -> unplug/replug Nano USB -> confirm Pi reconnects and automatically restores `CFG` + active `FLT` override.
- [ ] **Output-Pin Collision Test:** Set override using `D5` -> try switching testing/output pin to `D5` -> confirm clean rejection or auto-reset warning (never corrupts Nano state).
- [ ] **Blindness Audit Test:** Inspect serialized planner inputs during a campaign with an active override -> verify zero fault-profile fields reach `ExperimentContract` or `BasePinPlanner`.
- [ ] **Responsive UI Check:** Verify Fault Profile panel, Pin Attribution, and 2D Shmoo Contour at mobile (`390px`), tablet (`768px`), and desktop (`1440px`) viewports.
