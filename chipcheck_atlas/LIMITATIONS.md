# Limitations

- The repository firmware is portable across Nano variants and its documentation recommends Nano 33 IoT or BLE for full coverage. The connected board model is unavailable through ChipCheck telemetry. The ATmega328P architecture applies to the classic Nano reference only.
- The seeded firmware computes verdicts from command codes. Bench timing and channel status fields do not independently establish PWM duty, ADC conversion, GPIO readback, electrical bridging, or physical silicon damage.
- Bayesian probabilities are model-dependent synthetic scores. A test outcome can be compatible with multiple causes. Family weighting and exact duplicate removal reduce repeated evidence inflation, but do not estimate arbitrary dependence.
- The simulation benchmark uses held-out seeds of the same scripted fault families. Poor calibration or abstention remains possible; the benchmark does not estimate physical diagnosis performance.
- Local sensitivity, interactions and thresholds describe model counterfactuals and can extrapolate. SHAP is omitted. The package projection uses Canvas depth sorting, so surfaces can overlap imperfectly at some angles.
- Atlas consumes the original backend's in-memory campaigns. It models the latest 6,000 observations of a selected prefix. Physical Pi and Nano connectivity requires verification on the actual bench.
