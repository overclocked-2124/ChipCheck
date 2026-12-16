# ChipCheck Atlas

Atlas is a standalone diagnostic workstation for a synthetic classic Arduino Nano reference and read-only ChipCheck campaign analysis. It runs locally on port 8502.

## Launch

From the repository root on Windows:

```powershell
.\chipcheck_atlas\setup.bat
.\chipcheck_atlas\run.bat
```

Open http://127.0.0.1:8502. Setup installs dependencies in Atlas's own virtual environment. The browser receives static HTML, CSS and JavaScript from FastAPI. The production application needs no frontend bundler, external assets or service.

## Data sources

- **Fault injection laboratory.** Select a scenario and seed, then load it. The known class drives the generator. Inference receives only the visible trial vectors, verdicts and simulated instrument observations.
- **Live ChipCheck.** Refresh the connection, select a campaign and choose **Watch campaign**. Atlas reads health, live status, campaign catalog, metadata and results. Results are polled using the experiment ID cursor. Scrubbing freezes the displayed evidence prefix while new records arrive.
- **Campaign replay.** Select and load a finished campaign. Use play, speed, step or the timeline. Only completed PASS and DUT_FAILURE records enter analysis.

The backend URL defaults to http://127.0.0.1:8000. All requests to ChipCheck use GET. A Pi link may point to the mock bridge. Campaign configuration levels are reported in V equivalent; their real electrical amplitude is unknown.

## Inference

The Bayesian model compares simulated signatures through explicit Bernoulli likelihoods for out-of-tolerance instrument checks. Each check aggregates deduplicated commanded vectors. A weighted geometric average caps the contribution of GPIO and PWM evidence families. The posterior uses log-sum-exp normalization. These are tempered scores conditioned on the synthetic likelihood model. Atlas exposes the unknown prior; advanced callers can pass a full prior map into the diagnostic function.

Expected information gain is current entropy minus expected entropy after a future binary check. Unobserved checks sort first. Live and ambiguous cases show suggested missing observations while suppressing numerical posterior and entropy displays.

Extra Trees predicts the recorded verdict. Held-out balanced accuracy uses grouped splits to keep repeated vectors together. Local model sensitivity and pair interactions compare predictions at controlled command changes. A crossing marks a model threshold at the displayed reference vector. Counterfactual distance flags poor sample support. Tree disagreement describes variation between ensemble members. These quantities do not localize defects.

## Structure

- `architecture.json` stores the conceptual blocks, registers, edges, TQFP pins and Arduino aliases.
- `simulator.py` generates nine seeded observations streams.
- `diagnosis.py` ranks synthetic signatures and proposes checks.
- `analysis_model.py` analyzes command-level prediction and repeatability.
- `integration.py` reads existing ChipCheck APIs.
- `static/` renders the interactive SVG map, Canvas package projection and instrumentation timeline.
- `validation.json` contains the seeded synthetic benchmark.

Run checks from this directory with `.venv\Scripts\python.exe -m unittest -v` and `node --check static/atlas.js`. Regenerate the benchmark with `.venv\Scripts\python.exe validate.py`. See [DEMO_GUIDE.md](DEMO_GUIDE.md), [LIMITATIONS.md](LIMITATIONS.md) and [SOURCES.md](SOURCES.md).
