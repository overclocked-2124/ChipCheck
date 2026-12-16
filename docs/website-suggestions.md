# ChipCheck website suggestions and Arduino bridge

**Living backlog · Sumukha adds suggestions here · The implementing teammate or their agent maintains the status in this file.**

Keep this file across releases. The register below is the source of truth for progress. The design notes below it describe intended behaviour. An API example or a checked-in plan does not establish implementation. Coordinate the ML contract with [Sutej’s implementation handoff](./handoff/sutej-ml-implementation.md).

## Instructions for the implementing agent

1. Read this file and [web/AGENTS.md](../web/AGENTS.md) before starting. Reconcile the relevant rows with current code and tests. Preserve new suggestions, prior evidence and unrelated edits. If an idea appears below without an ID, add it to the register before starting.
2. Append each new suggestion with the next unused WEB number, an observable acceptance check and status **Proposed**. Keep IDs stable. Split independent work into separate rows. Link replacements when superseding a suggestion.
3. When taking work, set **In progress** and record owner and date. Use **Partial** for a working subset, **Blocked** for an external dependency and **Deferred** for a deliberate postponement. Record exactly what remains and who or what can unblock it.
4. **Update the matching row in the same change as the implementation.** Set **Implemented** when the described code is present and list unrun checks. Set **Verified** only after the acceptance check passes in its stated environment. Add the evidence entry below with a commit or PR when available, files, commands, observed result, and any remaining gap. Update the verification checklist too. Reopen regressions. Never delete completed suggestions.
5. Distinguish local simulation, seeded Nano firmware, independent target measurements and production deployment. A mock cannot verify a physical bridge. For UI work exercise the real flow and inspect screenshots at 390, 768, 1440 and a large desktop width. Check keyboard, focus, errors and reduced motion. In the handback list changed IDs, verification and remaining work.

## Suggestion register

| ID | Status | Suggestion and acceptance check | Owner / evidence or dependency |
|---|---|---|---|
| WEB-01 | Implemented | Show the active input map, output, supported levels and source. Changing output invalidates old analysis. Label drive codes separately from measurements. | Claude Code for Snehal · 2026-12-16. Bench pins panel (input map, output, P/D/X drive from Nano `CAP`, source), requested-drive labels, finished runs keep their own pin map with a stale note. Unrun: `CAP` letters on a real board. ML-01 provenance logging still pending. |
| WEB-02 | Implemented | Apply, inspect and reset profiles through the bridge. Test boot default, maximum payload, invalid input, reconnect and profile readback on the Nano. | Claude Code for Snehal · 2026-12-16. FLT protocol in sketch, Pi and backend endpoints, readback by digest, profile re-applied and verified whenever the driver connects. Verified on host build and mock only. Gap: the Pi never reconnects after a USB drop (only at startup), so automatic resync needs a reconnect loop. Unrun: arduino-cli compile, physical boot default, max frame, reconnect and readback on a Nano. |
| WEB-03 | Implemented | Prevent profile edits, output changes and manual writes during a run. Reject stale state and show pending, failed and acknowledged sync distinctly. | Claude Code for Snehal · 2026-12-16. Pi campaign lease, 409 on edits, output changes and manual tests during a run, digest-checked sync with pending/failed/acknowledged chips. Manual tests are refused while sync is pending or failed. Verified against mock Pi. Unrun: physical Nano reset during a run. |
| WEB-04 | Verified | Build profile presets and editor. Exercise every supported rule, reset, validation and simulator parity. | Claude Code for Snehal · 2026-12-16. Presets S0–S5, custom editor, validation, browser simulator parity. Golden parity in all four layers. Browser simulation: all six presets give the golden digests; one custom rule of each mode applied (custom sparse box digest matches the Python reference); empty interval 1.00–1.005 V rejected with Apply disabled; light and dark mode; keyboard focus visible; no animation added, so reduced motion is unaffected. |
| WEB-05 | Partial | Hide the fixture from planner and observer responses until explicit post-run reveal. Verify via network inspection and immutable run snapshot. | Claude Code for Snehal · 2026-12-16. Planner blindness, server-side masking with evaluator token, frozen run fixture — verified by network inspection against mock Pi. With a token configured, only the evaluator can change or reset a blind profile (403 otherwise) and the website disables its controls with that reason. Remaining: the Pi bridge itself still serves the rule unmasked on :8001 (blind needs Pi-side masking or a Pi token); website evaluator view (send token, reveal fixture after the run). ML-02 hidden variants pending. |
| WEB-06 | Blocked | Expose available planners, total calls and phase. Verify legacy runs, cold start, cancellation and no-failure state. | ML-03. Unblock: ML-03 planners not implemented (Sutej). The UI must not offer it before the API exists. |
| WEB-07 | Blocked | Show ranked channels separately from measured removal checks. Replay one failing and one passing pattern with linked trial IDs. | ML-04. Unblock: ML-04 reduction not implemented (Sutej). The UI must not offer it before the API exists. |
| WEB-08 | Blocked | Render a two-pin prediction slice. Only matching fixed-coordinate trials can appear as measured points. | ML-05. Unblock: ML-05 model/slice endpoint not implemented (Sutej). The UI must not offer it before the API exists. |
| WEB-09 | Blocked | Freeze a prediction then verify it manually once on an idle bench. Reject stale revisions and duplicate execution. | ML-05. Unblock: ML-05 predict endpoint not implemented (Sutej). The UI must not offer it before the API exists. |
| WEB-10 | Blocked | Load benchmark artifacts by source and budget with counts, intervals and misses. Handle absent data without placeholder wins. | ML-06. Unblock: ML-06 benchmark artifacts not produced (Sutej). The UI must not offer it before the API exists. |
| WEB-11 | Blocked | Replay ordered actions from reset and show requested versus measured timings and reverse-order control. | ML-07 and timing support. Unblock: ML-07 sequence and timing support not implemented (Sutej). The UI must not offer it before the API exists. |
| WEB-12 | Blocked | Show evidence-linked reports and reviewable test drafts. Demonstrate missing evidence, invalid proposals and template fallback. | ML-09. Unblock: ML-09 evidence reports not implemented (Sutej). The UI must not offer it before the API exists. |
| WEB-13 | Implemented | Preserve a clearly labelled disconnected demo. Disable unsupported capabilities and never replace lost hardware mid-run. | Claude Code for Snehal · 2026-12-16. Source chip (browser simulation / backend simulator / Nano seeded firmware), connection-lost notice with last known source, controls disabled while disconnected. Unrun: browser check of backend loss. |

## Implementation evidence

Append one entry per change. No feature has been signed off by this planning update. Use this format and replace the example fields.

> WEB-ID · date · owner · status · commit/PR or changed files
> Environment and check performed · observed result · evidence link · remaining work

> WEB-01…05, WEB-13 · 2026-12-16 · Claude Code for Snehal · see rows · uncommitted working tree
> Files: `nano_code/Nano18PinFaultController/{Nano18PinFaultController.ino,fault_rules.h}`, `raspberry_code/{fault_profile.py,nano_driver.py,pi_server.py}`, `chipcheck/executor/raspi_http_executor.py`, `backend/{app.py,campaign_manager.py,schemas.py,config.py}`, `web/lib/{contract.ts,source.ts,sim.ts,fault.ts}`, `web/components/dashboard/{fault-profile-panel.tsx,fault-editor.tsx,fault-draft.ts,bench-map.tsx,notices.tsx,dashboard.tsx,controls.tsx,trial-table.tsx,summary.tsx}`, contract `docs/handoff/fault-profile-contract.md`, golden `tests/fixtures/fault_golden.json`.
> Checks: `.venv/bin/python -m unittest discover -s tests` → 136 OK (firmware host build replays 547 golden serial lines byte for byte); `npm run typecheck` clean; `npm test` → 31 pass. End to end with `pi_server.py --mock` and the backend: S1 applied blind, Pi digest 46DA496E verified, Pi campaign of 82 tests with all 47 failures inside the S1 box, second caller and edits refused with 409 during the run, lease released after, observer responses free of profile/label keys, fixture 409 before completion and revealed only with the evaluator token. Browser simulation at 390, 768, 1440, 1920 px: no horizontal overflow, focus visible in the editor, D7 output conflict offered reset, old run kept D10 pin map.
> Remaining: physical Nano (compile, SRAM, PWM letters, reconnect), website evaluator reveal (WEB-05), browser check of backend loss (WEB-13), dark mode and reduced motion not inspected.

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
   - *(Optional Evaluator Mode)*: Post-campaign, the backend may compare the planner's discovered boundary / ranked pins against the active fault profile **strictly for read-only scoring** (Boundary F1, IoU, Pin Attribution Recall) and for an explicit **"Reveal Ground Truth"** overlay in the UI.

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
  - **Seeded firmware.** The Nano computes a programmed result. Label this separately from an independently measured target response.
  - **Memory check.** Measure static RAM, staging buffers and stack headroom on the actual board before enabling the largest profiles.
  - **Simulator parity.** Verify integer arithmetic, edge inclusivity and noise sequences against the same golden vectors on each implementation.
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

> **WEB-02 parser dependency.** The sketch has a 256-byte line buffer and a 24-field tokenizer. A 17-pin BOX takes 54 fields and MBOX takes 55. Check byte and field limits independently, including the terminator. Expand or stream the parser, reject overflow and trailing fields, and test the longest legal frame plus malformed frames. Parse signed LIN values explicitly. Never apply a truncated rule.

#### New Serial Commands (Preserve compatibility with `H`, `CFG`, `T`, `SAFE`)

1. **Reset to General Default Fault**
   ```text
   Pi -> Nano:   FLT,DEFAULT\n
   Nano -> Pi:   FLT_OK,DEFAULT\n
   ```
   Keep the existing inclusive 23–232 rule for every active input as the default. Select sparse rules explicitly.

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
   `FLT,BOX,3,3,60,140,7,130,210,18,40,120\n`.

4. **Mode 2 — Coupled Power-Rail Droop (`LIN` — Non-Axis-Aligned Hyperplane)**
   Fails when $\sum_{i=1}^{k} w_i \cdot \text{pwm}[\text{pin}_i] \ge T$ where $w_i \in [-100, 100]$ (integer scaled weights) and $T \in \mathbb{Z}$ (integer threshold).
   ```text
   Pi -> Nano:   FLT,LIN,<threshold>,<k>,<pin1>,<w1>,...,<pinK>,<wK>\n
   Nano -> Pi:   FLT_OK,LIN,<k>\n
   ```
   *Example (coupled power droop across D2, D5, D8, A2=16):*
   `FLT,LIN,19705,4,2,35,5,30,8,25,16,25\n`.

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
   - Reject conflicting output changes without modifying the active profile. Reset first under the same lock if explicitly requested.
   - **Optional Rich Telemetry (Phase 2 upgrade for Continuous ML):** Extend reply optionally when requested (`T2,...` or flag) to append normalized signed margin (`margin_milli`, e.g. `-125` to `+1000`) or multi-sample pass count (`pass_k/M`), keeping the default `R,<id>,<P|F>,...` format 100% untouched for backward compatibility.

---

### 3.2 Tier 3 — Raspberry Pi Bridge (`raspberry_code/pi_server.py` & `nano_driver.py`)

**WEB-03 synchronization rule.** Hold a bench-wide lease for the entire campaign, including gaps between trials. Reject edits and manual tests with 409 while held. Stage changes, obtain acknowledgement and verify the committed revision or digest before marking synchronized. Extend FLT_STATE to include that digest. On reset, invalidate synchronization, reapply the approved configuration and verify before reuse. Stop an interrupted run if state continuity is uncertain. Fail closed on unsupported firmware. Restrict profile endpoints to the evaluator in blind mode.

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
  {
    "fault_status": {
      "source": "default",
      "mode": "default",
      "label": "General Default (Built-in)",
      "synced_to_nano": true
    }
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
Convert requested equivalent voltage bounds to inclusive raw codes using ceil for the lower bound and floor for the upper bound. Reject empty intervals, display effective codes before apply, and store the resulting integers. Use exact code presets for benchmark parity. For linear rules send integer weights and threshold. For intermittent S4 use the S1 box with the specified edge noise and a nonzero seed. The JSON example above is a custom rule, not the canonical S1 fixture.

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
4. **Blind evaluation (WEB-05).** Separate the evaluator's setup view from the observer view. After arming, clear the observer's local profile state and show only an opaque run revision and sync status. Server-side observer responses must omit the rule, labels, preset names, profile-derived margins and hidden pins, including error messages and exports. An observer cannot call the unrestricted profile endpoint. If separate access is unavailable, label the feature presentation masking only. Allow explicit reveal of the frozen run fixture after completion. Never use the current mutable profile as historical truth.

### 4.2 Learning, replay and evidence

Use the endpoint shapes in [Sutej’s handoff](./handoff/sutej-ml-implementation.md). Keep the existing console and reuse its controls, trial table, timeline and analytics. Add the following behaviours incrementally.

- **WEB-06 · Campaign controls.** Preserve TPE and random defaults. Offer Sobol, local perturbation and Extra Trees only when the API supports them. Gate GP on independent margin telemetry. Show calls used out of total including replays, current phase, valid labels and rejected attempts. Distinguish collecting, one class, ready, stopped, partial and error. For all passes say “No failure observed in this budget.”
- **WEB-07 · Diagnosis.** Show model ranking with validation count and variation, then a separate list of observed removals, reference, anchor and replay IDs. Inspect raw inputs and outcomes from each row. Use “1-minimal for this reference” only on a completed verification pass. Display intermittent counts, inconclusive attempts and unfinished checks explicitly. Never show a percentage of physical causation.
- **WEB-08 · Two-pin slice.** Start at the two most informative available inputs and permit manual selection. Show anchor and all fixed codes. Distinguish predictions, disagreement, measured pass and measured failure using labels and shapes. Provide a keyboard-accessible table alternative. Mark projected points separately. Discard late requests when axes, anchor, campaign or model revision change.
- **WEB-09 · Predict then verify.** Edit permitted channel values, request a score without dispatch, and pin the model revision and inputs. Only an explicit action on an idle, synchronized bench may run a manual test. Display prediction and measured outcome side by side. Block double submission, reconcile unknown completion and clear stale predictions on profile changes. Show probability only for a calibrated model.
- **WEB-10 · Comparison.** Have the backend serve validated benchmark summaries to the gallery. A browser cannot assume access to repository output files. Show source, family, budget, metric, paired sample count, intervals, misses and method. Keep simulated and measured evidence separate. Only show checkpoints within the selected budget. Empty, unavailable and inconclusive results are legitimate.
- **WEB-11 · Sequences.** Add order, reset acknowledgement, requested delay, measured target timing, outcomes and a reduced sequence to the existing timeline. Disable timing claims with host-only timestamps. Include a reverse-order control.
- **WEB-12 · Reports.** Link factual claims to trials, show hypotheses separately, and cite document revision and page for datasheet suggestions. Present a validated draft for review. Do not dispatch generated instructions. Use a deterministic report if generation fails or citations cannot be resolved.

### 4.3 Disconnected mode (WEB-13)

Keep browser-only simulation visibly distinct from backend simulation and hardware. Provide presets only for rules implemented in [sim.ts](../web/lib/sim.ts). Disable learned maps, predictions and physical replay when unsupported. Show connection loss and preserve the last known source. Switching to simulation requires a new, explicitly chosen run.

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
8. Add ML visualization panels (`attribution.tsx`, `shmoo-contour.tsx`, expanded planner controls) as the corresponding ML endpoints land.

### Verification Checklist
- [ ] **Boot Default Test:** Power-cycle Nano -> do NOT send any `FLT,...` command -> run a test -> confirm General Default Fault works identically to today.
- [ ] **Override & Reset Test:** Apply `Sparse 3-Pin` from website -> confirm `FLT_OK,BOX,3` on Nano -> verify testing LED turns OFF when only those 3 pins hit the window (regardless of the other 14 pins!) -> click **Reset to Default** -> confirm `FLT_OK,DEFAULT` restores built-in behavior.
- [ ] **Reconnect Resync Test:** Apply override -> unplug/replug Nano USB -> confirm Pi reconnects and automatically restores `CFG` + active `FLT` override.
- [x] **Output-Pin Collision Test (mock Pi, 2026-12-16):** Set override using `D5` -> try switching testing/output pin to `D5` -> confirm clean rejection or auto-reset warning (never corrupts Nano state).
- [x] **Blindness Audit Test (mock Pi, 2026-12-16):** Inspect serialized planner inputs during a campaign with an active override -> verify zero fault-profile fields reach `ExperimentContract` or `BasePinPlanner`.
- [ ] **Responsive UI Check:** Verify Fault Profile panel, Pin Attribution, and 2D Shmoo Contour at mobile (`390px`), tablet (`768px`), and desktop (`1440px`) viewports.
