# ECE 155 CSTR pH-Control Website: Progress Log

**NEXT STEP:** LIVE at https://phcstr.pages.dev (Cloudflare Pages, redeploy with `npx wrangler@4 pages deploy docs --project-name phcstr --branch main`; GitHub Pages mirror still up). Report PDF is on the site (built from src-assets/Team9_Final_Report.docx with LibreOffice). Report: all brackets filled, red highlights removed, footer says "Final report". Videos embedded. Stray Worker "phcstr" deleted (user approved); the account workers.dev subdomain "155--ite" remains (rename in dashboard if wanted).

**DEPLOY ROOT = `docs/`** (set GitHub Pages to serve /docs). The repo root holds the private sources (proposal PDF with emails) and must not be served.

Due: Sat 2026-12-12, 11:59 p.m. ET. Plain static HTML/CSS/JS, no build step, GitHub Pages. CDN: cdn.jsdelivr.net (three.js, Plotly, Prism).
Python tools are in a scratch venv (`/private/tmp/claude-501/s/515969743902/scratchpad/venv`, has pypdf, pillow, trimesh, numpy, fast-simplification). If it's gone, recreate it with `python3 -m venv <dir> && <dir>/bin/pip install pypdf pillow trimesh numpy`. System pip is PEP-668 locked.

## Checklist
- [x] Step 0: git init, initial commit, PROGRESS.md
- [x] Step 1: read docs + inventory (below)
- [x] 2.0 Asset copy (STLs to `assets/models/`, images to `assets/img/`)
- [x] 2.1 Hero + nav + footer (report link x3)
- [x] 2.2 Why feedback control
- [x] 2.3 Hardware: clickable SVG block diagram
- [x] 2.4 3D viewer (three.js + OrbitControls + STL dropdown)
- [x] 2.5 PCB STEP to GLB in the same viewer (or a styled placeholder)
- [x] 2.6 Controllers & results (benchmark table; no raw data exists)
- [x] 2.7 Demo video placeholder + photo gallery
- [x] 2.8 Firmware excerpt (NO firmware in folder, so placeholder)
- [x] 2.9 Team & acknowledgments
- [x] 3 Final QA (a11y, responsive, links), run `python3 -m http.server`

## Source of truth (Step 1 findings)
Documents in folder:
- `ECE 155 Project Proposal (5).pdf`: 46 pages. It holds the Proposal (p1-2), Milestone 1 (p3-21, 10/5), Milestone 2 (p22-32, 11/4), Milestone 3 (p33-43, 12/1), and **Demo Day Instructions (p44-46)**.
- `ECE155_Final_Submission_Guidelines_Fall2026.docx`: the website must have a clearly visible working report link. Suggested content: system/motivation, hardware, controllers + performance differences, photos/video, team/acks. It must keep physical vs simulated results distinct and stay consistent with the report.

Key facts (use ONLY these):
- Team: Philipos Alebachew (hardware/circuit assembly, component testing, firmware support, ran first integrated demo), Karis Ka (hardware/circuits, Arduino firmware, wrote test + first-demo firmware), Asaf Balaga (hardware design, procurement/integration, 3D CAD of tank + stirrer). Team 09.
- Plant: CSTR, 2 L chamber (M1-M3; proposal said 500 mL). Vinegar (acetic acid) + sodium bicarbonate. Overflow keeps V constant. Residence time τ = V/(q_a+q_b). Operating range pH 5.0-6.5 (titration curve less steep than near neutral).
- Sensors: DFRobot SEN0161-V2 analog pH kit, DS18B20 temperature (slope compensation). Probe modelled as first-order lag + delay. Probe read 0.25-0.5 pH low before rinse-and-blot + recalibration procedure.
- Controller HW: Arduino Nano; 0.96" SSD1306 OLED; serial 115200 baud for setpoint/commands/logging; 12 V 5 A supply + 5 V buck. Custom carrier PCB (user statement; STEP = `PCB21.step`).
- **ARCHITECTURE CHANGE:** M1-M3 text says the *base* pump (MOSFET) is the control input and acid is constant via the motor driver. The final system (user brief + Demo Day p44-45) is: **the PI controller drives the vinegar (acid) pump via MOSFET PWM; the NaHCO3 base pump (knob, NORMAL / +25%) and stirrer run at constant speed; the disturbance is base +25%** ("pH rises and the acid percentage goes up"). The site uses the FINAL architecture. The old M1/M2 diagrams (in the gallery) are captioned as earlier architecture.
- Controllers: M1 plan = proportional/threshold, then PI/PID; M2/M3 = PI (integral removes steady-state error from continuous feed; control window longer than probe delay; conservative gains). Implemented & tested: threshold batch dosing demo (cup, not reactor; reached target, OLED "TARGET REACHED", Final pH 7.59 visible in photo). Final: PI, `mode pi`.
- Demo Day settings: `sp 6.0`, `iset 0.35`, `mode pi`; if oscillating, `kp 0.3`. Commands: enterph/calph/exitph (2-pt cal pH 7 & 4), test dist, noise 0.1, stop, clear, status. FAULT handling. RMS window = 5 min.
- Objectives (M1 tentative): (1) Steady-state: mean err <0.05 pH, RMS <0.1 pH over 10-min window; (2) Disturbance: peak <0.5 pH, recover to ±0.1 within 2 residence times, step +25%, compare controller off; (3) Setpoint response: settle ±0.1 within 2 τ, overshoot <0.2 pH, steps 5.0→5.5 & 6.0→6.5; (4) Noise: RMS increase <50% at ±0.1 pH injected noise; (5) Repeatability: spread <20% of mean over 3 trials.
- Demo Day updated targets: Regulation RMS < 0.10 (5-min window); Disturbance peak < 0.5, recovery < 10 min; Noise ±0.1 injected.
- **NO measured closed-loop results, final Kp/Ki, residence time, flow rates, raw data, or firmware exist in the folder.** M3 §C "Initial control experimenting" is blank.
- Video 1 (M2 first integrated dosing demo) is the same clip as YouTube Test 1 (paK8r96sSHo). Do not link the Google Drive copy (user request).

## Inventory
STLs (all < 5 MB, so no decimation needed): `Bearing cap.stl` 0.57 MB, `body-lid gasket.stl` 0.25, `CSTR Housing.stl` 0.19, `downgasket.stl` 0.58, `HBase.stl` 0.14, `HLid.stl` 0.04, `inner bearing lid gasket.stl` 0.48, `Lid2_The Chimney.stl` 0.13, `Lid2_The Lid.stl` 0.66, `Motor Coupler.stl` 0.08, `outer bearing lid gasket.stl` 0.38, `Reactor_Body.stl` 1.49, `Stirring.stl` 1.16.
PCB: `PCB21.step` 10.6 MB.
Photos: none as loose files. 10 unique images embedded in the PDF (extracted to scratch `pdfimg/`): block diagram (M1 Fig 1), hardware loop diagram (Fig 2), 2D tank sketch (Fig 3), CAD render (Fig 4), OLED "TARGET REACHED" breadboard (Fig 5), breadboard+buck (Fig 6), cup dosing setup w/ pump+probe (Fig 7/video still), plus an email screenshot + training confirmation (NOT for the site: personal info).
Data: none. Firmware: none (`ph_cstr_controller.ino` referenced but not present). Videos: none locally (Drive link above). Final report PDF: **not present**, so link to `assets/report/ECE155_CSTR_Final_Report.pdf`.

## Open TODOs for the user
- Add final report PDF at `assets/report/ECE155_CSTR_Final_Report.pdf`.
- Measured results for every objective (+ trials), final Kp/Ki/sample period/control window, residence time, flow rates.
- Logged CSV data (would enable Plotly charts).
- `ph_cstr_controller.ino` for the firmware section.
- YouTube demo video link; photos of the final assembled reactor + custom PCB.
- Privacy: the proposal PDF in the repo root contains student emails. Don't deploy it publicly (consider removing it from the repo before pushing to GitHub Pages).
- Confirm the reactor volume (2 L per milestones) and acknowledgments list.

## Log
- Step 0/1: git init (nested repo; the home dir is also a git repo), initial commit of source files. Read both docs, extracted images, wrote this file.
- Step 2 (all sections) done. Files: docs/index.html, docs/css/style.css, docs/js/main.js (diagram explanations + lightbox), docs/js/viewer.js (three@0.170.0 import map, STL+GLB, lazy load).
- Design skill: design-taste-frontend. Read: engineering project page for graders; dials 5/3/5; Geist Sans/Mono via @fontsource on jsdelivr; one accent #b93d0b (dark #fb8a4c); auto light/dark; no em-dashes.
- PCB: converted with `uv run --python 3.12 --with cascadio` (cascadio.step_to_glb, tol_linear 0.1) to docs/assets/models/pcb.glb (3.2 MB). It is in the viewer dropdown ("Electronics"), and the "View the PCB in 3D" button selects it.
- STLs are all < 5 MB, so none were decimated. They were copied with kebab-case names.
- Plotly is NOT loaded because no raw data exists. If CSVs arrive, add Plotly charts in #results.
- Firmware: Prism loaded with a [TODO] code block, plus a table of documented serial commands. No code was invented.
- Number discipline: iset 0.35 / kp 0.3 are shown only as literal Demo Day commands, not as gains. All measured cells are [TODO] with status "Not yet reported". "Final pH 7.59" (from a photo) was deliberately not used.
- Extra TODOs: confirm the Drive video is shared as "anyone with link"; confirm the report describes the acid-pump architecture (M3 text still says base pump); confirm DS18B20 is in the final build; explain what `iset` sets; write the PCB description; add report section numbers.
- Step 3 QA (Chrome, dark mode, 1456px + 390px iframe): no console errors. The reactor STL loads upright (the -90deg X rotation is correct) and the PCB GLB loads. Diagram click/keyboard state works; the lightbox and gallery work; 4 report links. Fixes made: diagram label collisions, stirrer wired to the CSTR, OLED connected to the controller, camera framing 0.8, firmware grid overflow on mobile (Prism pre specificity), ?v=2 cache-busting on CSS/JS, and evidence tags reworded ("Runs on hardware", baseline "[TODO: confirm it was run]") so nothing implies results that aren't documented. Removed the unused PCB placeholder. Light mode was not visually checked (same CSS variables).
- Post-QA (advisor review): reworded plan-as-fact sentences (probe lag model, PI tuning, filtering, sensor offset, PCB description, "every printed part"), each now marked as design intent or [TODO: confirm]. Mobile viewer is 50vh. Light mode checked: looks fine. The proposal PDF + guidelines docx were moved to src-assets/ (gitignored) and untracked, but they are STILL IN HISTORY (commit a747fa6). A history rewrite (git-filter-repo) is pending the user's OK, before any public push.
- Published: the private docs were stripped from history with git-filter-repo (with user approval), then pushed to a public repo with Pages enabled from /docs. Live checks: page, CSS/JS, STL, GLB, and images all return 200; no console errors; the viewer works. Report PDF 404 (not added yet). The proposal is not in the repo.
- Poster + photos (user added `poster ting.pdf` and 4 device photos; originals moved to ignored src-assets/; web copies resized to 1600px and EXIF/GPS stripped). The poster has NO measured results either. Facts taken from the poster: final arch (acid pump on D10, constant base via driver knob), DS18B20 confirmed, 2 s averaging, 10 s window, u = Kp e + Ki Σ e Δt with 0<=u<=1, e = pH - pH_sp, anti-windup; final 3 objectives (|mean|<0.05 & RMS<0.10 over rolling 5 min at pH 6.0; peak<0.5 & recovery within ±0.1 held 30 s within 10 min after base +25%; noise: RMS of TRUE pH increase <50% with ±0.1 injected); PCB schematic pins (A0 pH, D2 temp w/ 4.75k, D4 OLED_RST, I2C OLED, D6 stir, D9 base, D10 acid). Added: hero photo, PCB schematic/layout/3D figures, "The finished reactor" gallery (3 photos, CAD assembly/section/enclosure, poster, final diagrams).
- Team number confirmed by user: Team 09.
- RESOLVED: setpoint response and repeatability are back in the benchmark table, since the final firmware maps `step X` to objective 3 and `run N` to objective 5.
- Firmware (user pasted the final sketch): saved verbatim at docs/assets/firmware/ph_cstr_controller.ino (download link); the controlUpdate() excerpt is shown with Prism. Gains are firmware defaults (Kp 0.50, Ki 0.002, Ti 250 s, window 10 s, 10x200 ms averaging, 250 ms min pulse). iset = integral preload. Modes: pi / open (fixed duty, the baseline) / bang (50% if e > 0.05). Gain scheduling was not implemented. ACID_ML_PER_MIN = 70 is a firmware PLACEHOLDER ("MEASURE this"), not a measurement.
- User: no hardware benchmark data exists (the reactor was disassembled). The table now says "Not tested" for hardware, plus a "Simulated (PI, model)" column filled live by js/sim.js.
- Simulation (js/sim.js): firmware logic ported (ADC 10-bit, avg 10, noise after avg, PI + anti-windup, time-proportioning, min pulse, firmware test metrics: reg settle 120 s + 600 s record, dist recovery = band held 30 s, step). Plant = CSTR charge-balance model (acetate, carbonate, Na), probe lag + dead time. Defaults are ASSUMED: V 2 L, base 30 mL/min 0.10 M, vinegar 0.09 M (chosen once so the steady duty is ~35%, matching iset 0.35), Qa 70 mL/min, probe lag 8 s, dead time 5 s. Not tuned to pass. Default results: PI peak 0.04 (never leaves band), open loop drifts +0.15 and does not recover; step 6.0->6.5 settles in 15.9 min; noise RMS +7%. Plotly basic is lazy-loaded.
- The report should include or reference the simulation and label it as a model (consistency with the site).
- 3D assembly (js/viewer.js rewritten): "Full assembly" is the default view (14 parts incl. PCB), with an Assembled/Exploded slider, CSS2D labels (hidden when assembled unless highlighted), a clickable legend, and highlighting. Placement: body + body-lid gasket in the shared CAD frame; lid/chimney +119.2 (lid flange underside z=-3 onto gasket top 116.2); small parts placed by eye from the section view; PCB GLB scaled x1000 (meters) inside the housing; cstr-housing omitted from the assembly (duplicates hbase+hlid) but kept in the single-part list. The shaft is drawn as a reference cylinder (bought part). Captioned as approximate.
- Report draft received (src-assets/Team9_Final_Report_Draft.docx, gitignored; not published). Site aligned to it: PI "ran on the breadboard, not tested in the reactor"; Demo Day (Dec 8) PCB assembly failed (report 7.2/8.3); added "What we measured" (M2 batch: 9 readings 7.54-7.59 vs 7.70, mean err -0.144, RMS 0.145, SD 0.017; report 7.1); criteria now use the report's 2tau for recovery and settling, steps 5.0->5.5 and 6.0->6.5, repeatability = sample SD < 20% of mean; simulation labeled supplementary; team contributions copied from the report; report section numbers added. Open: 4.75k (site, from the PCB schematic) vs 4.7k (report/firmware) pull-up; report does not mention the simulation.

- Report: filled gaps from user answers (acid on D10; gains never changed; no calibration record), URL and schematic link, new Section 7.4 simulation (supplementary). Pull-up confirmed 4.7k (site fixed). Deployed to Cloudflare Pages project phcstr.
