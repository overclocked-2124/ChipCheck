"""Record real ChipCheck campaigns (in-process mock Nano) into runs.json.

Run from the repository root: .venv/bin/python web/components/evidence/make_runs.py
"""
import json, sys, tempfile, time
sys.path.insert(0, ".")
from backend.campaign_manager import CampaignManager
from backend.config import BackendSettings
from backend.schemas import StartCampaignRequest

manager = CampaignManager(BackendSettings(output_dir=tempfile.mkdtemp()))

def run(planner, seed, budget, single, localize=True):
    cid = manager.start_campaign(StartCampaignRequest(mode="simulator", planner=planner, seed=seed, budget=budget, single_region=single, localize_pin_ranges=localize)).campaign_id
    while manager.get_campaign(cid)["status"] in ("running", "stopping"):
        time.sleep(0.05)
    c = manager.get_campaign(cid)
    assert c["status"] == "completed", c
    items = manager.get_campaign_results(cid, limit=5000)["items"]
    PHASE = {"exploration": 0, "discovery": 1, "confirmation": 2, "boundary": 3}
    rows = [[i["experiment_id"], PHASE[i["phase"]], int(i["outcome"] == "DUT_FAILURE"), *[int(round(i["inputs"][f"led{n}"] / 3.3 * 255)) for n in (1, 2, 3, 4)]]
            for i in items if i["outcome"] in ("PASS", "DUT_FAILURE")]
    first = next((r[0] for r in rows if r[2]), None)
    region = c["localized_regions"][0] if c["localized_regions"] else None
    return {"planner": planner, "seed": seed, "budget": budget, "single": single, "first": first,
            "confirmed": c["confirmed_failures"], "dropped": len(items) - len(rows),
            "region": [region[f"led{n}"]["pwm_codes"] for n in (1, 2, 3, 4)] if region else None, "rows": rows}

main = {p: run(p, 42, 200, False) for p in ("tpe", "random")}
demo = run("tpe", 42, 60, True)
seeds = []
for s in range(1, 31):
    for p in ("tpe", "random"):
        r = run(p, s, 120, False, False)
        seeds.append({"planner": p, "seed": s, "fails": "".join(str(x[2]) for x in r["rows"] if x[1] < 2)})
json.dump({"main": main, "demo": demo, "seeds": seeds}, open("web/components/evidence/runs.json", "w"), separators=(",", ":"))
for k, r in {**main, "demo": demo}.items():
    ph = [sum(1 for x in r["rows"] if x[1] == i) for i in range(4)]
    hit = [sum(x[2] for x in r["rows"] if x[1] == i) for i in range(4)]
    print(k, "rows", len(r["rows"]), "phases", ph, "fails", hit, "first", r["first"], "region", r["region"], "confirmed", r["confirmed"])
import statistics as st
for p in ("tpe", "random"):
    v = [x["fails"].count("1") for x in seeds if x["planner"] == p]
    second = [x["fails"].find("1", 1) + 1 for x in seeds if x["planner"] == p]
    print(p, "tests", len(seeds[0]["fails"]), "failures per seed: median", st.median(v), "range", min(v), max(v), "| first after nominal: median", st.median(second), "range", min(second), max(second))
