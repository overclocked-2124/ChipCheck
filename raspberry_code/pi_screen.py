"""Live bench display for the Raspberry Pi TFT.

Polls the local Pi bridge (pi_server.py) and draws the bench state: one bar per
input pin (applied voltage), the output lamp, run status, link state and Pi
health. Plain rectangles and text only, redrawn only when something changes.

    python raspberry_code/pi_screen.py                 # auto-detect display
    python raspberry_code/pi_screen.py --preview x.png # render one frame, no display
"""

from __future__ import annotations

import argparse
import json
import os
import threading
import time
import urllib.request
from typing import Any, Optional

BG = (11, 14, 18)
PANEL = (22, 27, 34)
LINE = (44, 52, 62)
TEXT = (230, 235, 240)
DIM = (125, 135, 148)
GREEN = (52, 211, 153)
RED = (248, 113, 113)
AMBER = (251, 191, 36)
BLUE = (96, 165, 250)

PAGE_SECONDS = 10
# Pages follow the wall clock (not process uptime), so the website's copy of this screen can stay in step with it.
WALL_CLOCK_PAGES = True
SCREENS = ("OVERVIEW", "STATE SPACE", "CONVERGENCE", "PIN MAP", "FAULT REGION", "PHASES", "LATEST", "HEALTH")
HEALTH: list = []
STATUS_COLOR = {"IDLE": DIM, "RUNNING": AMBER, "COMPLETED": GREEN, "FAILED": RED}


class Poller(threading.Thread):
    """Fetches bridge state in the background so drawing never blocks."""

    def __init__(self, url: str, token: Optional[str], interval: float):
        super().__init__(daemon=True)
        self.url, self.token, self.interval = url, token, interval
        self.data: Optional[dict[str, Any]] = None
        self.rtt_ms: Optional[float] = None
        self.stamp = 0
        self.stop = False

    def run(self) -> None:
        req = urllib.request.Request(self.url)
        if self.token:
            req.add_header("Authorization", f"Bearer {self.token}")
        while not self.stop:
            t0 = time.monotonic()
            try:
                with urllib.request.urlopen(req, timeout=1.5) as r:
                    self.data = json.loads(r.read())
                self.rtt_ms = (time.monotonic() - t0) * 1000
            except Exception:
                self.data = None
                self.rtt_ms = None
            self.stamp += 1
            time.sleep(self.interval)


def desktop(*cmd: str) -> None:
    """Run an X11 helper against the Pi desktop (which is mirrored onto the TFT), if there is one."""
    import shutil
    import subprocess

    if not shutil.which(cmd[0]):
        return
    env = dict(os.environ, DISPLAY=os.environ.get("DISPLAY", ":0"))
    env.setdefault("XAUTHORITY", os.path.expanduser("~/.Xauthority"))
    try:
        subprocess.run(cmd, env=env, timeout=5, check=False, capture_output=True)
    except Exception:
        pass


def keep_panel_awake() -> None:
    """X blanks the TFT (DPMS) after 10 idle minutes and the panel stays dark; turn that off and wake it now."""
    desktop("xset", "s", "off", "-dpms", "s", "noblank")
    desktop("xset", "dpms", "force", "on")


def cpu_temp() -> Optional[float]:
    try:
        with open("/sys/class/thermal/thermal_zone0/temp") as f:
            return int(f.read()) / 1000
    except Exception:
        return None


def verdict(item: dict) -> str:
    """pass / fail / error / run for one recorded trial."""
    st = item.get("status")
    if st == "COMPLETED":
        m = (item.get("metrics") or {})
        ok = next((v for k, v in m.items() if k == "output_working"), None)
        if ok is None:
            ok = next((v for k, v in m.items() if k.endswith("_working") and k.startswith("out")), 1)
        return "pass" if ok else "fail"
    return "run" if st == "RUNNING" else "error"


def draw_history(pg, screen, small, items, cur, status, rect, now) -> None:
    """Newest-right strip of verdict cells; color is never the only cue (check / cross / dot)."""
    ordered = sorted(items, key=lambda i: i.get("experiment_id", 0))
    n = max(4, min(rect.width // 14, 24, max(10, len(ordered))))
    shown = ordered[-n:]
    gap = 3
    cw = min(26, (rect.width - gap * (n - 1)) // n)
    ch = min(rect.height - small.get_height() - 4, cw + 10)
    y = rect.top
    x0 = rect.right - (cw * n + gap * (n - 1))
    for k in range(n):
        r = pg.Rect(x0 + k * (cw + gap), y, cw, ch)
        pg.draw.rect(screen, PANEL, r, border_radius=4)
        idx = k - (n - len(shown))
        if idx < 0:
            continue
        it = shown[idx]
        v = verdict(it)
        c = r.center
        d = max(3, cw // 4)
        if v == "pass":
            pg.draw.rect(screen, GREEN, r, border_radius=4)
            pg.draw.lines(screen, BG, False, [(c[0] - d, c[1]), (c[0] - d // 3, c[1] + d), (c[0] + d, c[1] - d)], 3)
        elif v == "fail":
            pg.draw.rect(screen, RED, r, border_radius=4)
            pg.draw.line(screen, BG, (c[0] - d, c[1] - d), (c[0] + d, c[1] + d), 3)
            pg.draw.line(screen, BG, (c[0] - d, c[1] + d), (c[0] + d, c[1] - d), 3)
        elif v == "error":
            pg.draw.rect(screen, AMBER, r, border_radius=4)
            pg.draw.circle(screen, BG, c, max(2, d // 2))
        else:
            pulse = 2 + int(now * 3) % 2
            pg.draw.rect(screen, AMBER, r, pulse, border_radius=4)
        if it.get("experiment_id") == cur:
            pg.draw.rect(screen, TEXT, r.inflate(4, 4), 2, border_radius=6)
    first = shown[0].get("experiment_id", "") if shown else ""
    last = shown[-1].get("experiment_id", "") if shown else ""
    done = [i for i in items if i.get("status") == "COMPLETED"]
    fails = sum(1 for i in done if verdict(i) == "fail")
    cap = small.render(f"#{first}", True, DIM)
    screen.blit(cap, (x0, y + ch + 2))
    cap2 = small.render(f"#{last}   {len(done) - fails} pass / {fails} fail", True, DIM)
    screen.blit(cap2, (rect.right - cap2.get_width(), y + ch + 2))


def draw(pg, screen, fonts, data: Optional[dict], rtt: Optional[float], now: float) -> None:
    w, h = screen.get_size()
    big, mid, small = fonts[:3]
    screen.fill(BG)
    pad = max(6, w // 60)

    live = (data or {}).get("live_state") or {}
    status = live.get("status", "OFFLINE") if data else "OFFLINE"
    connected = bool(data and data.get("device_connected"))
    channels = live.get("channels") or []
    inputs = [c for c in channels if c.get("role") == "input"]
    outputs = [c for c in channels if c.get("role") == "output"]
    items = (data or {}).get("items") or []

    # Header
    hh = h // 9
    screen.blit(big.render("CHIPCHECK", True, TEXT), (pad, (hh - big.get_height()) // 2))
    col = STATUS_COLOR.get(status, RED)
    label = mid.render(status, True, BG)
    pill = pg.Rect(0, 0, label.get_width() + 24, hh - 10)
    pill.midright = (w - pad, hh // 2)
    if status == "RUNNING" and int(now * 3) % 2:
        col = (col[0] // 2 + 40, col[1] // 2 + 40, col[2] // 2 + 20)
    pg.draw.rect(screen, col, pill, border_radius=pill.height // 2)
    screen.blit(label, label.get_rect(center=pill.center))
    dot_c = GREEN if connected else RED
    pg.draw.circle(screen, dot_c, (pill.left - 18, hh // 2), 6)
    link = small.render("NANO" if connected else "NO NANO", True, DIM)
    screen.blit(link, (pill.left - 28 - link.get_width(), (hh - link.get_height()) // 2))
    pg.draw.line(screen, LINE, (0, hh), (w, hh))

    # Footer
    fh = h // 9
    fy = h - fh
    pg.draw.line(screen, LINE, (0, fy), (w, fy))
    exp = live.get("experiment_id")
    done = sum(1 for i in items if i.get("status") == "COMPLETED")
    parts = [
        f"DONE {done}/{len(items)}",
        f"LINK {rtt:.0f} ms" if rtt is not None else "LINK DOWN",
    ]
    screen.blit(small.render("   ".join(parts), True, DIM), (pad, fy + (fh - small.get_height()) // 2))
    page = int((time.time() if WALL_CLOCK_PAGES else now) / PAGE_SECONDS) % len(SCREENS)
    for k in range(len(SCREENS)):
        pg.draw.circle(screen, TEXT if k == page else LINE, (w - pad - 8 - 14 * (len(SCREENS) - 1 - k), fy + fh // 2), 4)
    nm = small.render(SCREENS[page], True, DIM)
    screen.blit(nm, (w - pad - 14 * len(SCREENS) - nm.get_width() - 6, fy + (fh - nm.get_height()) // 2))
    if int(now) != HEALTH[-1][0] if HEALTH else True:
        HEALTH.append((int(now), rtt, cpu_temp()))
        del HEALTH[:-60]

    judged = [i for i in items if i.get("status") == "COMPLETED"]
    judged.sort(key=lambda i: i.get("experiment_id", 0))
    fails = [i for i in judged if verdict(i) == "fail"]
    first = next((i.get("experiment_id") for i in judged if verdict(i) == "fail"), None)
    share = f"{100 * len(fails) / len(judged):.0f}%" if judged else "-"
    out = outputs[0] if outputs else None
    if out is None or status in ("IDLE", "OFFLINE"):
        oc, ot = DIM, "-"
    elif status == "RUNNING":
        oc, ot = AMBER, "..."
    else:
        oc, ot = (GREEN, "PASS") if out.get("working") else (RED, "FAIL")
    exp = live.get("experiment_id")

    top, bottom = hh + pad, fy - pad
    full = pg.Rect(pad, top, w - 2 * pad, bottom - top)

    def panel(title, sub=""):
        pg.draw.rect(screen, PANEL, full, border_radius=8)
        inner = full.inflate(-16, -12)
        t_ = mid.render(title, True, TEXT)
        screen.blit(t_, inner.topleft)
        if sub:
            sb = small.render(sub, True, DIM)
            screen.blit(sb, (inner.right - sb.get_width(), inner.top + (t_.get_height() - sb.get_height()) // 2))
        y0 = inner.top + t_.get_height() + 6
        return pg.Rect(inner.left, y0, inner.width, inner.bottom - y0)

    summary = f"{len(judged)} tests  {len(fails)} fails  1st {'#' + str(first) if first is not None else '-'}"

    if page == 0:  # overview: big trial + history + tiles + convergence
        th = int(h * 0.20)
        huge = fonts[4] if len(fonts) > 4 else big
        tl = small.render("TRIAL", True, DIM)
        screen.blit(tl, (pad, hh + 4))
        num = huge.render(str(exp) if exp is not None else "-", True, TEXT)
        screen.blit(num, (pad, hh + 4 + tl.get_height() - 4))
        hist_left = pad + max(num.get_width(), tl.get_width()) + pad * 2
        draw_history(pg, screen, small, items, exp, status,
                     pg.Rect(hist_left, hh + 8, w - pad - hist_left, th - 14), now)
        pg.draw.line(screen, LINE, (0, hh + th), (w, hh + th))
        top2 = hh + th + pad
        tw = int(w * 0.34)
        tiles = pg.Rect(w - pad - tw, top2, tw, bottom - top2)
        area = pg.Rect(pad, top2, tiles.left - 2 * pad, bottom - top2)
        draw_tiles(pg, screen, (mid, small, fonts[2]), tiles, [
            ("TESTS", str(len(judged)), TEXT),
            ("FAILS", share, RED if fails else TEXT),
            ("1ST FAIL", f"#{first}" if first is not None else "-", TEXT),
            ("OUTPUT", ot, oc),
        ])
        pg.draw.rect(screen, PANEL, area, border_radius=8)
        inner = area.inflate(-12, -10)
        screen.blit(small.render("CONVERGENCE", True, DIM), inner.topleft)
        draw_convergence(pg, screen, small, pg.Rect(inner.left, inner.top + small.get_height() + 6,
                                                    inner.width, inner.height - small.get_height() - 6), judged)
    elif page == 1:
        draw_statespace(pg, screen, small, panel("STATE SPACE", summary), judged)
    elif page == 2:
        draw_convergence(pg, screen, small, panel("CONVERGENCE", "cumulative failures found"), judged)
    elif page == 3:
        draw_pinmap(pg, screen, (mid, small, fonts[3] if len(fonts) > 3 else small), panel("PIN MAP", "average voltage per pin"), judged, outputs)
    elif page == 4:
        draw_region(pg, screen, (small, fonts[3] if len(fonts) > 3 else small), panel("FAULT REGION", "red = range where it failed"), judged)
    elif page == 5:
        draw_phases(pg, screen, (mid, small), panel("PHASES", "pass / fail per phase"), judged, items)
    elif page == 6:
        draw_latest(pg, screen, (mid, small, fonts[3] if len(fonts) > 3 else small), panel("LATEST TRIAL", f"#{exp if exp is not None else '-'}  {ot}"), judged, inputs)
    else:
        draw_health(pg, screen, (mid, small), panel("PI HEALTH", "last 60 s"), rtt)


def volts(item: dict) -> dict:
    return {k: float(v) for k, v in (item.get("inputs") or {}).items() if isinstance(v, (int, float))}


def lerp(c1, c2, t):
    t = max(0.0, min(1.0, t))
    return tuple(int(a + (b - a) * t) for a, b in zip(c1, c2))


def centered(pg, screen, font, rect, text, color=DIM):
    m = font.render(text, True, color)
    screen.blit(m, m.get_rect(center=rect.center))


def draw_pinmap(pg, screen, fonts, plot, judged, outputs) -> None:
    """One tile per pin, shaded by the average voltage applied across all trials."""
    mid, small, vf = fonts
    if not judged:
        return centered(pg, screen, small, plot, "waiting for trials")
    sums, fsums, nf = {}, {}, 0
    for it in judged:
        v = volts(it)
        bad = verdict(it) == "fail"
        nf += bad
        for k, x in v.items():
            sums[k] = sums.get(k, 0.0) + x
            if bad:
                fsums[k] = fsums.get(k, 0.0) + x
    pins = list(sums)
    cols = 6
    rows = (len(pins) + cols - 1) // cols
    gap = 5
    tw = (plot.width - gap * (cols - 1)) // cols
    th_ = (plot.height - gap * (rows - 1)) // max(1, rows)
    for i, k in enumerate(pins):
        r = pg.Rect(plot.left + (i % cols) * (tw + gap), plot.top + (i // cols) * (th_ + gap), tw, th_)
        avg = sums[k] / len(judged)
        pg.draw.rect(screen, lerp((28, 36, 48), (59, 130, 246), avg / 3.3), r, border_radius=6)
        screen.blit(vf.render(k, True, TEXT), (r.left + 6, r.top + 4))
        t = mid.render(f"{avg:.1f}", True, TEXT)
        screen.blit(t, t.get_rect(midbottom=(r.centerx, r.bottom - 3)))
        if nf:
            fa = fsums.get(k, 0.0) / nf
            if abs(fa - avg) > 0.5:
                pg.draw.rect(screen, RED, r, 2, border_radius=6)


def draw_region(pg, screen, fonts, plot, judged) -> None:
    """Per pin: grey = range tried across all trials, red = range among failing trials."""
    small, vf = fonts
    if not judged:
        return centered(pg, screen, small, plot, "waiting for trials")
    lo, hi, flo, fhi = {}, {}, {}, {}
    for it in judged:
        bad = verdict(it) == "fail"
        for k, x in volts(it).items():
            lo[k] = min(lo.get(k, x), x)
            hi[k] = max(hi.get(k, x), x)
            if bad:
                flo[k] = min(flo.get(k, x), x)
                fhi[k] = max(fhi.get(k, x), x)
    pins = list(lo)
    cols = 2
    rows = (len(pins) + cols - 1) // cols
    cw = (plot.width - 14) // cols
    rh = plot.height // max(1, rows)
    for i, k in enumerate(pins):
        x0 = plot.left + (i // rows) * (cw + 14)
        y0 = plot.top + (i % rows) * rh
        screen.blit(vf.render(k, True, DIM), (x0, y0 + (rh - vf.get_height()) // 2))
        tr = pg.Rect(x0 + 44, y0 + rh // 2 - 4, cw - 48, 8)
        pg.draw.rect(screen, BG, tr, border_radius=4)
        bar = pg.Rect(tr.left + int(tr.width * lo[k] / 3.3), tr.top, max(3, int(tr.width * (hi[k] - lo[k]) / 3.3)), tr.height)
        pg.draw.rect(screen, (74, 88, 108), bar, border_radius=4)
        if k in flo:
            fb = pg.Rect(tr.left + int(tr.width * flo[k] / 3.3), tr.top - 3, max(4, int(tr.width * (fhi[k] - flo[k]) / 3.3)), tr.height + 6)
            pg.draw.rect(screen, RED, fb, border_radius=3)


def draw_phases(pg, screen, fonts, plot, judged, items) -> None:
    mid, small = fonts
    if not judged:
        return centered(pg, screen, small, plot, "waiting for trials")
    by = {}
    for it in judged:
        d = by.setdefault(it.get("phase") or "?", [0, 0])
        d[1 if verdict(it) == "fail" else 0] += 1
    mx = max(a + b for a, b in by.values())
    rh = min(34, (plot.height - 70) // max(1, len(by)))
    y = plot.top
    for name, (ok, bad) in by.items():
        screen.blit(small.render(name[:11], True, DIM), (plot.left, y + (rh - small.get_height()) // 2))
        x0 = plot.left + 110
        full = plot.width - 110 - 56
        wok, wbad = int(full * ok / mx), int(full * bad / mx)
        if wok:
            pg.draw.rect(screen, GREEN, pg.Rect(x0, y + 4, wok, rh - 10), border_radius=4)
        if wbad:
            pg.draw.rect(screen, RED, pg.Rect(x0 + wok + (2 if wok else 0), y + 4, wbad, rh - 10), border_radius=4)
        t = small.render(f"{ok}/{ok + bad}", True, TEXT)
        screen.blit(t, (plot.right - t.get_width(), y + (rh - t.get_height()) // 2))
        y += rh
    # timing
    from datetime import datetime

    def ts(s):
        try:
            return datetime.fromisoformat(str(s).replace("Z", "+00:00"))
        except Exception:
            return None

    st = [ts(i.get("started_at")) for i in judged]
    en = [ts(i.get("completed_at")) for i in judged]
    st, en = [x for x in st if x], [x for x in en if x]
    durs = [i.get("duration_ms") for i in judged if isinstance(i.get("duration_ms"), (int, float))]
    span = (max(en) - min(st)).total_seconds() if st and en else 0
    rate = f"{60 * (len(judged) - 1) / span:.0f}/min" if span > 1 and len(judged) > 1 else "-"
    avg = f"{sum(durs) / len(durs):.0f} ms" if durs else "-"
    tiles = pg.Rect(plot.left, plot.bottom - 46, plot.width, 46)
    for k, (lab, val) in enumerate((("RATE", rate), ("AVG TRIAL", avg), ("TOTAL", f"{span:.0f} s"))):
        r = pg.Rect(tiles.left + k * (tiles.width // 3), tiles.top, tiles.width // 3 - 6, tiles.height)
        pg.draw.rect(screen, BG, r, border_radius=6)
        screen.blit(small.render(lab, True, DIM), (r.left + 8, r.top + 4))
        screen.blit(mid.render(val, True, TEXT), (r.left + 8, r.top + 4 + small.get_height()))


def draw_latest(pg, screen, fonts, plot, judged, inputs) -> None:
    mid, small, vf = fonts
    vals = volts(judged[-1]) if judged else {c.get("pin"): float(c.get("value") or 0) for c in inputs}
    if not vals:
        return centered(pg, screen, small, plot, "waiting for trials")
    items_ = list(vals.items())
    cols = 3
    rows = (len(items_) + cols - 1) // cols
    cw = plot.width // cols
    rh = plot.height // rows
    for i, (k, v) in enumerate(items_):
        x0 = plot.left + (i // rows) * cw
        y0 = plot.top + (i % rows) * rh
        screen.blit(small.render(k, True, DIM), (x0, y0 + (rh - small.get_height()) // 2))
        w_ = int((cw - 100) * v / 3.3)
        pg.draw.rect(screen, BLUE, pg.Rect(x0 + 44, y0 + rh // 2 - 4, max(2, w_), 8), border_radius=4)
        t = small.render(f"{v:.2f}", True, TEXT)
        screen.blit(t, (x0 + cw - 12 - t.get_width(), y0 + (rh - t.get_height()) // 2))


def spark(pg, screen, small, rect, vals, color, label, unit, lo=None, hi=None):
    pg.draw.rect(screen, BG, rect, border_radius=6)
    pts = [v for v in vals if v is not None]
    screen.blit(small.render(label, True, DIM), (rect.left + 8, rect.top + 4))
    if not pts:
        return
    cur = small.render(f"{pts[-1]:.0f} {unit}", True, TEXT)
    screen.blit(cur, (rect.right - cur.get_width() - 8, rect.top + 4))
    lo = min(pts) if lo is None else lo
    hi = max(pts) if hi is None else hi
    hi = max(hi, lo + 1)
    body = pg.Rect(rect.left + 8, rect.top + small.get_height() + 10, rect.width - 16, rect.height - small.get_height() - 16)
    xy = [(body.left + int(body.width * k / max(1, len(vals) - 1)), body.bottom - int(body.height * (v - lo) / (hi - lo)))
          for k, v in enumerate(vals) if v is not None]
    if len(xy) > 1:
        pg.draw.lines(screen, color, False, xy, 2)


def draw_health(pg, screen, fonts, plot, rtt) -> None:
    mid, small = fonts
    half = (plot.height - 8) // 2
    spark(pg, screen, small, pg.Rect(plot.left, plot.top, plot.width, half),
          [r for _, r, _ in HEALTH], BLUE, "LAPTOP LINK", "ms", lo=0)
    spark(pg, screen, small, pg.Rect(plot.left, plot.top + half + 8, plot.width, half),
          [c for _, _, c in HEALTH], AMBER, "CPU TEMP", "C", lo=30, hi=85)


def draw_tiles(pg, screen, fonts, rect, tiles) -> None:
    mid, small, _ = fonts
    gap = 6
    th_ = (rect.height - gap * (len(tiles) - 1)) // len(tiles)
    for k, (label, value, color) in enumerate(tiles):
        r = pg.Rect(rect.left, rect.top + k * (th_ + gap), rect.width, th_)
        pg.draw.rect(screen, PANEL, r, border_radius=8)
        lb = small.render(label, True, DIM)
        screen.blit(lb, (r.left + 8, r.centery - lb.get_height() // 2))
        v = mid.render(value, True, color)
        screen.blit(v, v.get_rect(midright=(r.right - 8, r.centery)))


def axes(pg, screen, small, plot, xlab, ylab, ymax_txt, xmax_txt):
    pg.draw.line(screen, LINE, plot.bottomleft, plot.bottomright)
    pg.draw.line(screen, LINE, plot.topleft, plot.bottomleft)
    screen.blit(small.render(ymax_txt, True, DIM), (plot.left + 4, plot.top))
    t = small.render(xmax_txt, True, DIM)
    screen.blit(t, (plot.right - t.get_width(), plot.bottom + 1))
    screen.blit(small.render(xlab, True, DIM), (plot.left, plot.bottom + 1))


def draw_convergence(pg, screen, small, plot, judged) -> None:
    """Cumulative failures found per trial; flattens when the search has settled."""
    n = len(judged)
    if n < 2:
        msg = small.render("needs 2 trials", True, DIM)
        screen.blit(msg, msg.get_rect(center=plot.center))
        return
    cum, c = [], 0
    for i in judged:
        c += 1 if verdict(i) == "fail" else 0
        cum.append(c)
    ymax = max(4, c)
    body = pg.Rect(plot.left + 4, plot.top + 14, plot.width - 8, plot.height - 32)
    for g in (0.5, 1.0):
        y = body.bottom - int(body.height * g)
        pg.draw.line(screen, LINE, (body.left, y), (body.right, y))
    pts = [(body.left + int(body.width * k / (n - 1)), body.bottom - int(body.height * v / ymax)) for k, v in enumerate(cum)]
    stepped = []
    for k, pt in enumerate(pts):
        if k:
            stepped.append((pt[0], pts[k - 1][1]))
        stepped.append(pt)
    pg.draw.lines(screen, RED, False, stepped, 3)
    pg.draw.circle(screen, TEXT, pts[-1], 5)
    pg.draw.circle(screen, RED, pts[-1], 3)
    if c == 0:
        m_ = small.render(f"no failures in {n} tests", True, GREEN)
        screen.blit(m_, m_.get_rect(center=(body.centerx, body.top + body.height // 3)))
    axes(pg, screen, small, body, "trial 1", "fails", f"{ymax} fails", f"{judged[-1].get('experiment_id', n)}")


def draw_statespace(pg, screen, small, plot, judged) -> None:
    """Every trial as a point on the two most-varied input pins; green = pass, red x = fail."""
    rows = [(i.get("inputs") or {}, verdict(i), i) for i in judged[-300:]]
    rows = [r for r in rows if r[0]]
    if len(rows) < 2:
        msg = small.render("needs 2 trials", True, DIM)
        screen.blit(msg, msg.get_rect(center=plot.center))
        return
    names = list(rows[0][0].keys())

    def var(nm):
        vs = [float(r[0].get(nm, 0)) for r in rows]
        m = sum(vs) / len(vs)
        return sum((v - m) ** 2 for v in vs) / len(vs)

    nx, ny = sorted(names, key=var, reverse=True)[:2]
    body = pg.Rect(plot.left + 4, plot.top + 14, plot.width - 8, plot.height - 32)
    for g in (1 / 3, 2 / 3):
        pg.draw.line(screen, LINE, (body.left + int(body.width * g), body.top), (body.left + int(body.width * g), body.bottom))
        pg.draw.line(screen, LINE, (body.left, body.top + int(body.height * g)), (body.right, body.top + int(body.height * g)))
    vmax = 3.3

    def at(vals):
        x = body.left + int(body.width * min(1.0, float(vals.get(nx, 0)) / vmax))
        y = body.bottom - int(body.height * min(1.0, float(vals.get(ny, 0)) / vmax))
        return x, y

    for vals, v, _ in rows:
        x, y = at(vals)
        if v == "fail":
            pg.draw.line(screen, RED, (x - 6, y - 6), (x + 6, y + 6), 3)
            pg.draw.line(screen, RED, (x - 6, y + 6), (x + 6, y - 6), 3)
        else:
            pg.draw.circle(screen, GREEN, (x, y), 5)
    pg.draw.circle(screen, TEXT, at(rows[-1][0]), 10, 3)
    axes(pg, screen, small, body, nx, ny, f"{ny}", f"{nx} 3.3V")


def draw_bars(pg, screen, fonts, area, inputs) -> None:
    small, vf = fonts[2], (fonts[3] if len(fonts) > 3 else fonts[2])
    n = max(1, len(inputs))
    gap = max(2, area.width // (n * 6))
    bw = (area.width - gap * (n - 1)) // n
    label_h = small.get_height() + 2
    track_top, track_bot = area.top + vf.get_height() + 2, area.bottom - label_h
    for i, c in enumerate(inputs):
        x = area.left + i * (bw + gap)
        track = pg.Rect(x, track_top, bw, track_bot - track_top)
        pg.draw.rect(screen, BG, track, border_radius=3)
        frac = max(0.0, min(1.0, float(c.get("normalized") or 0)))
        if frac > 0:
            fh_ = max(2, int(track.height * frac))
            bad = c.get("working") is False
            pg.draw.rect(screen, RED if bad else BLUE, pg.Rect(x, track.bottom - fh_, bw, fh_), border_radius=3)
        v = vf.render(f"{float(c.get('value') or 0):.1f}", True, TEXT if frac > 0 else DIM)
        screen.blit(v, v.get_rect(midbottom=(x + bw // 2, track.top - 1)))
        pl = vf.render(str(c.get("pin") or c.get("name") or ""), True, DIM)
        screen.blit(pl, pl.get_rect(midtop=(x + bw // 2, track.bottom + 2)))
    if not inputs:
        msg = small.render("waiting for bridge...", True, DIM)
        screen.blit(msg, msg.get_rect(center=area.center))


def open_display(pg, driver: Optional[str], size: Optional[tuple[int, int]]):
    drivers = [driver] if driver else [None, "kmsdrm", "fbcon"]
    last = None
    for d in drivers:
        if d:
            os.environ["SDL_VIDEODRIVER"] = d
            if d == "fbcon":
                os.environ.setdefault("SDL_FBDEV", "/dev/fb1" if os.path.exists("/dev/fb1") else "/dev/fb0")
        elif "SDL_VIDEODRIVER" in os.environ and not driver:
            pass
        try:
            pg.display.quit()
            pg.display.init()
            flags = (pg.FULLSCREEN | pg.NOFRAME) if not size else 0
            screen = pg.display.set_mode(size or (0, 0), flags)
            return screen
        except Exception as exc:
            last = exc
    raise SystemExit(f"[screen] no usable display driver: {last}")


def main() -> int:
    ap = argparse.ArgumentParser(description="ChipCheck Pi bench display")
    ap.add_argument("--url", default="http://127.0.0.1:8001/api/results?limit=1000")
    ap.add_argument("--token", default=os.environ.get("CHIPCHECK_TOKEN"))
    ap.add_argument("--driver", default=None, help="SDL driver: x11, wayland, kmsdrm, fbcon")
    ap.add_argument("--size", default=None, help="WxH window instead of fullscreen")
    ap.add_argument("--fb", default=None, help="write straight to a framebuffer (e.g. /dev/fb1); auto if fb1 exists")
    ap.add_argument("--interval", type=float, default=10.0, help="seconds each screen stays up")
    ap.add_argument("--fps", type=int, default=20)
    ap.add_argument("--poll", type=float, default=0.15, help="seconds between bridge polls")
    ap.add_argument("--preview", default=None, help="render one frame to PNG and exit (no display)")
    ap.add_argument("--demo", action="store_true", help="with --preview: use sample data")
    ap.add_argument("--page", type=int, default=0, help="with --preview: which screen (0-7)")
    args = ap.parse_args()

    fbdev = args.fb
    # Default: a borderless full-screen window on the Pi desktop. X is then the only thing drawing on the TFT, so
    # nothing fights it (no flicker), and closing the window gives the normal desktop straight back.
    if not fbdev and not args.preview and not args.driver and os.path.exists("/tmp/.X11-unix/X0"):
        os.environ.setdefault("DISPLAY", ":0")
        os.environ.setdefault("XAUTHORITY", os.path.expanduser("~/.Xauthority"))
        args.driver = "x11"
    if args.preview or fbdev:
        os.environ["SDL_VIDEODRIVER"] = "dummy"
    import pygame as pg

    global PAGE_SECONDS, WALL_CLOCK_PAGES
    PAGE_SECONDS = args.interval
    WALL_CLOCK_PAGES = not args.preview
    pg.init()
    pg.mouse.set_visible(False)
    size = tuple(int(v) for v in args.size.lower().split("x")) if args.size else None

    fbfile = fb565 = None
    if fbdev:
        def fbinfo(name: str) -> str:
            with open(f"/sys/class/graphics/{os.path.basename(fbdev)}/{name}") as f:
                return f.read().strip()
        fw, fh = (int(v) for v in fbinfo("virtual_size").split(","))
        if int(fbinfo("bits_per_pixel")) != 16:
            raise SystemExit("[screen] only 16-bit (RGB565) framebuffers are supported")
        fbfile = open(fbdev, "r+b", buffering=0)
        fb565 = pg.Surface((fw, fh), 0, 16, (0xF800, 0x07E0, 0x001F, 0))
        screen = pg.Surface((fw, fh))
        poller = Poller(args.url, args.token, args.poll)
        poller.start()
        pg.mouse.set_visible(False)
        keep_panel_awake()
        print(f"[screen] drawing to {fbdev} {fw}x{fh}", flush=True)
    elif args.preview:
        screen = pg.Surface(size or (480, 320))
        poller = None
    else:
        screen = open_display(pg, args.driver, size)
        keep_panel_awake()
        print(f"[screen] window on {os.environ.get('DISPLAY')} {screen.get_size()}", flush=True)
        poller = Poller(args.url, args.token, args.poll)
        poller.start()

    w, h = screen.get_size()
    fonts = (
        pg.font.SysFont("dejavusans,liberationsans,arial", max(16, h // 12), bold=True),
        pg.font.SysFont("dejavusans,liberationsans,arial", max(15, h // 15), bold=True),
        pg.font.SysFont("dejavusansmono,liberationmono,couriernew", max(12, h // 24), bold=True),
        pg.font.SysFont("dejavusansmono,liberationmono,couriernew", max(10, h // 31), bold=True),
        pg.font.SysFont("dejavusans,liberationsans,arial", max(30, h // 6), bold=True),
    )

    if args.preview:
        data = None
        if args.demo:
            ch = [
                {"role": "input", "pin": f"D{i + 2}" if i < 12 else f"A{i - 10}",
                 "value": round(3.3 * f, 1), "normalized": f, "working": True}
                for i, f in enumerate([1, .8, .2, 0, .6, 1, .4, 0, .9, .3, 1, .5, 0, .7, .2, 1, .6])
            ]
            ch.append({"role": "output", "pin": "D10", "working": False})
            data = {"device_connected": True, "live_state": {"experiment_id": 7, "status": "RUNNING", "channels": ch},
                    "items": [{"experiment_id": i, "status": "RUNNING" if i == 7 else ("FAILED" if i == 3 else "COMPLETED"),
                               "metrics": {"output_working": 0 if i in (2, 5, 6) else 1},
                               "phase": "exploration" if i < 6 else "discovery", "duration_ms": 300 + i * 3,
                               "started_at": f"2026-12-16T10:37:{i:02d}.000000Z", "completed_at": f"2026-12-16T10:37:{i:02d}.300000Z",
                               "inputs": {f"D{k}": ((i * (0.3 + k * 0.17)) % 3.3) for k in range(2, 14)} | {f"A{k}": (i * 0.4 * k) % 3.3 for k in range(2, 7)}} for i in range(1, 15)]}
        if args.demo:
            import math
            HEALTH[:] = [(k, 9 + 6 * math.sin(k / 5), 58 + 6 * math.sin(k / 11) + k / 30) for k in range(-60, 0)]
        draw(pg, screen, fonts, data, 12.0 if data else None, args.page * PAGE_SECONDS + 0.1)
        pg.image.save(screen, args.preview)
        print(f"[screen] wrote {args.preview} ({w}x{h})")
        return 0

    clock = pg.time.Clock()
    seen, last_anim = -1, 0.0
    running = True
    while running:
        for ev in pg.event.get():
            if ev.type == pg.QUIT or (ev.type == pg.KEYDOWN and ev.key in (pg.K_ESCAPE, pg.K_q)):
                running = False
        now = time.monotonic()
        status = ((poller.data or {}).get("live_state") or {}).get("status")
        animating = status == "RUNNING" and int(now * 3) != int(last_anim * 3)
        if poller.stamp != seen or animating:
            seen, last_anim = poller.stamp, now
            draw(pg, screen, fonts, poller.data, poller.rtt_ms, now)
            if fbfile:
                fb565.blit(screen, (0, 0))
                fbfile.seek(0)
                fbfile.write(fb565.get_buffer().raw)
            else:
                pg.display.flip()
        clock.tick(args.fps)
    poller.stop = True
    pg.quit()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
