# Final quality report

| Check | Outcome |
|---|---|
| Journal layout | Official IEEE Access pdfLaTeX class and its fonts. Template archive and SHA-256 are specified in scripts/fetch_template.py. |
| Builds | Both entry points completed pdfLaTeX, BibTeX and two further pdfLaTeX passes. Each PDF has ten pages. |
| Shared content | Both variants load paper.tex, the same section and table sources, figures and bibliography. The sole conditional selects the author block. Each resolves nine figure labels, eleven table labels and thirty distinct bibliography entries. |
| Author handling | Authored output displays six editable author slots. Anonymous output displays Anonymous. Both have an empty PDF author metadata field. |
| Visual inspection | All twenty final manuscript pages were rendered and inspected. Figures, table rules, two-column text and references appeared within the page. The final page has an unused right column in both versions. The class prints a DOI label without a value and placeholders for the unassigned volume. |
| Diagnostics | No unresolved reference or citation appeared in the final build. TeX emitted overfull box diagnostics at the title and output routine. No corresponding text clipping was visible on the rendered pages. |
| Numerical audit | scripts/verify_results.py checked all campaign keys, call accounting, centered boundary bounds, placement dimensions and control outcomes. |
| Academic editing | The academic-humanizer audit was run over the main method and evaluation text. The revision specified who knew the planted endpoints, removed an unsupported intensifier, and limited the archived case to what the capture can establish. The PDF review skill informed the rendering pass. |
| Source review | The citation ledger identifies all thirty sources, including metadata checks against Crossref and PMLR for the expanded review. The manuscript includes paired cost differences, prefix counts, an analytical budget table and a worked trace. |

**Readiness.** Suitable for author review and reproducible software evaluation. Before submission, confirm the six contributors and author declarations, investigate the two trajectory assertions, and decide whether to collect independent physical readback. A claim about physical fault detection requires such evidence. A stronger claim about planner performance requires a larger, independently selected set of fault geometries and seeds. No new physical result is claimed.
