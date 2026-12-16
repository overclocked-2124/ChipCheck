from pathlib import Path
from time import perf_counter
from urllib.error import URLError

import numpy as np
import streamlit as st

from demo import DEMO_BUDGET, DEMO_PROFILE, DEMO_SEED, benchmark
from integration import Backend, LIVE_DISABLED, valid_records
from reconstruction import Campaign, evaluate, fit, predict
from simulator import PINS, PROFILES, SyntheticChip
from visuals import shmoo, tomography, viewer

st.set_page_config(page_title="ChipCheck Labs", layout="wide")
st.markdown("""<style>
.stApp { background: #0a1016; }
.block-container {padding-top: 1.6rem; padding-bottom: 2rem; max-width: 1750px;}
[data-testid="stSidebar"] {border-right: 1px solid #273847;}
[data-testid="stMetricValue"] {font-variant-numeric: tabular-nums;}
[data-testid="stCaptionContainer"] {color: #a2bdcd;}
</style>""", unsafe_allow_html=True)

S = st.session_state
st.title("ChipCheck Labs")
st.caption("INTELLIGENT FAULT-SPACE RECONSTRUCTION  /  ELECTRICAL CHARACTERIZATION RESEARCH")
mode = st.sidebar.radio("Operating mode", ("Standalone Simulation", "Campaign Replay",
                                          "Live Hardware Characterization"))
if S.get("active_mode") != mode:
    S.active_mode = mode
    S.running = False
    S.pop("run", None)
    S.pop("replay_data", None)
    S.pop("connection", None)
    S.pop("checked_url", None)

url = st.sidebar.text_input("ChipCheck backend URL", "http://127.0.0.1:8000")
if st.sidebar.button("Check connection") or (mode != "Standalone Simulation" and S.get("checked_url") != url):
    S.checked_url = url
    S.pop("connection", None)
    S.pop("connection_error", None)
    try:
        client = Backend(url)
        health = client.health()
        S.connection = health
        if health.get("pi_reachable"):
            S.connection = client.live()
    except (ValueError, URLError, TimeoutError, OSError, KeyError) as exc:
        S.connection_error = str(exc)
if S.get("checked_url") == url:
    status = S.get("connection")
    indicator = st.sidebar
    indicator.caption("Backend · " + ("reachable" if status else "unreachable"))
    indicator.caption("Raspberry Pi bridge · " + ("reachable" if status and status.get("pi_reachable") else "unavailable"))
    indicator.caption("Arduino link · " + ("connected (bridge reported)" if status and status.get("device_connected") else "unavailable"))
    if status and status.get("device_connected"):
        indicator.caption("The backend does not distinguish a physical Nano from mock mode.")
    if S.get("connection_error"):
        indicator.caption(S.connection_error)
else:
    st.sidebar.caption("Backend / Pi bridge / Arduino · unchecked")

if mode == "Live Hardware Characterization":
    st.warning(LIVE_DISABLED)
    st.caption("ChipCheck bench results describe the seeded-fault Nano demonstration. Independent chip measurements are outside this setup.")
    status = S.get("connection") if S.get("checked_url") == url else None
    specs = (status or {}).get("bench_config", {}).get("inputs", {})
    if status and status.get("pi_reachable") and len(specs) >= 3:
        pins = st.multiselect("Characterization axes", list(specs), list(specs)[:3], max_selections=3)
        with st.expander("Configured input ranges and anchor levels"):
            for name, spec in specs.items():
                lo, hi = float(spec["min"]), float(spec["max"])
                if name in pins:
                    st.write(f"{name} · {lo:g}–{hi:g} V eq.")
                else:
                    st.number_input(f"{name} anchor · {lo:g}–{hi:g} V eq.", lo, hi, (lo+hi)/2)
    a, b = st.columns(2)
    a.button("Start hardware testing", disabled=True)
    b.button("Stop hardware testing", disabled=True)
    st.progress(0, text="No hardware commands issued")
    st.stop()


def new_simulation(profile, axes, anchors, seed, budget, cached=False):
    campaign = Campaign(seed, "Adaptive")
    run = dict(campaign=campaign, axes=axes, low=np.zeros(3), high=np.full(3, 3.3),
               oracle=SyntheticChip(profile, axes, seed).slice_oracle(anchors),
               profile=profile, anchors=anchors, seed=seed, budget=budget, cached=cached,
               revision=S.get("revision", 0)+1, started=perf_counter())
    S.revision = run["revision"]
    if cached:
        with np.load(Path(__file__).with_name("demo.npz"), allow_pickle=False) as data:
            campaign.x, campaign.y = data["x"], data["y"]
        campaign.model = fit(campaign.x, campaign.y, seed)
    S.run = run
    S.running = not cached


if mode == "Standalone Simulation":
    with st.sidebar:
        demo = st.button("Run demonstration", type="primary")
        cached = st.button("Load cached demonstration")
        profile = st.selectbox("Fault profile", PROFILES, index=1)
        axes = tuple(st.multiselect("Characterization axes", PINS, PINS[:3], max_selections=3))
        budget = st.select_slider("Test budget", (50, 100, 200, 500), value=200)
        seed = int(st.number_input("Random seed", 0, 2**32-1, 42))
        with st.expander("Fixed input levels"):
            anchors = {pin: st.number_input(f"{pin} · V eq.", 0., 3.3, 1.65, step=.01)
                       for pin in PINS if pin not in axes}
        start = st.button("Start configured campaign", disabled=len(axes) != 3)
        if st.button("Stop campaign", disabled=not S.get("running")):
            S.running = False
            S.run["elapsed"] = perf_counter()-S.run["started"]
    if demo or cached:
        new_simulation(DEMO_PROFILE, PINS[:3], dict.fromkeys(PINS, 1.65), DEMO_SEED, DEMO_BUDGET, cached)
    elif start:
        new_simulation(profile, axes, anchors, seed, budget)
else:
    with st.sidebar:
        if st.button("List campaigns"):
            try:
                S.catalog = (url, Backend(url).campaigns())
            except (ValueError, URLError, OSError, KeyError) as exc:
                st.error(str(exc))
        catalog = dict((item["campaign_id"], item) for item in S.get("catalog", ("", []))[1]
                       if S.catalog[0] == url)
        campaign_id = st.selectbox("Campaign", list(catalog), index=None)
        campaign_id = st.text_input("Or enter campaign ID", key="replay_id").strip() or campaign_id
        if st.button("Import campaign", disabled=not campaign_id):
            try:
                client = Backend(url)
                from urllib.parse import quote
                summary = client.get("/api/campaigns/" + quote(campaign_id, safe=""))
                pins = summary["input_pins"]
                if summary.get("contract_id") != "nano_18pin_v1" or len(pins) < 3:
                    raise ValueError("Replay requires a Nano pin campaign with at least three input channels.")
                rows = list(client.results(campaign_id))
                records = list(valid_records(rows, pins))
                if not records:
                    raise ValueError("This campaign contains no completed pass/fail observations.")
                S.replay_data = (url, summary, records, len(rows))
                S.pop("run", None)
            except (ValueError, URLError, OSError, KeyError) as exc:
                st.error(str(exc))
    if S.get("replay_data") and S.replay_data[0] == url:
        _, summary, records, total = S.replay_data
        pins = summary["input_pins"]
        label = ("Seeded-fault Nano demonstration campaign (Pi path may use a mock bridge)"
                 if summary["mode"] == "pi" else "Original ChipCheck simulator campaign")
        st.caption(f"{summary['campaign_id']} · {label} · {len(records)} valid observations from {total} records")
        axes = tuple(st.sidebar.multiselect("Replay axes", pins, pins[:3], max_selections=3))
        anchor_index = st.sidebar.number_input("Reference observation", 1, len(records), 1)
        ref = records[anchor_index-1][0]
        held = [pin for pin in pins if pin not in axes]
        with st.sidebar.expander("Fixed replay anchors"):
            st.write({pin: ref[pin] for pin in held})
        if st.sidebar.button("Reconstruct slice", disabled=len(axes) != 3):
            selected = [(tuple(values[pin] for pin in axes), fail) for values, fail in records
                        if all(abs(values[pin]-ref[pin]) < 1e-8 for pin in held)]
            campaign = Campaign(42, "Replay")
            campaign.x = np.asarray([p for p, _ in selected])/3.3
            campaign.y = np.asarray([y for _, y in selected], dtype=bool)
            if not np.all((campaign.x >= 0) & (campaign.x <= 1)):
                st.error("The selected observations fall outside the Nano contract range.")
            else:
                campaign.model = fit(campaign.x, campaign.y, 42)
                S.revision = S.get("revision", 0)+1
                S.run = dict(campaign=campaign, axes=axes, low=np.zeros(3), high=np.full(3, 3.3),
                             budget=len(selected), revision=S.revision, replay_url=url, replay=True)
        st.caption("Replay uses only observations with matching fixed inputs. Historical campaigns may have too few matching observations to infer a surface.")

run = S.get("run")
if not run or (run.get("replay") and run["replay_url"] != url):
    st.info("Run the reproducible demonstration or start a configured campaign." if mode == "Standalone Simulation"
            else "Import a Nano campaign and select a recorded three-pin slice.")
    st.stop()

simulated = not run.get("replay")
if simulated:
    st.caption(f"{'Cached demonstration' if run['cached'] else 'Synthetic DUT'} · {run['profile']} · seed {run['seed']}")

LAYER_NAMES = ("Observed pass", "Observed fail", "Latest observation", "fail", "uncertainty")
LAYER_LABELS = {"fail": "Predicted failure", "uncertainty": "High disagreement"}
with st.expander("View controls"):
    layers = st.multiselect("3D layers", LAYER_NAMES, LAYER_NAMES,
                            format_func=lambda key: LAYER_LABELS.get(key, key))
    reveal = simulated and st.checkbox("Reveal independent simulator ground truth")
    if st.button("Reset camera"):
        S.camera_reset = S.get("camera_reset", 0)+1


@st.cache_data(max_entries=12, show_spinner=False)
def inference(x, y, _model):
    grid = np.stack(np.meshgrid(*([np.linspace(0, 1, 33)]*3), indexing="ij"), axis=-1).reshape(-1, 3)
    p, u = predict(_model, grid)
    return grid, p, u


@st.fragment(run_every=.45 if S.get("running") else None)
def workspace():
    campaign = run["campaign"]
    if S.get("running"):
        campaign.advance(run["oracle"], min(8, run["budget"]-len(campaign.x)))
        if len(campaign.x) >= run["budget"]:
            run["elapsed"] = perf_counter()-run["started"]
            S.running = False
            st.rerun()
    if not len(campaign.x):
        return
    x, y = campaign.x, campaign.y
    grid, p, u = inference(x, y, campaign.model)
    fields = {"fail": p, "uncertainty": u}
    shown = list(layers)
    if reveal:
        shown.append("truth")
        fields["truth"] = run["oracle"](grid).astype(float)
    canvas, stats = st.columns([3.6, 1])
    with canvas:
        figure = tomography(x, y, run["axes"], run["low"], run["high"],
                            grid, fields, shown, f"{run['revision']}:{S.get('camera_reset', 0)}")
        viewer(figure=figure.to_json(), key="tomography")
    with stats:
        st.progress(min(len(x)/run["budget"], 1.0), text="Sampling" if S.get("running") else "Observations loaded")
        st.metric("Tests", len(x))
        if simulated and not run["cached"]:
            st.caption(f"Sampling and rendering time · {run.get('elapsed', perf_counter()-run['started']):.1f} s")
        st.metric("Failures", np.count_nonzero(y))
        failures = np.flatnonzero(y)
        st.metric("First failure", int(failures[0])+1 if len(failures) else "—")
        st.metric("Predicted volume · V eq.³", f"{(p>=.5).mean()*np.prod(run['high']-run['low']):.2f}")
        if np.unique(y).size == 1:
            st.caption("Only one outcome class observed. A boundary and ensemble disagreement require both classes.")
        if simulated and not S.get("running"):
            if "metrics" not in run:
                run["metrics"] = evaluate(campaign.model, run["oracle"], 2**32-1-run["seed"])
            st.dataframe([
                {"Held-out metric": name, "Value": round(float(value), 3) if value is not None else None}
                for name, value in run["metrics"].items()
            ], hide_index=True)
    with st.expander("Shmoo plots and trial analysis", expanded=True):
        left, right = st.columns([2, 1])
        with left:
            fixed_pin = st.selectbox("Hold axis constant", run["axes"], index=2, key=f"slice_{run['revision']}")
            index = run["axes"].index(fixed_pin)
            lo, hi = float(run["low"][index]), float(run["high"][index])
            level = st.slider(f"{fixed_pin} · V eq.", lo, hi, (lo+hi)/2, step=(hi-lo)/64,
                              key=f"level_{run['revision']}_{index}")
            uncertainty = st.radio("Field", ["Failure probability", "Model uncertainty"], horizontal=True)
            if uncertainty == "Model uncertainty" and np.unique(y).size == 1:
                st.caption("Uncertainty is unavailable with one observed class.")
            else:
                st.plotly_chart(shmoo(campaign.model, run["axes"], run["low"], run["high"],
                                     index, (level-lo)/(hi-lo), uncertainty == "Model uncertainty"))
        with right:
            st.caption("Discovery timeline · cumulative failures")
            st.line_chart(np.cumsum(y), y_label="Failures", x_label="Observation index (zero-based)")
            st.caption("Feature importance · tree impurity reduction")
            st.bar_chart({"Pin": list(run["axes"]), "Importance": campaign.model.feature_importances_},
                         x="Pin", y="Importance")


workspace()

if simulated and not S.get("running"):
    st.subheader("Adaptive vs. uniform random")
    st.caption("Same profile, axes, anchors, seed and budget. Evaluation uses a separate Sobol sample.")
    if st.button("Run comparison"):
        with st.spinner("Running both strategies…"):
            run["benchmark"] = benchmark(run["profile"], run["axes"], run["anchors"], run["seed"], run["budget"])
    if "benchmark" in run:
        st.dataframe(run["benchmark"], hide_index=True)

