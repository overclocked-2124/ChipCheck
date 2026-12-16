# Fault profile contract v1 (WEB-01 to WEB-05, WEB-13)

This is the frozen interface between the Nano sketch, the Pi bridge, the laptop backend and the website. It refines sections 3.1 to 3.3 of [website-suggestions.md](../website-suggestions.md). Where they differ, this file wins. Every layer stores **integer drive codes 0–255**. Voltages appear only as a display conversion (`code × 3.3 / 255`). The editor converts a typed voltage to codes with ceil for a lower bound and floor for an upper bound, and rejects an empty interval.

## 1. Profile object (JSON, used by Pi, backend and web)

```json
{
  "mode": "default | sparse_box | linear_droop | disjoint_dual | intermittent | no_fault",
  "label": "free text, max 80 chars",
  "boxes": [[{"pin": "D3", "lo": 60, "hi": 140}]],
  "linear": {"threshold": 19705, "terms": [{"pin": "D2", "weight": 35}]},
  "noise": {"edge_band": 12, "flip_pct": 20, "seed": 42}
}
```

| mode | boxes | linear | noise | Fails when |
|---|---|---|---|---|
| `default` | `[]` | null | null | every active input code in 23..232 inclusive |
| `no_fault` | `[]` | null | null | never |
| `sparse_box` | exactly 1 box, 1..17 pins | null | null | every listed pin has `lo ≤ code ≤ hi` |
| `disjoint_dual` | exactly 2 boxes, each 1..17 pins | null | null | box 0 matches OR box 1 matches |
| `linear_droop` | `[]` | 1..17 terms | null | `Σ weight × code ≥ threshold` |
| `intermittent` | exactly 1 box | null | required | box rule, then noise flip (section 3) |

Validation (reject with 422 at backend, 400 at Pi, `ERR,...` at Nano): pins must be current **input** pins (never the output pin), no pin twice within one box or within `linear.terms`, `0 ≤ lo ≤ hi ≤ 255`, `-100 ≤ weight ≤ 100`, weight not 0, `threshold` in int32, `0 ≤ edge_band ≤ 255`, `0 ≤ flip_pct ≤ 100`, `1 ≤ seed ≤ 4294967295`. Unused fields must be empty/null.

## 2. Serial protocol additions (Nano sketch, `NanoSerialDriver`, `MockNanoDriver`)

Pins on the wire are GPIO numbers (D2..D13 → 2..13, A2..A7 → 16..21). All existing commands (`H`, `CFG`, `T`, `SAFE`) and the `R,...` reply stay byte-identical.

| Pi → Nano | Nano → Pi (success) |
|---|---|
| `FLT,DEFAULT` | `FLT_OK,DEFAULT` |
| `FLT,NONE` | `FLT_OK,NONE` |
| `FLT,BOX,<k>,<pin>,<lo>,<hi>,...` | `FLT_OK,BOX,<k>` |
| `FLT,LIN,<threshold>,<k>,<pin>,<w>,...` (threshold and weights signed decimal) | `FLT_OK,LIN,<k>` |
| `FLT,MBOX,<i>,<k>,<pin>,<lo>,<hi>,...` with i ∈ {0,1}, stages only | `FLT_OK,MBOX,<i>,<k>` |
| `FLT,MCOMMIT,2` (both staged boxes must exist) | `FLT_OK,MCOMMIT,2` |
| `FLT,NOISE,<edge_band>,<flip_pct>,<seed>` (only when the committed rule is BOX) | `FLT_OK,NOISE,<edge_band>,<flip_pct>` |
| `FLT,GET` | `FLT_STATE,<MODE>,<clauses>,<flip_pct>,<digest>` |
| `CAP` | `CAP,<board>,<pin>:<P\|D\|X>,...` for all 18 pool pins |

- `<MODE>` ∈ `DEFAULT, NONE, BOX, MBOX, LIN`. `<clauses>` is 0 for DEFAULT/NONE, k for BOX/LIN, 2 for MBOX. `<flip_pct>` is 0 without noise. `<digest>` is 8 uppercase hex digits (section 4).
- Errors: `ERR,BAD_FLT` (format, count, mode misuse), `ERR,BAD_FLT_PIN` (not an active input, output pin, duplicate), `ERR,BAD_FLT_RANGE` (lo>hi, value>255, weight out of range or 0, noise out of range, seed 0). A rejected command never changes the committed rule. `BOX`, `LIN`, `DEFAULT`, `NONE` and `MCOMMIT` each replace the committed rule and clear noise and any staged MBOX clauses.
- `CFG` that would make any pin referenced by the committed rule the output pin or a non-input replies `ERR,FLT_PIN_CONFLICT` and changes nothing.
- The parser must accept the longest legal frame (`FLT,BOX,17,...` = 54 fields, `FLT,MBOX,1,17,...` = 55 fields) and reject more fields than the command allows. Line buffer stays ≥ 256 bytes; overflow still answers `ERR,TOO_LONG` and applies nothing.
- `CAP` board token: `NANO_CLASSIC` (`ARDUINO_AVR_NANO`), `NANO_33_IOT`, `NANO_33_BLE`, `NANO_EVERY`, else `UNKNOWN`. Per pin `P` = PWM capable (`digitalPinHasPWM`), `D` = digital output only (sketch drives HIGH when code ≥ 128), `X` = cannot drive (A6/A7 on classic Nano). Mock answers board `MOCK` with every pin `P`.
- Boot and reset always start in `DEFAULT`. Nothing persists in EEPROM.
- `H` now answers `READY,NANO_18PIN_V2`. The serial driver refuses fault-profile commands (fails closed) when the handshake reports any other firmware id, but keeps running plain tests against V1.
- Split fields on `,` without collapsing empty fields (do not use `strtok`). An empty field is `ERR,BAD_FLT` in a FLT command and `ERR,FORMAT` otherwise. More than 56 fields is `ERR,FORMAT`.
- Check order inside FLT: field count and non-numeric tokens → `BAD_FLT`; then pins → `BAD_FLT_PIN`; then ranges → `BAD_FLT_RANGE`. Unsigned tokens are 1..10 decimal digits; signed tokens allow one leading `-`.
- **Reference:** [`raspberry_code/fault_profile.py`](../../raspberry_code/fault_profile.py) (`FirmwareModel`, `FaultEvaluator`, `FaultProfile`) is executable truth. [`tests/fixtures/fault_golden.json`](../../tests/fixtures/fault_golden.json) is generated from it by `tests/fixtures/make_fault_golden.py`. Every implementation must reproduce that file exactly.

## 3. Evaluation (identical integer math in C, Python mock and `web/lib/sim.ts`)

- Box margin: `m_i = min(code_i − lo_i, hi_i − code_i)` (negative outside). `margin = min_i m_i`. Box matches iff `margin ≥ 0`.
- Noise (intermittent only): `near = abs(margin) ≤ edge_band`. Only when near, advance xorshift32 once: `x ^= x << 13; x ^= x >> 17; x ^= x << 5` (all mod 2^32); flip the verdict iff `x % 100 < flip_pct`. State is reset to `seed` whenever `FLT,NOISE` is accepted. Far vectors do not advance the state.
- Linear: `s = Σ weight_i × code_i` in int32; fails iff `s ≥ threshold`.
- The verdict drives the output LED and the `R,...` reply exactly as today (fail → LED off, `F`).

## 4. Digest (FNV-1a 32-bit)

Bytes, in order: mode code (`DEFAULT`=0, `NONE`=1, `BOX`=2, `MBOX`=3, `LIN`=4); then
- BOX: `k`, then `pin, lo, hi` per term in sent order;
- MBOX: `2`, then per box `k` and its triples;
- LIN: threshold as 4 bytes little-endian two's complement, `k`, then `pin, weight` (weight as one two's-complement byte);
- then, if noise is active: `0x4E, edge_band, flip_pct`, seed as 4 bytes little-endian.

`h = 0x811C9DC5; for b: h ^= b; h = (h * 0x01000193) mod 2^32`. Printed as `%08X`. DEFAULT digest = FNV of the single byte 0.

## 5. Pi bridge (`raspberry_code/pi_server.py`, port 8001)

- `GET /api/fault-profile` → `{"source": "default|override", "profile": <Profile>, "digest": "...", "synced": bool, "error": str|null}`.
- `POST /api/fault-profile` body `<Profile>` → same shape. Sends the FLT command(s), then `FLT,GET`; `synced` only when the returned digest equals the locally computed one. 409 while a lease is held by a campaign other than the caller's or a test is running; 400 on validation; 502 when the Nano rejects or times out; 503 when disconnected.
- `DELETE /api/fault-profile` → `FLT,DEFAULT`, same shape.
- `POST /api/lease {"holder": "<campaign_id>", "ttl_s": 30}` acquires or renews; `DELETE /api/lease?holder=...` releases. While held, `POST /api/config`, `/api/fault-profile` and `/api/tests` with a different `campaign_id` answer 409. The caller's id is read from a `campaign_id` body field, the `?campaign_id=` query or the `X-Campaign-Id` header. The lease expires if not renewed within ttl. Every `POST /api/tests` from the holder renews it.
- `GET /api/results` gains `"fault_status": {"source", "mode", "label", "digest", "synced"}`, `"lease": {"holder", "expires_in_s"} | null` and `"capabilities": {"board", "pins": {"D2": "P", ...}} | null` (from `CAP` at connect).
- Reconnect: after `H` and `CFG`, `NanoSerialDriver.connect()` re-sends the desired profile and verifies the digest. If verification fails, `synced` is false and `POST /api/tests` answers 409 `fault profile not synchronized` until a successful re-apply or reset.

## 6. Laptop backend (`backend/`, port 8000)

- `GET /api/bench/fault-profile` → `{"source", "profile", "revision", "digest", "sync": "acknowledged|pending|failed|not_applicable", "sync_error", "locked", "blind"}`. `revision` increments on every accepted change. `sync` is `not_applicable` when no Pi is reachable and only the simulator will use it; `pending` when stored but not yet confirmed on the Pi; `failed` after a Pi rejection.
- `POST /api/bench/fault-profile` body `{"profile": <Profile>, "blind": bool}` and `DELETE /api/bench/fault-profile`. 409 while a campaign is running or stopping (`locked: true`). 422 on validation using `{"detail": {"code", "message", "retryable"}}`.
- `POST /api/bench/config` gains optional `reset_conflicting_fault: bool`. Without it, an output pin used by the active profile answers 409 with message `Pin <X> is used by the active fault profile; reset or edit it first`. With it, the profile resets to default and the reply includes `"fault_reset_to_default": true`.
- `POST /api/manual-test` answers 409 while a campaign is running, and while `sync` is `pending` or `failed`.
- When blind mode is on and `CHIPCHECK_EVALUATOR_TOKEN` is set, `POST`/`DELETE /api/bench/fault-profile` and `POST /api/bench/config` with `reset_conflicting_fault` answer 403 `EVALUATOR_REQUIRED` unless the request carries the evaluator token.
- Campaign start: the backend snapshots `{profile, revision, digest}` into the campaign (server-side only), pushes it to the Pi in `mode="pi"` and refuses to start if the Pi digest does not match (409). In simulator mode `_LocalMockNanoExecutor` gets the same profile. The backend acquires the Pi lease for the whole campaign and releases it at the end.
- **Planner blindness:** the profile never enters `ExperimentContract`, `run_sutej2_search` arguments, campaign `to_dict()`, results, live state or logs.
- **Blind mode (WEB-05):** when `blind` is true, `GET /api/bench/fault-profile` and the campaign responses omit `profile` and `label` and return `source: "hidden"` plus revision, digest and sync, unless the request carries `X-Evaluator-Token` equal to the `CHIPCHECK_EVALUATOR_TOKEN` environment variable. With no token configured, the response includes `"blind_enforcement": "presentation_only"` so the UI can say masking is presentation only. `GET /api/campaigns/{id}/fixture` returns the frozen snapshot only after the campaign is completed, stopped or failed (409 before), and honours the evaluator token the same way.
- `GET /api/health` and `/api/live` pass through `capabilities` and `fault_status` (masked in blind mode).

## 7. Website (`web/`)

- `lib/contract.ts`: `FaultMode`, `FaultProfile`, `FaultState` matching section 6. `lib/fault.ts`: `evaluateFault(profile, codes, inputPins, noiseState)` implementing section 3 exactly (used by `lib/sim.ts`), `validateProfile`, presets and `OutputPinConflict`.
- `Source` gains `faultProfile(): Promise<FaultState>`, `setFaultProfile(profile, blind)`, `resetFaultProfile()`. The browser simulator implements all modes locally with `sync: "not_applicable"`.
- Presets (exact codes, benchmark parity with Sutej's S-fixtures):
  - Sparse 3-pin (S1): D3 60–140, D7 130–210, A4 40–120.
  - Coupled power droop (S2): threshold 19705, D2×35, D5×30, D8×25, A2×25.
  - Disjoint dual-mode (S3): box 0 D3 30–95 & D4 170–240; box 1 D3 175–240 & D4 25–95.
  - Intermittent edge (S4): S1 box, edge_band 12, flip_pct 20, seed 42.
  - No fault (S5) and General default (S0).
- A preset that references the current output pin is disabled with a reason.
- When blind mode is enforced by the backend, the fault panel disables its controls and says only the evaluator can change the profile.

## 8. Status and known gaps (2026-12-16)

Verified: golden parity in the C++ host build (547/547 session lines), Python mock, backend and website simulator; the backend and website against a mock Pi end to end (blind S1, 82-test campaign, lease, 409s, fixture reveal). Python `unittest` 136 OK; `web` typecheck clean and `npm test` 31 pass.

Not yet done, in priority order:

1. **Pi-side blind masking.** `GET /api/fault-profile` and `GET /api/results` (`fault_status.label`, `mode`) on the Pi bridge still return the rule unmasked. Until the backend tells the Pi a profile is blind and the Pi masks it, blind runs need the Pi started with `--token` and the bridge port kept off the observer's network.
2. **Nano reconnect.** `pi_server.py` connects to the Nano only at startup. `connect()` already re-applies and verifies the profile, but nothing calls it again after a USB drop, so automatic resync needs a reconnect loop.
3. **Hardware runs.** `arduino-cli compile`, boot default, the longest frame, reconnect, `CAP` letters and a reset during a run have not been tried on a physical Nano.
4. **Website evaluator view.** No way yet to enter the evaluator token in the website or reveal the fixture after a run.
5. Minor: after a backend restart the backend validates profiles against D10 until the output pin is set again; a Pi started with `--mock` shows as "Backend simulator"; the Pi holds its state lock during serial I/O when applying a profile.

Regenerate the golden file with `.venv/bin/python tests/fixtures/make_fault_golden.py` only when the contract changes on purpose, and update every layer in the same change.
