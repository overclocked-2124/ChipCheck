# Variable pin-count Nano demo (4–20 inputs)

This demo targets a 3.3 V Nano (Nano 33 IoT or Nano 33 BLE). You choose a
dimension from 4 to 20 with `--pins`. The built-in fault is fixed at
0.3–3.0 V-equivalent on **every** input. A failure is injected when all chosen
inputs are within that interval simultaneously. The host runs TPE sequentially
and localizes the edges after finding a failure.

## Required hardware for 4–20 PWM outputs

The Nano cannot independently output 20 PWM channels. Use **two PCA9685
16-channel PWM driver boards**. This sketch drives PCA channels 0–19 over I²C;
the second board must be set to address `0x41` (solder its A0 address jumper).
Install the Adafruit PWM Servo Driver library in Arduino IDE's Library Manager.

Use three-wire LED connections on each channel. On the PCA9685 driver board,
connect each channel's PWM output through its own **330–470 Ω resistor** to an
LED long leg; connect each LED short leg to the driver's GND. Connect LED 1–16
to PCA board A channels 0–15, then LED 17–20 to board B channels 0–3. The
remaining channels can be unused. Use a suitable regulated 3.3 V supply for
the PCA logic/output supply as appropriate for the exact breakout, and connect
grounds together. Follow the breakout's VCC/V+ labels and current limits; do
not assume V+ is the logic supply.

Nano connections:

| Nano 33 pin | Connect to |
|---|---|
| `3V3` | PCA9685 A `VCC` and PCA9685 B `VCC` (logic supply) |
| `GND` | both PCA `GND` pins and buzzer module `GND` |
| `A4 / SDA` | both PCA `SDA` pins |
| `A5 / SCL` | both PCA `SCL` pins |
| `D9` | buzzer module `SIG`/`IN` |
| `3V3` | buzzer module `VCC` only if rated for 3.3 V |

Use a buzzer module with onboard driver, separate signal input, and 3.3 V logic
compatibility. If it is active-low, set `BUZZER_ACTIVE_HIGH` to `false` in the
sketch. PWM is a 0–3.3 V pulse train with a 0–3.3 V average-equivalent setting,
not a steady analog voltage. The fault is software-injected, not sensed from
real circuit behavior.

Do not use the 3.3 Ω, 19 Ω, 20 Ω, 25 Ω, 45 kΩ, or 390 kΩ resistors for these
LED channels. Get a separate 330–470 Ω resistor for each LED. The existing
100 kΩ resistor would make ordinary LEDs very dim.

## Upload firmware

1. In Arduino IDE, install the board package for your exact Nano 33 model.
2. In Library Manager, install **Adafruit PWM Servo Driver Library**.
3. Open `hardware/ArduinoNanoFaultDemo/ArduinoNanoFaultDemo.ino`.
4. Select **Nano 33 IoT** or **Nano 33 BLE** matching the board, then select
   its port and upload.
5. Close the Serial Monitor before starting the host script.

## Run the host search

From PowerShell in the `ChipCheck` folder:

```powershell
python -m pip install optuna
```

To check the algorithm without the Nano, run the simulator first:

```powershell
python hardware/arduino_nano_fault_demo.py --simulate --pins 4 --trials 1000 --seed 42
```

It applies the same fault rule as the Nano firmware, prints every simulated
test, and runs without physical delays. Its test count is algorithm steps, not
hardware execution time.

To benchmark five repeatable seeds for every supported size (4–20), run:

```powershell
python hardware/run_nano_simulation_benchmark.py --repeats 5 --first-seed 42 --budget 1000
```

This writes per-campaign CSV data and a Markdown summary report in `hardware/`.

For a connected Nano, run:

```powershell
python -m pip install pyserial
python hardware/arduino_nano_fault_demo.py --port COM4 --pins 4 --trials 1000 --seed 42
```

Replace `COM4` with the port shown in Device Manager/Arduino IDE. Choose any
pin count from 4 through 20, for example `--pins 8` or `--pins 20`. There are
no per-pin fault flags: every input uses the fixed 0.3–3.0 V-equivalent window.
Use `--no-localize` if you only want discovery without edge probes.

Each test prints all requested input values and the returned pass/fail. The
buzzer double-beeps for pass; the built-in LED flashes and stays on for a
failure. The discovery limit applies to TPE tests; range localization adds
boundary tests after a failure is found.
