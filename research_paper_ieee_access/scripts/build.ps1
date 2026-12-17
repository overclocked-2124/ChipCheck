$ErrorActionPreference='Stop'
Push-Location (Split-Path $PSScriptRoot -Parent)
try {
    foreach ($variant in 'anonymous','authored') {
        $name="main_$variant"
        & pdflatex -interaction=nonstopmode -halt-on-error "$name.tex" | Out-Null
        if ($LASTEXITCODE) { throw "First LaTeX pass failed: $name.log" }
        & bibtex $name | Out-Null
        if ($LASTEXITCODE) { throw "BibTeX failed: $name.blg" }
        foreach ($pass in 1,2) {
            & pdflatex -interaction=nonstopmode -halt-on-error "$name.tex" | Out-Null
            if ($LASTEXITCODE) { throw "LaTeX pass failed: $name.log" }
        }
        Copy-Item "$name.pdf" "output/manuscript_$variant.pdf" -Force
    }
} finally { Pop-Location }
