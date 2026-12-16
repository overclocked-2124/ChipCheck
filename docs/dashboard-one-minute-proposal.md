# Dashboard: audit and one-minute-understanding proposal

Status: proposal only, nothing implemented. Written 2026-12-16 from screenshots of the dashboard at 1024 px (dark theme) during a browser-simulation campaign.

## 1. What the page is today

The dashboard is about 6,650 px tall, which is roughly nine screens. From top to bottom it has 11 blocks:

1. Header: three device chips, links and theme.
2. Status card: "Testing pin D10 fails: first seen at test 1", four phase chips and four metric tiles.
3. Live 3D bench, with 17 pin cards underneath.
4. Run a campaign (controls), plus a test-count donut.
5. Fault profile: presets, blind mode and a custom rule.
6. Bench pins (a grid of pin names).
7. "Which levels turn the testing pin off": range bars per pin.
8. Test timeline.
9. Failing range dial.
10. Pin against pin.
11. Every test across 17 pins (parallel lines), then the test log.

A first-time viewer sees setup controls and six different charts of the same trials before seeing the answer. The page never says in one sentence what the project does.

## 2. Things to remove or move (please confirm each)

| # | Item | Problem | Proposed action |
|---|---|---|---|
| A | Failing range dial | Carries a "MUI X Missing license key" watermark across the chart (Premium component, no key). It also repeats the range bars in block 7. | Remove. |
| B | Test-count donut beside the controls | Repeats the phase chips in the status card (explore / replay / edge probes). | Remove. |
| C | Bench pins grid (block 6) | A list of 17 pin names already shown on the pin cards and the 3D bench. | Fold into the bench card as one line ("Testing pin D10, 17 inputs, source: browser simulation"). |
| D | Three device chips in the header | In simulation all three say "not used". | Replace with one status chip ("Simulation" / "Pi + Nano connected"). |
| E | Pin cards under the 3D bench | Each shows the same level three ways ("114/255", "1.48 V", "1.48 V eq"), and "V eq" is jargon. | Show one number (volts); codes on hover. |
| F | "Search 0" phase chip | Reads as a broken step in every run that fails early. | Hide phases with zero tests, or merge Explore and Search into "Find a failure". |
| G | Pin against pin and Every test across 17 pins | Expert views; dense for a newcomer. | Move into a collapsed "Analysis details" section (not removed). |
| H | Fault profile panel | Setup, not results; it is the second-largest block above the results. | Move into a collapsed "Bench setup" section next to the run controls. |
| I | Browser-simulation note: "Test values are random, the planner choice has no effect" | Honest, but it tells an audience the demo is fake. | Replace the random browser simulation with replays of recorded real runs (as `/algorithm` already does); then the note can say "Replay of a recorded run". |
| J | Console: a 404 for one resource and the MUI licence error (the Next "1 Issue" badge) | Noise during a demo. | Fix the 404; A removes the licence error. |

Not proposed for removal: the 3D bench (another session's work, and the strongest visual), the range bars (the clearest answer chart), the test timeline and the test log.

## 3. What research says makes a page graspable in one minute

- **Most important first, then context, then detail.** This is the ordering usually attributed to Stephen Few: highest-level insight at the top, trends that explain it next, granular items last. The most important element is the largest and sits upper left ([BI book, dashboard principles](https://ljkelly3141.github.io/bi-book/15.4-dashboard-design-principles.html); [insightsoftware](https://insightsoftware.com/blog/the-dos-and-donts-of-dashboard-design)).
- **The five-second test.** Show the page to someone new for five seconds, hide it, and ask for the main message; if they can't say it, the layout fails ([Domo](https://www.domo.com/de/learn/article/top-10-dashboard-design-mistakes-and-what-to-do-about-them); [ArcGIS: author effective dashboards](https://geo.fas.usda.gov/arcgis2/help/en/dashboards/11.1/reference/author-effective-dashboards.htm)).
- **Few alerts.** Limit how many warnings and notices compete for attention ([Domo](https://www.domo.com/de/learn/article/top-10-dashboard-design-mistakes-and-what-to-do-about-them)). Today a normal, expected failure is shown as a red alarm headline.
- **One hero object and three steps.** Explainer pages that land fast use one central visual and a short three-step "how it works" whose visual changes as you go ([three-step process pattern](https://wordpress.org/patterns/pattern/three-step-process-section/?view=1); [Flourish on scrollytelling](https://flourish.studio/blog/scrollytelling-examples/)).
- **Dashboards fail by showing data without the question** ([Why most dashboards fail, Berkeley](https://blogs.ischool.berkeley.edu/i247s13/files/2013/02/WhyMostDashboardsFail.pdf)). Here the question is "under which input levels does this chip fail?", and the page should say it.

## 4. Proposed first screen (one minute, no presenter)

Read top to bottom in about 60 seconds:

1. **One sentence (5 s).** "ChipCheck finds the exact input levels that make a chip fail, automatically, on a real Arduino Nano." Below it, one status line: running, finished or connected.
2. **Three-step strip (10 s).** 1 Try combinations until the chip fails → 2 Hold that failure and move one pin at a time → 3 Report the failing range of every pin. The current step is highlighted with live counts. This reuses the stepper from `/algorithm`.
3. **The answer card (15 s)**, large:
   - **Main line:** "Fails when D3 is 0.78–1.81 V, D7 is 1.68–2.72 V and A4 is 0.52–1.55 V. The other 14 pins don't matter."
   - **Efficiency line:** "Found in 172 tests; trying every level combination would take 256¹⁷."

   That comparison is the punchline. While a run is in progress, the card says what it is doing in plain words (the narration from `/algorithm`).
4. **The hero visual (20 s).** The 3D bench, captioned "Each light is a pin; the level is what the search is trying now." The range bars sit next to it as the result chart. A "See how the search works" button goes to `/algorithm`.
5. **Below the fold, collapsed:** Analysis details (timeline, pin against pin, every test, test log), and Bench setup (run controls, fault profile, pins).

Two extras for presenting:

- **Presentation mode** (`/?present`) replays a recorded real run automatically, with larger type and the setup sections hidden. No backend or hardware is needed, and nothing on screen says "random".
- **Plain words everywhere on the first screen:**
  - "output went dark (fail)" instead of "DUT_FAILURE";
  - "level" instead of "drive code";
  - no "V eq", "anchor" or "edge probe" above the fold.

## 5. How to check it worked

Before and after the change, run the five-second test with three people who have not seen the project. Then run a one-minute test: they answer "what does it do, what did it find, and how?". Success is all three answering all three questions without help.

## 6. Order of work, if approved

1. Removals A–F and J (small and safe).
2. Collapse G and H into sections.
3. Add the one-sentence header, the three-step strip and the answer card.
4. Replace the browser simulation with recorded runs (I) and add presentation mode.
5. Run the five-second and one-minute tests.
