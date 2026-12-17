# Active Learning for Sparse Fault Patterns in Embedded Pin Testing

[Authored PDF](output/manuscript_authored.pdf) · [Anonymous PDF](output/manuscript_anonymous.pdf) · [Quality report](research_audit/final_quality_report.md) · [Evidence matrix](research_audit/claims_evidence_matrix.md)

Both PDFs use the same scientific text, four figures, nine tables and thirty-seven references. The manuscript is based on the active ML pipeline and benchmark on branch `sumukha-vf-ml` (commit c6cd0ba); the earlier deterministic box campaign is kept as a baseline section. The PDFs in output/ named `*_preview.pdf` were built with Tectonic and a patched copy of the template (see Compile). The older `manuscript_authored.pdf` and `manuscript_anonymous.pdf` show the previous version of the paper until you rebuild them with pdfLaTeX. Edit the six names, affiliation fields and corresponding author in authors.tex. ORCID, membership and biography fields are marked there for the authors. Before submission, the authors must confirm authorship, affiliations, disclosures, acknowledgments, funding, data-sharing terms and any required biographies.

## Compile

From this directory, run the following with pdfLaTeX and BibTeX on PATH. The reviewed IEEE Access template dependencies are available in this working copy. A fresh Git checkout can restore the exact files using the first command. The fetcher verifies the archive digest. Publisher fonts and template resources are excluded from version control.

```powershell
python scripts/fetch_template.py
./scripts/build.ps1
```

For Overleaf, upload the contents of this directory after restoring the template, select pdfLaTeX and set the main document to main_authored.tex or main_anonymous.tex. Keep the generated figure PDFs and the sections directory. A manual local build uses pdflatex, bibtex and two further pdflatex passes on the same entry point. The PowerShell build copies both final PDFs to output/. Review the [IEEE Access author resources](https://ieeeaccess.ieee.org/guide-for-authors/submission-guidelines/) before submission.

## Reproduce the ML benchmark tables and figures

The raw benchmark output from commit c6cd0ba is copied under data/ml (per-run CSV, manifest, summary, convergence curves). The scripts below do not rerun the simulator. They need NumPy, Matplotlib (3.11.2 was used) and the Graphviz `dot` binary with cairo PDF output (version 14.1.2 was used), plus a Times-metric serif font such as Liberation Serif. To regenerate the 1,440 runs, check out that commit of the application and run `python scripts/benchmark_planners.py`.

```powershell
python scripts/ml_exhibits.py
python scripts/draw_ml_figures.py
python scripts/verify_ml_results.py
```

`ml_exhibits.py` writes the five ML tables in sections/ and data/ml/derived_facts.json. `draw_ml_figures.py` writes the two flowcharts (Graphviz for the methodology chart, Matplotlib for the campaign-runner chart) and the two bar charts (Matplotlib, with 95% bootstrap and Wilson error bars) to figures/ as vector PDFs. `verify_ml_results.py` checks every statistic quoted in the text against the CSV.

## Reproduce the earlier box campaign

Use this folder as your working directory inside the application checkout at acfdf172277b0685a1b8b342901ea3d70d5ad1cd. The evaluation imports both the application and its test fixtures. Python 3.12.5 and Optuna 5.1.0 were used. Install the application requirements and plotting dependency in a virtual environment. These commands regenerate the campaign CSVs, controls, tables and figure PDFs.

```powershell
python -m pip install -r ../requirements.txt optuna==5.1.0 matplotlib==3.10.8
python scripts/evaluate.py
python scripts/translation.py
python scripts/controls.py
python scripts/paired.py
python scripts/exhibits.py
python scripts/budget_analysis.py
python figures/draw_diagrams.py
python scripts/verify_results.py
```

To run the application tests, change to the parent directory and run `python -m unittest discover -s tests -v`. The two observed discrepancies are recorded in [the experimental audit](research_audit/experimental_audit.md). The simulation scripts require no hardware. The historical bridge case has a transcribed data file and a repository screenshot, and does not regenerate a physical run.

## Package map

| Path | Contents |
|---|---|
| main_authored.tex, main_anonymous.tex, paper.tex | Journal entry points, shared abstract and manuscript structure |
| data/ml/ | Benchmark CSV, manifest, summary and curves from sumukha-vf-ml (c6cd0ba) |
| authors.tex | Six editable author slots |
| sections/ | Research text and editable table sources |
| figures/, scripts/ | Vector figures and original generation code |
| references.bib | Citation records |
| data/ | Campaign summaries, controls, historical case transcription, test-suite summary |
| research_audit/ | Repository investigation, objective, contribution analysis, literature and citation review, experiment verification, evidence matrix, internal review and final QA |
| output/ | Both compiled manuscripts |

The archived case used four inputs. The current firmware accepts seventeen input commands under its default configuration. Neither case provides independent electrical readback for this study.
