# ChipCheck Arduino Nano Firmware

Option A 5-LED fault controller sketch for the Arduino Nano connected to the Raspberry Pi over USB serial (`/dev/ttyUSB0` at `115200` baud).

## Flashing

1. Open [Nano5LedFaultController.ino](Nano5LedFaultController/Nano5LedFaultController.ino) in Arduino IDE (note: Arduino IDE requires the sketch folder name `Nano5LedFaultController/` to match the `.ino` filename).
2. In the **MODIFIER SECTION** at the top of [Nano5LedFaultController.ino](Nano5LedFaultController/Nano5LedFaultController.ino), you can change:
   - Default pins: `DEFAULT_INPUT_LED_1_PIN`..`DEFAULT_INPUT_LED_4_PIN` (`D3, D5, D6, D9`) and `DEFAULT_OUTPUT_LED_PIN` (`D10`) — note that [raspberry_code/bench_config.json](../raspberry_code/bench_config.json) also pushes pin assignments dynamically at startup via the `CFG` serial command without requiring reflashing.
   - Fault boxes: `FAULT_BOXES[]` (8-bit PWM ranges `0..255`).
3. Select your Arduino Nano board and port, then click **Upload**. Close Arduino IDE's Serial Monitor before starting `raspberry_code/pi_server.py`.
