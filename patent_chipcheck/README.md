# Embedded test apparatus for localizing fault intervals in quantized pin commands

[Patent specification draft](chipcheck_patent_draft.pdf) · [Editable LaTeX](specification.tex)

This is one unfiled draft for inventor review, organized using the Indian complete-specification structure. It contains a description, two figures, one independent apparatus claim, five dependent claims and an abstract. The manuscript authorship list does not establish inventorship. The applicant, contributors to the claims, ownership and any prior disclosure dates need confirmation.

## Prior-art review

| Earlier publication | Relevant disclosure | Consequence for review |
|---|---|---|
| [US6079038A](https://patents.google.com/patent/US6079038A/en) | A tester derives a Shmoo contour from pass/fail trials at combinations of parameter values. | Characterizing an operating boundary by varying test conditions has substantial precedent. |
| [US7711524B2](https://patents.google.com/patent/US7711524B2/en) | Seed points guide estimation of a Schmoo boundary. | Starting from previously measured settings requires a detailed comparison with the earlier claims. |
| [US20150081599A1](https://patents.google.com/patent/US20150081599A1/en) | Locating electrical-device failure regions, including binary search between passing and failing settings. | Bisection and failure-region discovery are particularly close prior art. |

Claim 1 combines named-to-ordered pin mapping, identified controller replies, a retained failing vector and anchor-preserving coordinate probes. The repository basis is backend/algorithm.py, raspberry_code/pi_server.py, raspberry_code/nano_driver.py and nano_code/Nano18PinFaultController/Nano18PinFaultController.ino. These sources establish implementation. Whether the combination provides a patentable distinction remains open. The three records above are a targeted review; patent families, additional jurisdictions and non-patent publications may contain closer disclosures.

The hardware reports a programmed verdict. The claims describe command-space characterization and omit independent physical sensing. The inventors should identify what they conceived, when they conceived it and when the code or manuscript first became public. A qualified patent professional can use those facts and the prior-art comparison to assess the proposed scope before filing.

[Official Form 2 and filing resources](https://www.ipindia.gov.in/patents-before-you-apply-forms-official-fees) · [Rule 13 on specifications](https://ipindia.gov.in/acts/patent-rules-2003/rule-13)

Build locally with `pdflatex -jobname=chipcheck_patent_draft specification.tex`.
