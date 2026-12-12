// Block diagram explanations, gallery lightbox.
(function () {
  var INFO = {
    setpoint: ["Setpoint (r)", "The target pH, typed from a laptop over USB serial (for example sp 6.0 on Demo Day). We operate between pH 5.0 and 6.5, where the titration curve is less steep than near neutral."],
    controller: ["PI controller: Arduino Nano on our custom carrier PCB", "Every 10 s window the Nano computes e = pH − setpoint and u = Kp·e + Ki·ΣeΔt (limited to 0 to 1), then runs the vinegar pump for u × 10 s. The proportional term reacts to the current error; the integral term builds up the steady acid flow needed to cancel the base feed, removing steady-state error. Anti-windup stops the integral from growing while the pump is fully on or off. Firmware defaults: Kp = 0.50, Ki = 0.002 per second (integral time 250 s)."],
    actuator: ["Actuator: vinegar (acid) pump, MOSFET PWM", "A 12 V peristaltic pump switched by a MOSFET module from pin D10. The control input u is the fraction of each control window that the pump is on. Acid is the only thing the controller can add, so it can only push pH down; pH rises again only through the constant base feed."],
    plant: ["Plant: the stirred-tank reactor", "A 3D-printed stirred tank (2 L chamber in our milestone design) with an overflow outlet that keeps the volume constant. Its time scale is the residence time, volume divided by total inflow. The output y is the tank pH, a nonlinear function of the acid and base concentrations. We never measured the flow rates, so the residence time is unknown; the simulation section shows how it shapes the response."],
    base: ["Disturbance: sodium bicarbonate (base) pump", "A second peristaltic pump feeds base at a constant rate, set by a driver knob. It is what the controller fights against. For the disturbance test we turn this knob up by 25%, which makes the pH rise until the controller increases the acid duty."],
    stirrer: ["Stirrer (constant speed)", "A 12 V DC gear motor turns a stainless-steel shaft with a printed impeller, through a DC motor driver. It runs at a constant speed and mixes the tank so the probe sees a representative pH."],
    sensor: ["Sensor: DFRobot SEN0161-V2 pH probe", "An analog pH probe and signal board, read by the Nano's ADC. It responds over several seconds, so our plan treats it as a first-order lag with a delay. Early tests read 0.25-0.5 pH below the true value, so we adopted a rinse-and-blot routine and two-point calibration (pH 7 and pH 4 buffers). A DS18B20 temperature probe corrects the calibration for temperature."],
    filter: ["Filter and calibration", "The firmware averages the reading over 2 s to reduce noise from electrical interference and CO₂ bubbles, applies DS18B20 temperature correction, then applies the stored two-point calibration to get the measured pH yₘ. For the noise test, the firmware can add ±0.1 pH of random noise here (noise 0.1)."],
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
