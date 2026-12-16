# ChipCheck Arduino Nano Firmware (18-Pin: 17 Inputs + 1 Selectable Testing Pin)

Option A fault controller sketch for an Arduino Nano (Nano 33 IoT / Nano 33 BLE recommended for full 18-pin digital/PWM output support across `D2..D13` and `A2..A7`) connected to the Raspberry Pi over USB serial at `115200` baud.

## Pin Pool (18 Pins Total)
- **Included:** `D2`–`D13` (`2..13`) and `A2`–`A7` (`16..21`)
- **Excluded:** `D0`/`D1` (USB serial UART) and `A0`/`A1` (`14`/`15`)
- **Selectable output:** Any 1 of the 18 pins can be chosen in the UI as the testing/output pin (default `D10`); the remaining 17 automatically act as inputs via `CFG,<n>,<in1..inN>,<out_pin>`.

## Flashing
1. Open [Nano18PinFaultController.ino](Nano18PinFaultController/Nano18PinFaultController.ino) in Arduino IDE (`Nano18PinFaultController/` folder name matches the `.ino` filename).
2. The default output pin (`10`) and default fault window (`DEFAULT_OUTPUT`, `DEFAULT_LOW_CODE` / `DEFAULT_HIGH_CODE` = `23..232`, ~0.3–3.0 V equivalent) now live in [fault_rules.h](Nano18PinFaultController/fault_rules.h), which must stay next to the `.ino` (the Arduino IDE compiles it automatically). The default window is what `FLT,DEFAULT` selects, and the Nano boots into it. Note that [raspberry_code/bench_config.json](../raspberry_code/bench_config.json) and the UI output selector reconfigure pins dynamically at runtime over USB serial without reflashing.
3. Select your Arduino Nano board and port, click **Upload**, and close Arduino IDE's Serial Monitor before starting `raspberry_code/raspberry_script.sh`.

## Fault profiles (firmware `NANO_18PIN_V2`)
`H` answers `READY,NANO_18PIN_V2`. The sketch can replace the fixed 23..232 rule with a rule sent over serial (full spec: [fault-profile-contract.md](../docs/handoff/fault-profile-contract.md)). Pins on the wire are GPIO numbers; codes are 0..255. Every boot starts in `DEFAULT`; nothing is stored in EEPROM.

| Pi -> Nano | Nano -> Pi |
|---|---|
| `FLT,DEFAULT` / `FLT,NONE` | `FLT_OK,DEFAULT` / `FLT_OK,NONE` |
| `FLT,BOX,<k>,<pin>,<lo>,<hi>,...` fail when every listed pin is in range | `FLT_OK,BOX,<k>` |
| `FLT,LIN,<threshold>,<k>,<pin>,<w>,...` fail when `sum(w*code) >= threshold` | `FLT_OK,LIN,<k>` |
| `FLT,MBOX,<0\|1>,<k>,<pin>,<lo>,<hi>,...` stage one box, then `FLT,MCOMMIT,2` | `FLT_OK,MBOX,<i>,<k>` / `FLT_OK,MCOMMIT,2` |
| `FLT,NOISE,<edge_band>,<flip_pct>,<seed>` (only after `FLT,BOX`) | `FLT_OK,NOISE,<edge_band>,<flip_pct>` |
| `FLT,GET` | `FLT_STATE,<MODE>,<clauses>,<flip_pct>,<FNV-1a digest>` |
| `CAP` | `CAP,<board>,D2:P,...,A7:P` (`P` PWM, `D` digital only, `X` cannot drive) |

Errors: `ERR,BAD_FLT`, `ERR,BAD_FLT_PIN`, `ERR,BAD_FLT_RANGE`; `CFG` may now answer `ERR,FLT_PIN_CONFLICT` if it would remove a pin the active rule uses. A rejected command never changes the active rule. Lines with more than 56 fields answer `ERR,FORMAT`; a line longer than 255 bytes answers `ERR,TOO_LONG` once and is discarded to the next newline.

All rule logic is in `fault_rules.h` (plain C++, no Arduino calls). The host test compiles the real `.ino` against a small shim and replays the golden sessions:

```bash
.venv/bin/python -m unittest tests.test_firmware_host -v
```
