"""Plotly views of observations, inference, and optional synthetic truth."""
from pathlib import Path

import numpy as np
import plotly.graph_objects as go
from plotly.offline import get_plotlyjs
from streamlit.components.v1 import declare_component
from reconstruction import predict

BG = "#101820"
COLORS = {"pass": "#3bdda5", "fail": "#ff516c", "uncertainty": "#ffb748", "truth": "#46d8ff"}


VIEWER = Path(__file__).with_name("viewer")
if not (VIEWER / "plotly.min.js").exists():
    (VIEWER / "plotly.min.js").write_text(get_plotlyjs(), encoding="utf-8")
viewer = declare_component("fault_tomography", path=str(VIEWER))


def tomography(points, labels, axes, low, high, grid, fields, layers, revision):
    fig = go.Figure()
    size = high-low

    def surface(values, name, color, threshold, opacity):
        valid = values[np.isfinite(values)]
        if len(valid) and valid.min() < threshold < valid.max():
            physical = grid*size + low
            fig.add_trace(go.Isosurface(
                x=physical[:, 0], y=physical[:, 1], z=physical[:, 2], value=values,
                isomin=threshold, isomax=threshold, surface_count=1, opacity=opacity,
                caps=dict(x_show=False, y_show=False, z_show=False),
                colorscale=[[0, color], [1, color]], showscale=False, showlegend=True, name=name,
            ))

    for key, title, threshold, alpha in (
        ("fail", "Predicted failure boundary", .5, .34),
        ("uncertainty", "Tree disagreement boundary", .20, .14),
        ("truth", "Simulator ground truth", .5, .25),
    ):
        if key in layers and key in fields:
            surface(fields[key], title, COLORS[key], threshold, alpha)

    physical = points*size + low
    for name, group, color, marker_size in (
        ("Observed pass", physical[~labels], COLORS["pass"], 3),
        ("Observed fail", physical[labels], COLORS["fail"], 5),
        ("Latest observation", physical[-1:], "#ffffff", 7),
    ):
        if name not in layers or not len(group):
            continue
        fig.add_trace(go.Scatter3d(
            x=group[:, 0], y=group[:, 1], z=group[:, 2], mode="markers", name=name,
            marker=dict(size=marker_size, color=color, opacity=.92 if marker_size > 3 else .67),
        ))
    settings = [
        dict(title=f"{pin} · V eq.", range=[lo, hi], backgroundcolor=BG,
             gridcolor="#2b3e4d", zerolinecolor="#2b3e4d", showbackground=True)
        for pin, lo, hi in zip(axes, low, high)
    ]
    fig.update_layout(
        template="plotly_dark", paper_bgcolor=BG, height=650,
        margin=dict(l=0, r=0, t=15, b=0), uirevision=revision,
        legend=dict(orientation="h", y=.02, bgcolor="rgba(16,24,32,0.75)"),
        scene=dict(xaxis=settings[0], yaxis=settings[1], zaxis=settings[2], aspectmode="cube"),
    )
    return fig


def shmoo(model, axes, low, high, fixed_axis, level, uncertainty):
    variable = [i for i in range(3) if i != fixed_axis]
    u = np.linspace(0, 1, 65)
    x, y = np.meshgrid(u, u)
    grid = np.full((x.size, 3), level)
    grid[:, variable] = np.column_stack((x.ravel(), y.ravel()))
    p, s = predict(model, grid)
    a, b = variable
    plot = go.Figure(go.Heatmap(
        x=low[a]+u*(high[a]-low[a]), y=low[b]+u*(high[b]-low[b]),
        z=(s if uncertainty else p).reshape(x.shape), zmin=0, zmax=.5 if uncertainty else 1,
        colorscale=[[0, "#101820"], [1, "#ffb748" if uncertainty else "#ff516c"]],
        colorbar=dict(title="Std. dev." if uncertainty else "P(fail)"),
    ))
    plot.update_layout(template="plotly_dark", paper_bgcolor=BG, height=390,
                       xaxis_title=f"{axes[a]} · V eq.", yaxis_title=f"{axes[b]} · V eq.")
    return plot
