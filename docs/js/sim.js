// SIMULATION (model, not measured data).
// Controller logic is ported from ph_cstr_controller.ino (samplePH, controlUpdate,
// updateTest/bandHeld). The plant is a perfectly mixed constant-volume tank with
// acetic acid, sodium bicarbonate and water; pH comes from the charge balance.
// All plant parameters are assumptions exposed as sliders.
(function () {
  "use strict";

  // ---------- Chemistry (25 C) ----------
  var KA = Math.pow(10, -4.76);   // acetic acid
  var K1 = Math.pow(10, -6.35);   // carbonic acid, first
  var K2 = Math.pow(10, -10.33);  // bicarbonate
  var KW = 1e-14;
  // Charge balance: Na + H = OH + Ac- + HCO3- + 2 CO3--. f increases with H.
  function phFromState(A, C, Na) {
    var lo = -13, hi = -1; // log10 H
    for (var i = 0; i < 60; i++) {
      var m = (lo + hi) / 2, h = Math.pow(10, m);
      var d = h * h + K1 * h + K1 * K2;
      var f = Na + h - KW / h - A * KA / (KA + h) - C * (K1 * h + 2 * K1 * K2) / d;
      if (f > 0) hi = m; else lo = m;
    }
    return -(lo + hi) / 2;
  }

  // ---------- Firmware constants (from the sketch) ----------
  var SAMPLE = 0.2, NS = 10, MIN_ON = 0.25, BAND = 0.10, HOLD = 30, REG_SETTLE = 120, REG_WIN = 600;
  var TIMEOUT = 2700, NEUTRAL_MV = 1500.0, ACID_MV = 2032.44, BANG_DB = 0.05, BANG_DUTY = 0.5;
  function phToMv(p) { return NEUTRAL_MV + (p - 7) * (NEUTRAL_MV - ACID_MV) / 3; }
  function mvToPh(mv) { return 7 + 3 * (mv - NEUTRAL_MV) / (NEUTRAL_MV - ACID_MV); }
  function adc(mv) { var r = Math.floor(mv / 5000 * 1024); r = Math.max(0, Math.min(1023, r)); return r / 1024 * 5000; }
  function clamp(x, a, b) { return Math.min(b, Math.max(a, x)); }
  function rng(seed) { return function () { seed |= 0; seed = seed + 0x6D2B79F5 | 0; var t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }

  // ---------- Steady state ----------
  function ssState(p, u, baseMult) {
    var qa = u * p.Qa, qb = p.qb * (baseMult || 1), q = qa + qb;
    return { A: qa * p.ca / q, C: qb * p.cb / q, Na: qb * p.cb / q };
  }
  function ssDuty(p, sp) { // duty that holds pH = sp (pH falls as duty rises)
    var lo = 0, hi = 1;
    var s1 = ssState(p, 1); if (phFromState(s1.A, s1.C, s1.Na) > sp) return null;
    for (var i = 0; i < 50; i++) {
      var m = (lo + hi) / 2, s = ssState(p, m);
      if (phFromState(s.A, s.C, s.Na) > sp) lo = m; else hi = m;
    }
    return (lo + hi) / 2;
  }

  // ---------- One run ----------
  // opts: mode 'pi'|'open'|'bang', T (s), noise, seed, events [{t, sp?, baseMult?}]
  function run(p, opts) {
    var sp = 6.0, baseMult = 1, uStar = ssDuty(p, sp);
    if (uStar === null) return { error: "With these settings even 100% acid cannot bring pH down to 6.0." };
    var st = ssState(p, uStar), ph0 = phFromState(st.A, st.C, st.Na);
    var A = st.A, C = st.C, Na = st.Na;
    var dly = Math.max(1, Math.round(p.td / SAMPLE)), dbuf = [], probe = ph0;
    for (var i = 0; i < dly; i++) dbuf.push(ph0);
    var mvBuf = [], bi = 0; for (i = 0; i < NS; i++) mvBuf.push(adc(phToMv(ph0)));
    var I = opts.mode === "pi" ? uStar : 0, u = 0, P = 0, winStart = 0, onS = 0, next = 0;
    var openDuty = uStar; // like the firmware's 'hold' command: fixed at the duty that was holding pH 6
    var rand = rng(opts.seed || 7), ev = (opts.events || []).slice(), log = { t: [], ph: [], seen: [], tank: [], u: [], sp: [] };
    var phTrue = ph0, phSeen = ph0, n = Math.round(opts.T / SAMPLE), acidML = 0;
    for (var k = 0; k <= n; k++) {
      var t = k * SAMPLE;
      while (ev.length && ev[0].t <= t + 1e-9) { var e0 = ev.shift(); if (e0.sp != null) sp = e0.sp; if (e0.baseMult != null) baseMult = e0.baseMult; }
      // sampling: 10-bit ADC, 10-sample moving average, then injected noise (samplePH)
      mvBuf[bi] = adc(phToMv(probe)); bi = (bi + 1) % NS;
      var s = 0; for (i = 0; i < NS; i++) s += mvBuf[i];
      phTrue = mvToPh(s / NS);
      phSeen = phTrue + opts.noise * ((Math.floor(rand() * 2001) - 1000) / 1000);
      // control decision every window (controlUpdate)
      if (t + 1e-9 >= next) {
        var e = phSeen - sp;
        if (opts.mode === "pi") {
          P = p.kp * e;
          var Inew = clamp(I + p.ki * e * p.win, 0, 1), uTry = P + Inew;
          var windup = (uTry > 1 && e > 0) || (uTry < 0 && e < 0);
          if (!windup) I = Inew;
          u = clamp(P + I, 0, 1);
        } else if (opts.mode === "open") u = openDuty;
        else u = e > BANG_DB ? BANG_DUTY : 0;
        onS = u * p.win; if (onS < MIN_ON) onS = 0;
        winStart = t; next = t + p.win;
      }
      var acidOn = (t - winStart) < onS - 1e-9;
      if (k % 5 === 0) { log.t.push(t); log.ph.push(phTrue); log.seen.push(phSeen); log.tank.push(phFromState(A, C, Na)); log.u.push(u); log.sp.push(sp); }
      // plant: constant volume, outflow = inflow (Euler step, flows in L/s)
      var qa = acidOn ? p.Qa : 0, qb = p.qb * baseMult, q = qa + qb, f = SAMPLE / p.V;
      A += f * (qa * p.ca - q * A); C += f * (qb * p.cb - q * C); Na += f * (qb * p.cb - q * Na);
      acidML += qa * SAMPLE * 1000;
      // probe: dead time then first-order lag
      dbuf.push(phFromState(A, C, Na)); var delayed = dbuf.shift();
      probe += SAMPLE / p.tp * (delayed - probe);
    }
    return { log: log, uStar: uStar, tau: p.V / ((uStar * p.Qa + p.qb)) / 60, acidML: acidML };
  }

  // ---------- Firmware test metrics on the 1 Hz log (updateTest) ----------
  function idx(log, t0) { for (var i = 0; i < log.t.length; i++) if (log.t[i] >= t0 - 1e-6) return i; return log.t.length; }
  function distTest(log, t0) {
    var peak = 0, left = false, inB = false, since = 0, i0 = idx(log, t0);
    for (var i = i0; i < log.t.length; i++) {
      var t = log.t[i], e = log.ph[i] - log.sp[i];
      if (t - t0 >= TIMEOUT) break;
      if (Math.abs(e) > Math.abs(peak)) peak = e;
      if (!left) { if (Math.abs(e) > BAND) { left = true; inB = false; } }
      else if (Math.abs(e) <= BAND) { if (!inB) { inB = true; since = t; } if (t - since >= HOLD) return { peak: peak, rec: since - t0 }; }
      else inB = false;
    }
    return { peak: peak, rec: left ? null : 0 };
  }
  function regTest(log, t0) {
    var inB = false, since = 0, rec = false, start = 0, sum = 0, sq = 0, n = 0, i0 = idx(log, t0);
    for (var i = i0; i < log.t.length; i++) {
      var t = log.t[i], e = log.ph[i] - log.sp[i];
      if (!rec) {
        if (Math.abs(e) <= BAND) { if (!inB) { inB = true; since = t; } if (t - since >= REG_SETTLE) { rec = true; start = t; } } else inB = false;
      } else { sum += e; sq += e * e; n++; if (t - start >= REG_WIN) break; }
    }
    return n ? { mean: sum / n, rms: Math.sqrt(sq / n), n: n } : null;
  }
  function stepTest(log, t0, dir) {
    var os = 0, inB = false, since = 0, i0 = idx(log, t0);
    for (var i = i0; i < log.t.length; i++) {
      var t = log.t[i], e = log.ph[i] - log.sp[i];
      if (t - t0 >= TIMEOUT) break;
      os = Math.max(os, e * dir);
      if (Math.abs(e) <= BAND) { if (!inB) { inB = true; since = t; } if (t - since >= HOLD) return { os: os, settle: since - t0 }; } else inB = false;
    }
    return { os: os, settle: null };
  }

  // ---------- Parameters / UI ----------
  var DEFS = [
    ["V", "Tank volume", 0.5, 3, 0.1, 2.0, "L", "Milestone design: 2 L chamber with overflow"],
    ["qb", "Base feed flow", 10, 60, 1, 30, "mL/min", "Assumed (never measured)"],
    ["cb", "Base concentration (NaHCO₃)", 0.02, 0.3, 0.01, 0.10, "mol/L", "Assumed"],
    ["ca", "Vinegar feed concentration", 0.02, 0.3, 0.005, 0.09, "mol/L", "Assumed; chosen so pH 6.0 needs about 35% acid duty, matching iset 0.35"],
    ["Qa", "Acid pump flow while on", 20, 120, 1, 70, "mL/min", "Firmware placeholder ACID_ML_PER_MIN (marked 'MEASURE this')"],
    ["tp", "Probe time constant", 1, 30, 1, 8, "s", "Assumed"],
    ["td", "Mixing + probe dead time", 0, 30, 1, 5, "s", "Assumed"],
    ["kp", "Kp", 0, 2, 0.05, 0.50, "duty/pH", "Firmware default"],
    ["ki", "Ki", 0, 0.01, 0.0005, 0.002, "duty/(pH·s)", "Firmware default (Ti = 250 s)"],
    ["win", "Control window", 2, 60, 1, 10, "s", "Firmware default"],
    ["dist", "Disturbance: base feed increase", 0, 60, 5, 25, "%", "Objective 2 test"]
  ];
  function params() {
    var p = {};
    DEFS.forEach(function (d) { p[d[0]] = parseFloat(document.getElementById("sp-" + d[0]).value); });
    p.qb = p.qb / 60000; p.Qa = p.Qa / 60000; // mL/min -> L/s
    return p;
  }
  function fmt(x, d) { return x == null ? "n/a" : (Math.round(x * Math.pow(10, d)) / Math.pow(10, d)).toFixed(d); }
  function mins(s) { return s == null ? "not recovered" : fmt(s / 60, 1) + " min"; }
  function verdict(ok) { return '<span class="st ' + (ok ? "ok" : "no") + '">' + (ok ? "Meets target (sim)" : "Misses target (sim)") + "</span>"; }

  var scenario = "dist", results = {};
  function compute() {
    var p = params(), D = 300, err = null;
    var dm = 1 + p.dist / 100;
    var R = {};
    ["pi", "open", "bang"].forEach(function (m) {
      R[m] = run(p, { mode: m, T: 2700, noise: 0, events: [{ t: D, baseMult: dm }] });
      if (R[m].error) err = R[m].error;
    });
    if (err) return { error: err };
    R.clean = run(p, { mode: "pi", T: 900, noise: 0 });
    R.noisy = run(p, { mode: "pi", T: 900, noise: 0.1, seed: 11 });
    R.step = run(p, { mode: "pi", T: 3000, noise: 0, events: [{ t: 120, sp: 6.5 }] });
    R.D = D;
    R.m = {
      dist: { pi: distTest(R.pi.log, D), open: distTest(R.open.log, D), bang: distTest(R.bang.log, D) },
      reg: regTest(R.clean.log, 0), regN: regTest(R.noisy.log, 0),
      step: stepTest(R.step.log, 120, 1),
      stepPeak: Math.max.apply(null, R.step.log.ph.map(function (y, i) { return R.step.log.t[i] >= 120 ? y - R.step.log.sp[i] : 0; }))
    };
    return R;
  }

  function fillTables(R) {
    var info = document.getElementById("sim-info"), box = document.getElementById("sim-metrics");
    if (R.error) { info.textContent = R.error; box.innerHTML = ""; return; }
    info.innerHTML = "Steady acid duty at pH 6.0: <strong>" + fmt(R.pi.uStar * 100, 0) + "%</strong>. Residence time V/q: <strong>" + fmt(R.pi.tau, 1) + " min</strong>.";
    var m = R.m, tau = R.pi.tau, rows = "";
    if (scenario === "dist") {
      [["pi", "PI (final)"], ["open", "Open loop, duty held"], ["bang", "On/off (bang)"]].forEach(function (k) {
        var d = m.dist[k[0]];
        rows += "<tr><th scope='row'>" + k[1] + "</th><td>" + fmt(Math.abs(d.peak), 2) + " pH</td><td>" + (d.rec === 0 ? "never left band" : mins(d.rec)) + "</td><td>" + verdict(Math.abs(d.peak) < 0.5 && d.rec != null && d.rec < 2 * tau * 60) + "</td></tr>";
      });
      box.innerHTML = "<table class='bench sim-tab'><caption>Simulated disturbance test: base feed +" + document.getElementById("sp-dist").value + "% at t = 5 min</caption><thead><tr><th scope='col'>Controller</th><th scope='col'>Peak deviation</th><th scope='col'>Recovery (&plusmn;0.1 held 30 s)</th><th scope='col'>vs. target (peak &lt; 0.5, recovery &lt; 2&tau; = " + fmt(2 * tau, 0) + " min)</th></tr></thead><tbody>" + rows + "</tbody></table>";
    } else if (scenario === "noise") {
      var a = m.reg, b = m.regN, inc = a && b ? (b.rms / a.rms - 1) * 100 : null;
      box.innerHTML = "<table class='bench sim-tab'><caption>Simulated regulation test (firmware 'test reg': settle 2 min in band, record 10 min), true pH</caption><thead><tr><th scope='col'>Injected noise</th><th scope='col'>Mean error</th><th scope='col'>RMS error</th></tr></thead><tbody>" +
        "<tr><th scope='row'>None</th><td>" + (a ? fmt(a.mean, 3) : "n/a") + "</td><td>" + (a ? fmt(a.rms, 3) : "n/a") + "</td></tr>" +
        "<tr><th scope='row'>&plusmn;0.1 pH</th><td>" + (b ? fmt(b.mean, 3) : "n/a") + "</td><td>" + (b ? fmt(b.rms, 3) : "n/a") + "</td></tr></tbody></table>" +
        "<p class='small'>RMS increase with noise: <strong>" + (inc == null ? "n/a" : fmt(inc, 0) + "%") + "</strong> (target &lt; 50%). The no-noise RMS is set mostly by the 10-bit ADC step (about 0.03 pH), so the percentage is sensitive.</p>";
    } else {
      var st = m.step;
      box.innerHTML = "<table class='bench sim-tab'><caption>Simulated setpoint step 6.0 &rarr; 6.5 (up: the controller can only stop acid and wait for the base feed)</caption><thead><tr><th scope='col'>Overshoot (firmware, until settled)</th><th scope='col'>Settling (&plusmn;0.1 held 30 s)</th><th scope='col'>Highest pH over the full 50 min</th><th scope='col'>Target: settle &lt; 2&tau; = " + fmt(2 * tau, 0) + " min, overshoot &lt; 0.2</th></tr></thead><tbody><tr><td>" + fmt(st.os, 2) + " pH</td><td>" + mins(st.settle) + "</td><td>" + fmt(6.5 + m.stepPeak, 2) + " (" + (m.stepPeak > 0 ? "+" : "") + fmt(m.stepPeak, 2) + ")</td><td>" + verdict(st.os < 0.2 && st.settle != null && st.settle / 60 < 2 * tau) + "</td></tr></tbody></table><p class='small'>Like <code>step X</code> on the board, the test stops scoring once pH has held the band for 30 s. After that, the slow integral can still drift pH past 6.5, which the last column shows.</p>";
    }
    // benchmark table column
    function put(id, html) { var el = document.getElementById(id); if (el) el.innerHTML = html; }
    var dpi = m.dist.pi;
    put("simb-reg", m.reg ? "mean " + fmt(m.reg.mean, 3) + ", RMS " + fmt(m.reg.rms, 3) + " pH" : "n/a");
    put("simb-dist", "peak " + fmt(Math.abs(dpi.peak), 2) + " pH, " + (dpi.rec === 0 ? "never left the &plusmn;0.1 band" : "recovery " + mins(dpi.rec)));
    put("simb-step", "overshoot " + fmt(m.step.os, 2) + " pH, settling " + mins(m.step.settle));
    put("simb-noise", m.reg && m.regN ? "RMS +" + fmt((m.regN.rms / m.reg.rms - 1) * 100, 0) + "%" : "n/a");
  }

  // ---------- Chart ----------
  var plotlyReady = null;
  function loadPlotly() {
    if (plotlyReady) return plotlyReady;
    plotlyReady = new Promise(function (res, rej) {
      var s = document.createElement("script");
      s.src = "https://cdn.jsdelivr.net/npm/plotly.js-basic-dist-min@2.35.2/plotly-basic.min.js";
      s.onload = res; s.onerror = rej; document.head.appendChild(s);
    });
    return plotlyReady;
  }
  function css(v) { return getComputedStyle(document.documentElement).getPropertyValue(v).trim(); }
  function draw(R) {
    var el = document.getElementById("sim-chart");
    if (R.error || !window.Plotly) return;
    var acc = css("--accent"), mut = css("--muted"), txt = css("--text"), line = css("--line");
    var tr = [], L, tm = function (log) { return log.t.map(function (x) { return x / 60; }); };
    function band(log) {
      var t = tm(log);
      tr.push({ x: t, y: log.sp.map(function (s) { return s + BAND; }), mode: "lines", line: { width: 0 }, hoverinfo: "skip", showlegend: false });
      tr.push({ x: t, y: log.sp.map(function (s) { return s - BAND; }), mode: "lines", line: { width: 0 }, fill: "tonexty", fillcolor: "rgba(127,127,127,0.15)", name: "±0.1 band", hoverinfo: "skip" });
      tr.push({ x: t, y: log.sp, mode: "lines", line: { color: mut, width: 1, dash: "dot" }, name: "Setpoint" });
    }
    var title;
    if (scenario === "dist") {
      L = R.pi.log; band(L);
      tr.push({ x: tm(R.open.log), y: R.open.log.ph, name: "Open loop (held)", line: { color: mut, width: 1.5 } });
      tr.push({ x: tm(R.bang.log), y: R.bang.log.ph, name: "On/off (bang)", line: { color: txt, width: 1.2, dash: "dash" } });
      tr.push({ x: tm(L), y: L.ph, name: "PI (final)", line: { color: acc, width: 2.2 } });
      tr.push({ x: tm(L), y: L.u.map(function (x) { return x * 100; }), name: "PI duty", yaxis: "y2", line: { color: acc, width: 1.5, shape: "hv" }, showlegend: false });
      title = "Base feed +" + document.getElementById("sp-dist").value + "% at t = 5 min";
    } else if (scenario === "noise") {
      L = R.noisy.log; band(L);
      tr.push({ x: tm(L), y: L.seen, name: "pH the controller sees (noisy)", line: { color: mut, width: 0.8 }, opacity: 0.6 });
      tr.push({ x: tm(R.clean.log), y: R.clean.log.ph, name: "True pH, no noise", line: { color: txt, width: 1.2, dash: "dash" } });
      tr.push({ x: tm(L), y: L.ph, name: "True pH, ±0.1 noise", line: { color: acc, width: 2 } });
      tr.push({ x: tm(L), y: L.u.map(function (x) { return x * 100; }), name: "Duty", yaxis: "y2", line: { color: acc, width: 1.5, shape: "hv" }, showlegend: false });
      title = "Holding pH 6.0 with ±0.1 pH noise injected";
    } else {
      L = R.step.log; band(L);
      tr.push({ x: tm(L), y: L.ph, name: "PI (final)", line: { color: acc, width: 2.2 } });
      tr.push({ x: tm(L), y: L.u.map(function (x) { return x * 100; }), name: "Duty", yaxis: "y2", line: { color: acc, width: 1.5, shape: "hv" }, showlegend: false });
      title = "Setpoint step 6.0 → 6.5 at t = 2 min";
    }
    var ax = { gridcolor: line, zerolinecolor: line, linecolor: line, tickfont: { color: mut }, titlefont: { color: mut } };
    var layout = {
      title: { text: "SIMULATED: " + title, font: { size: 14, color: txt }, x: 0, xanchor: "left" },
      paper_bgcolor: "rgba(0,0,0,0)", plot_bgcolor: "rgba(0,0,0,0)", font: { family: "Geist Sans, system-ui, sans-serif", color: txt },
      margin: { l: 56, r: 16, t: 44, b: 44 }, hovermode: "x unified",
      legend: { orientation: "h", y: -0.16, font: { size: 12 } },
      xaxis: Object.assign({ title: { text: "Time (min)" }, anchor: "y2" }, ax),
      yaxis: Object.assign({ title: { text: "pH" }, domain: [0.36, 1] }, ax),
      yaxis2: Object.assign({ title: { text: "Acid duty (%)" }, domain: [0, 0.26], range: [0, 105] }, ax)
    };
    Plotly.react(el, tr, layout, { responsive: true, displaylogo: false, modeBarButtonsToRemove: ["select2d", "lasso2d"] });
  }

  // ---------- Wire up ----------
  function render() {
    var R = compute(); results = R; fillTables(R);
    loadPlotly().then(function () { draw(R); }).catch(function () { document.getElementById("sim-chart").textContent = "Chart library failed to load."; });
  }
  function init() {
    var grid = document.getElementById("sim-params");
    if (!grid) return;
    DEFS.forEach(function (d) {
      var w = document.createElement("div"); w.className = "sim-p";
      w.innerHTML = "<label for='sp-" + d[0] + "'>" + d[1] + " <output id='so-" + d[0] + "'></output></label>" +
        "<input type='range' id='sp-" + d[0] + "' min='" + d[2] + "' max='" + d[3] + "' step='" + d[4] + "' value='" + d[5] + "'>" +
        "<span class='small'>" + d[7] + "</span>";
      grid.appendChild(w);
    });
    var timer;
    function upd() { DEFS.forEach(function (d) { document.getElementById("so-" + d[0]).textContent = document.getElementById("sp-" + d[0]).value + " " + d[6]; }); }
    grid.addEventListener("input", function () { upd(); clearTimeout(timer); timer = setTimeout(render, 250); });
    document.getElementById("sim-reset").addEventListener("click", function () {
      DEFS.forEach(function (d) { document.getElementById("sp-" + d[0]).value = d[5]; }); upd(); render();
    });
    document.querySelectorAll(".sim-tabs button").forEach(function (b) {
      b.addEventListener("click", function () {
        scenario = b.dataset.s;
        document.querySelectorAll(".sim-tabs button").forEach(function (x) { x.setAttribute("aria-selected", x === b ? "true" : "false"); });
        fillTables(results); if (window.Plotly) draw(results);
      });
    });
    upd();
    // compute the tables now; load the chart library when the section approaches
    results = compute(); fillTables(results);
    new IntersectionObserver(function (en, io) {
      if (en.some(function (e) { return e.isIntersecting; })) { io.disconnect(); loadPlotly().then(function () { draw(results); }); }
    }, { rootMargin: "400px" }).observe(document.getElementById("sim-chart"));
  }
  window.__cstrSim = { run: run, ssDuty: ssDuty, phFromState: phFromState };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init); else init();
})();
