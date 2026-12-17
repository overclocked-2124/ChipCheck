# Repository investigation

The code baseline is acfdf172277b0685a1b8b342901ea3d70d5ad1cd. Paths below are relative to the repository containing nano_code.

| Evidence | What was taken from it |
|---|---|
| backend/algorithm.py | Integer proposals, binary score, startup trials, stopping rules, replay and coordinate probes. The paper evaluates this implementation. |
| backend/campaign_manager.py, backend/app.py, web/ | Orchestration and display. Budget counters on the dashboard exclude boundary probes. |
| contracts/nano_18pin.yaml, raspberry_code/bench_config.json | Configurable roles, nominal command scale, D10 default output and serial settings. |
| raspberry_code/pi_server.py, raspberry_code/nano_driver.py | Pi transport, result identifiers and mock/serial alternatives. A Pi-mode label alone cannot establish board identity. |
| nano_code/Nano18PinFaultController/Nano18PinFaultController.ino | The firmware checks whether each requested byte falls in [23,232]. Output status follows this predicate. A working flag cannot diagnose a disconnected LED. |
| tests/test_pi_and_backend.py | Synthetic executor, generated contracts and bridge integration assertions. Twenty-input experiments belong to this fixture. |
| chipcheck/executor/, contracts/esp32_timing.yaml, main.py | Separate executor and timing workflows. Their outcomes were excluded from the binary-label evaluation. |
| contracts/nano_5led.yaml, screenshots/tpe_nano_5led_v1_s41_7dbe4bb2/ | Historical four-input case with channel-specific windows. Never pooled with the current 17-input fixture. |
| docs/, README.md | Project intent and integration context. Implementation and retained measurements take precedence for research claims. |

The checkout mixes planning documents, executable tests and a dashboard that can depict either physical or simulated execution. The study therefore distinguishes a programmed fault, a reported device state and a physically observed response.
