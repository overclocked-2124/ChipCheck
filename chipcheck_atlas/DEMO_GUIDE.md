# Evaluation walkthrough

1. Open the laboratory and load **Timer 1 duty-cycle fault**, seed 42. Let evidence arrive. Switch the map to **Hypotheses**, select Timer 1 and compare D9 and D10 duty observations with the D5 control.
2. Switch to **Package** or **3D inspection**. Drag to rotate, scroll to zoom and double-click the 3D view to separate the die from the package. Select an output compare pin and inspect the documented relationship.
3. Load **D8–D9 signal bridge**. Scrub to the opposing-drive GPIO check, compare its measured levels and inspect the recommended follow-up.
4. Load **Ambiguous multi-input response**. The predictor can learn when verdicts flip, while the physical diagnosis remains unresolved. Reveal synthetic truth after showing the evidence.
5. For the bench integration, select **Live ChipCheck** or **Campaign replay** and use the existing backend URL. Present the difference between commanded values and independent instrument observations.

**Why use a probability model?** It ranks explicitly modeled explanations given instrument observations. The probabilities are conditional on synthetic signatures and their priors.

**Why does a block stay neutral?** The selected view has no applicable score for the block. Neutral is neither a pass nor evidence of a defect.

**Does the package map locate the fault physically?** It connects evidence to documented functions and package leads. The interactive geometry is a logical illustration.
