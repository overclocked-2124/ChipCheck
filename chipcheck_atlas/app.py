"""Run from this directory with uvicorn app:app --host 127.0.0.1 --port 8502."""
import json
from pathlib import Path

from fastapi import FastAPI, HTTPException
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from analysis_model import analyze
from diagnosis import diagnose
from integration import Reader
from simulator import generate, SCENARIOS

ROOT=Path(__file__).resolve().parent
GRAPH=json.loads((ROOT/"architecture.json").read_text(encoding="utf-8"))
app=FastAPI(title="ChipCheck Atlas")


class Observation(BaseModel):
    id: int
    inputs: dict[str,float]
    outcome: str
    completed_at: str | None = None
    phase: str | None = None
    duration_ms: float | None = None


@app.get("/atlas/architecture")
def architecture():
    return GRAPH


@app.get("/atlas/scenarios")
def scenarios():
    return SCENARIOS


@app.get("/atlas/demo")
def demo(scenario: str="timer", seed: int=42):
    if scenario not in SCENARIOS or not 0<=seed<2**32:
        raise HTTPException(400,"Invalid scenario or seed.")
    return {"rows":[{**row,"observations":{}} for row in generate(scenario,seed)]}


@app.get("/atlas/demo-analysis")
def demo_analysis(scenario: str="timer", seed: int=42, count: int=0, prior: float=.24):
    if scenario not in SCENARIOS or not 0<=seed<2**32 or not 0<=count<=96 or not 0<prior<1:
        raise HTTPException(400,"Invalid scenario, seed, prefix or prior.")
    rows=generate(scenario,seed)[:count]
    return dict(bayes=diagnose(rows,True,prior),ml=analyze(rows),
                observation=rows[-1] if rows else None)


@app.post("/atlas/analyze")
def observed_analysis(rows: list[Observation], prior: float=.24):
    if len(rows)>6000 or not 0<prior<1:
        raise HTTPException(400,"Invalid observation count or prior.")
    clean=[r.model_dump() for r in rows]
    return dict(bayes=diagnose(clean,False,prior),ml=analyze(clean))


@app.get("/atlas/status")
def status(url: str="http://127.0.0.1:8000"):
    try:
        return Reader(url).status()
    except (OSError,ValueError,KeyError) as exc:
        raise HTTPException(502,f"ChipCheck backend unavailable: {exc}") from exc


@app.get("/atlas/results")
def results(url: str,cid: str,since: int=-1):
    try:
        return Reader(url).results(cid,since)
    except (OSError,ValueError,KeyError) as exc:
        raise HTTPException(502,f"Campaign read failed: {exc}") from exc


app.mount("/",StaticFiles(directory=ROOT/"static",html=True),name="workspace")
