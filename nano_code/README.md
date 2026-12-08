# ChipCheck Arduino Nano Firmware (18-Pin: 17 Inputs + 1 Selectable Testing Pin)

Option A fault controller sketch for an Arduino Nano (Nano 33 IoT / Nano 33 BLE recommended for full 18-pin digital/PWM output support across `D2..D13` and `A2..A7`) connected to the Raspberry Pi over USB serial at `115200` baud.

## Pin Pool (18 Pins Total)
- **Included:** `D2`–`D13` (`2..13`) and `A2`–`A7` (`16..21`)
- **Excluded:** `D0`/`D1` (USB serial UART) and `A0`/`A1` (`14`/`15`)
- **Selectable output:** Any 1 of the 18 pins can be chosen in the UI as the testing/output pin (default `D10`); the remaining 17 automatically act as inputs via `CFG,<n>,<in1..inN>,<out_pin>`.

## Flashing
1. Open [Nano18PinFaultController.ino](Nano18PinFaultController/Nano18PinFaultController.ino) in Arduino IDE (`Nano18PinFaultController/` folder name matches the `.ino` filename).
2. In the **MODIFIER SECTION** at the top, adjust `DEFAULT_OUTPUT_PIN` (`10`) or `FAULT_LOW_CODE` / `FAULT_HIGH_CODE` (`23..232`, ~0.3–3.0 V equivalent) if needed. Note that [raspberry_code/bench_config.json](../raspberry_code/bench_config.json) and the UI output selector reconfigure pins dynamically at runtime over USB serial without reflashing.
3. Select your Arduino Nano board and port, click **Upload**, and close Arduino IDE's Serial Monitor before starting `raspberry_code/raspberry_script.sh`.
