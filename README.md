# pH-Regulating CSTR: ECE 155 Final Project

Project website for our ECE 155 (Systems and Control, Fall 2026) final project: a 3D-printed continuous stirred-tank reactor with closed-loop pH control on an Arduino Nano.

Team: Philipos Alebachew, Karis Ka, Asaf Balaga.

- Website: served by GitHub Pages from the `docs/` folder.
- Final report: `docs/assets/report/ECE155_CSTR_Final_Report.pdf`
- CAD: STL parts and the PCB STEP file are in the repository root; web copies are in `docs/assets/models/`.

Run locally: `cd docs && python3 -m http.server 8155`, then open http://localhost:8155/.

## Public site (Cloudflare Pages)

Main shareable link: https://phcstr.pages.dev (Cloudflare Pages project `phcstr`).
GitHub Pages still serves the same files as a mirror.
Cloudflare does not rebuild on push. After changing `docs/`, redeploy:

    npx wrangler@4 pages deploy docs --project-name phcstr --branch main
