# Two-minute demonstration

1. **0:00–0:20** Open Labs and choose **Run demonstration**. Explain that a simulator returns a single verdict for each 17-input configuration. Three pins vary and fourteen stay fixed.
2. **0:20–0:55** Rotate the 3D view. Point out green passes, red failures, the latest test, and the red prediction surface. Explain that later tests target uncertain and underexplored areas.
3. **0:55–1:20** Reveal the independent simulator truth. Move a shmoo slider to show how the predicted fault cross-section changes with the third pin.
4. **1:20–2:00** Run the comparison and explain the held-out metrics. Use **Load cached demonstration** if time is short.

## Likely questions

- **Does the planner see the fault equation?** It proposes configurations from prior coordinates and verdicts. The equation belongs to the synthetic DUT and is queried separately for evaluation.
- **Is the boundary exact?** It is a thresholded model estimate at finite grid resolution. A region with few or no observations can be missed.
- **Is adaptive always better?** The benchmark reports observed results under identical budgets. The answer depends on the fault and seed.
- **What does hardware replay prove?** It reconstructs a slice from recorded bench verdicts. A seeded Nano campaign demonstrates the arrangement. A separate DUT and independent readout are required for a semiconductor defect claim.
- **Why is live testing disabled?** The current backend does not grant exclusive ownership across a manual test sequence.
