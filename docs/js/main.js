// Block diagram explanations, gallery lightbox.
(function () {
  var INFO = {
    setpoint: ["Setpoint (r)", "The target pH, typed from a laptop over USB serial (for example sp 6.0 on Demo Day). We operate between pH 5.0 and 6.5, where the titration curve is less steep than near neutral."],
    controller: ["PI controller: Arduino Nano on our custom carrier PCB", "Every control window the Nano compares the measured pH with the setpoint and computes how long to run the vinegar pump. The proportional term reacts to the current error; the integral term removes the steady offset caused by the continuous base feed. Final gains: [TODO]."],
    actuator: ["Actuator: vinegar (acid) pump, MOSFET PWM", "A 12 V peristaltic pump switched by a MOSFET module. The control input u is the fraction of each control window that the pump is on. Acid is the only thing the controller can add, so it can only push pH down; pH rises again only through the constant base feed."],
    plant: ["Plant: the stirred-tank reactor", "A 3D-printed stirred tank (2 L chamber in our milestone design) with an overflow outlet that keeps the volume constant. Its time scale is the residence time, volume divided by total inflow. The output y is the tank pH, a nonlinear function of the acid and base concentrations. Residence time: [TODO]."],
    base: ["Disturbance: sodium bicarbonate (base) pump", "A second peristaltic pump feeds base at a constant, knob-set rate. It is what the controller fights against. For the disturbance test we turn this knob up by 25%, which makes the pH rise until the controller increases the acid duty."],
    stirrer: ["Stirrer (constant speed)", "A 12 V DC gear motor turns a stainless-steel shaft with a printed impeller, through a DC motor driver. It runs at a constant speed and mixes the tank so the probe sees a representative pH."],
    sensor: ["Sensor: DFRobot SEN0161-V2 pH probe", "An analog pH probe and signal board, read by the Nano's ADC. It responds over several seconds, so our plan treats it as a first-order lag with a delay. Early tests read 0.25-0.5 pH below the true value, so we adopted a rinse-and-blot routine and two-point calibration (pH 7 and pH 4 buffers). [TODO: confirm whether DS18B20 temperature compensation is in the final build.]"],
    filter: ["Filter and calibration", "Our design filters or averages raw readings to reduce noise from electrical interference and CO₂ bubbles [TODO: confirm the filter used], then applies the stored two-point calibration to get the measured pH yₘ. For the noise test, the firmware can add ±0.1 pH of random noise here (noise 0.1)."],
    display: ["OLED display and serial log", "A 0.96-inch SSD1306 OLED shows pH, target, mode, and live test results (RMS error over the last 5 minutes, disturbance peak and recovery time). The same data is logged over serial to a laptop."]
  };
  var title = document.getElementById("ex-title"), body = document.getElementById("ex-body");
  var blocks = document.querySelectorAll(".blk");
  function show(el) {
    var d = INFO[el.dataset.k]; if (!d) return;
    blocks.forEach(function (b) { b.classList.remove("active"); b.setAttribute("aria-pressed", "false"); });
    el.classList.add("active"); el.setAttribute("aria-pressed", "true");
    title.textContent = d[0]; body.textContent = d[1];
  }
  blocks.forEach(function (b) {
    b.setAttribute("aria-pressed", "false");
    b.addEventListener("click", function () { show(b); });
    b.addEventListener("keydown", function (e) {
      if (e.key === "Enter" || e.key === " ") { e.preventDefault(); show(b); }
    });
  });

  // Lightbox
  var dlg = document.getElementById("lightbox");
  if (dlg && dlg.showModal) {
    var big = dlg.querySelector("img"), cap = dlg.querySelector(".lb-cap");
    document.querySelectorAll(".g-btn").forEach(function (btn) {
      var img = btn.querySelector("img");
      btn.setAttribute("aria-label", "Enlarge image: " + img.alt);
      btn.addEventListener("click", function () {
        big.src = img.src; big.alt = img.alt;
        cap.textContent = btn.parentElement.querySelector("p").textContent;
        dlg.showModal();
      });
    });
    dlg.querySelector(".lb-close").addEventListener("click", function () { dlg.close(); });
    dlg.addEventListener("click", function (e) { if (e.target === dlg) dlg.close(); });
  }
})();
