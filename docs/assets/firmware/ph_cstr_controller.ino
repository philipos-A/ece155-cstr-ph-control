/*
 * pH CSTR Controller  -  ECE 155 Team 09
 *
 * Continuous stirred-tank reactor:
 *   - Base (NaHCO3) feed and stirrer run at constant speed from their own
 *     motor-driver knobs (NOT controlled by this sketch).
 *   - The Arduino controls ONLY the acid (vinegar) pump, through the MOSFET
 *     module on J6 (D10). Acid lowers pH. If pH falls below the setpoint the
 *     controller can only stop dosing and let the base feed bring it back up.
 *
 * Acid command u = fraction of each control window the acid pump is ON
 * (time-proportioning at a fixed PWM speed, so the flow per second is known).
 *
 * MODES   off  - acid pump off
 *         open - fixed duty u = openDuty   ("controller OFF" comparison)
 *         pi   - PI controller with anti-windup
 *         bang - on/off threshold control (old demo style, for comparison)
 *
 * DEMO OBJECTIVES
 *   1. Regulation: the OLED always shows mean and RMS error over the last
 *      5 min (rolling). Leave it running in 'pi' mode before judges arrive.
 *   2. Disturbance: turn the base knob up (or pour in base) and type
 *      'test dist' -> OLED shows peak deviation and recovery time.
 *   3. Noise: 'noise 0.1' -> controller sees noisy pH; rolling RMS of the
 *      TRUE pH shows it still holds. 'noise 0' to turn off.
 *
 * TESTS (metrics computed on the board, printed as '#' lines)
 *   test reg   wait until pH stays within +/-0.1 for 2 min, then record
 *              'regwin' seconds -> mean error, RMS error       (objectives 1, 4)
 *   test dist  type this the moment you apply the disturbance (turn the base
 *              knob / add base) -> peak deviation, recovery time  (objective 2)
 *   step X     change setpoint to X -> overshoot, settling time    (objective 3)
 *   noise A    add uniform +/-A pH noise to what the controller sees (obj. 4)
 *   run N      tag following logs and summaries with run number N  (obj. 5)
 *
 * Type 'help' in the Serial Monitor (115200 baud, line ending = Newline).
 *
 * Calibration (same as before, but pump is forced OFF):
 *   probe in pH 7 buffer: enterph -> calph -> exitph
 *   probe in pH 4 buffer: enterph -> calph -> exitph
 *
 * Board pinout (pH CSTR Carrier Board):
 *   pH signal board  J3 -> A0        DS18B20  J2 -> D2 (R1 4.7k pull-up)
 *   OLED             J1 -> A4/A5, reset D4, I2C 0x3D
 *   Acid MOSFET      J6 -> D10 (12 V from J9)
 *   Base MOSFET      J4 -> D9  (unused: base pump on its own driver)
 *   Stirrer MOSFET   J7 -> D6  (unused: stirrer on its own driver)
 *
 * Libraries: SSD1306Ascii (Bill Greiman), OneWire (Paul Stoffregen)
 * pH calibration is done in this sketch and reads/writes the same EEPROM
 * slots as the DFRobot library, so your existing calibration still works.
 */

#include <EEPROM.h>
#include <Wire.h>
#include "SSD1306Ascii.h"
#include "SSD1306AsciiWire.h"
#include <OneWire.h>

// ===================== Pins =====================
#define PH_PIN    A0
#define TEMP_PIN  2
#define OLED_RST  4
#define STIR_PIN  6
#define BASE_PIN  9
#define ACID_PIN  10

// ===================== Tunable settings =====================
// Hardware
const uint8_t ACID_PWM          = 255;    // acid pump speed while ON (0-255)
const float   ACID_ML_PER_MIN   = 70.0;   // MEASURE this at ACID_PWM (used for the acid volume log)
const unsigned long MIN_ON_MS   = 250;    // pulses shorter than this are skipped
const uint8_t BASE_BOARD_PWM    = 0;      // only if you move the base pump onto J4 (else 0)
const uint8_t STIR_BOARD_PWM    = 0;      // only if you move the stirrer onto J7 (else 0)

// Controller defaults (all changeable over Serial)
float setpoint  = 6.00;   // pH
float kp        = 0.50;   // duty per pH of error
float ki        = 0.002;  // duty per (pH * s)   -> integral time Kp/Ki = 250 s
float winS      = 10.0;   // control window, s (keep longer than the probe delay)
float uMax      = 1.00;   // max duty
float openDuty  = 0.30;   // duty used in 'open' mode
float bangDuty  = 0.50;   // duty used in 'bang' mode when pH is above setpoint
const float BANG_DEADBAND = 0.05;
float noiseAmp  = 0.0;    // injected measurement noise, +/- pH

// Test settings
const float BAND                 = 0.10;  // +/- pH band for "settled" / "recovered"
const unsigned long HOLD_S       = 30;    // must stay in band this long to count
const unsigned long REG_SETTLE_S = 120;   // reg test: time in band before recording starts
unsigned long regWinS            = 600;   // reg test recording window (10 min)
const unsigned long TEST_TIMEOUT_S = 2700; // give up waiting after 45 min
float tauMin                     = 0;     // residence time in minutes (0 = unknown)

// Safety
const unsigned long SAT_FAULT_S = 900;    // FAULT if PI sits at max duty for 15 min (acid empty?)
const float PH_MIN_OK    = 2.0;
const float PH_MAX_OK    = 12.0;
const float DEFAULT_TEMP = 25.0;          // used if the DS18B20 is not found
const int   EE_NEUTRAL   = 0x00;          // pH 7 buffer mV (same slot as DFRobot library)
const int   EE_ACID      = 0x04;          // pH 4 buffer mV (same slot as DFRobot library)
const int   EE_TCAL      = 0x10;          // calibration temperature

// ===================== OLED =====================
#define SCREEN_ADDRESS 0x3D
SSD1306AsciiWire oled;
uint8_t lastLayout = 255;

OneWire ds(TEMP_PIN);

// pH calibration (two-point, mV at pH 7 and pH 4 buffers)
float neutralMv = 1500.0;
float acidMv    = 2032.44;

// ===================== State =====================
enum Mode { M_OFF, M_OPEN, M_PICTRL, M_BANG, M_CAL, M_FAULT };
Mode mode = M_OFF;

enum Test { T_NONE, T_REG, T_DIST, T_STEP };
Test test = T_NONE;

// pH sampling (moving average of millivolts)
const uint8_t N_SAMPLES = 10;            // 10 x 200 ms = 2 s window
const unsigned long SAMPLE_MS = 200;
float mvBuf[N_SAMPLES];
uint8_t bufIdx = 0;
bool bufFull = false;
float mvAvg = 0.0;
float phTrue = 7.0;                      // filtered, temperature-corrected pH
float phSeen = 7.0;                      // what the controller sees (phTrue + injected noise)

// Temperature
bool tempOK = false;
float tempC = DEFAULT_TEMP;
float tCal = DEFAULT_TEMP;               // temperature at last calibration
unsigned long lastTempReq = 0;
bool tempPending = false;

// Control
float P = 0, I = 0, u = 0, uFilt = 0;
unsigned long winStart = 0, onMs = 0;
bool forceUpdate = false;
unsigned long satSince = 0;
bool acidOn = false;
unsigned long acidOnSince = 0, acidOnTotalMs = 0;

// Bookkeeping
int runId = 0;
char pendingEvent = '-';                 // S=setpoint O=mode T=test K=mark
const __FlashStringHelper* faultMsg = nullptr;

// Test accumulators
uint8_t testPhase = 0;
unsigned long testStart = 0, phaseStart = 0, inBandSince = 0, firstInBand = 0;
bool inBand = false, leftBand = false;
float eSum = 0, eSq = 0, eSeenSq = 0, eMaxAbs = 0, uSum = 0;
float peakDev = 0, overshoot = 0, stepFrom = 0;
int8_t stepDir = 1;
unsigned long nRec = 0;

// Rolling regulation stats: 10 blocks x 30 s = last 5 min
const uint8_t RB_N = 10;
const uint8_t RB_S = 30;
float rbSum[RB_N], rbSq[RB_N];
uint8_t rbCnt[RB_N];
uint8_t rbIdx = 0;
float rollMean = 0, rollRMS = 0;
unsigned int rollN = 0;

// Last disturbance result, kept on the OLED
bool haveLastDist = false;
float lastPeak = 0;
long lastRecS = 0;        // >0 recovery time s, 0 = never left band, -1 = not recovered

unsigned long lastSample = 0, lastDisplay = 0, lastLog = 0;

char cmdBuf[32];
uint8_t cmdLen = 0;

// Prototypes
void endTest(const __FlashStringHelper* why, bool finished);
void enterFault(const __FlashStringHelper* msg);

// ------------------------------------------------------------
const __FlashStringHelper* modeName(Mode m) {
  switch (m) {
    case M_OFF:   return F("OFF");
    case M_OPEN:  return F("OPEN");
    case M_PICTRL:    return F("PI");
    case M_BANG:  return F("BANG");
    case M_CAL:   return F("CAL");
    case M_FAULT: return F("FAULT");
  }
  return F("?");
}

const __FlashStringHelper* testName(Test t) {
  switch (t) {
    case T_NONE: return F("none");
    case T_REG:  return F("reg");
    case T_DIST: return F("dist");
    case T_STEP: return F("step");
  }
  return F("?");
}

bool controlActive() {
  return mode == M_OPEN || mode == M_PICTRL || mode == M_BANG;
}

void acidSet(bool on) {
  if (on == acidOn) return;
  if (on) {
    analogWrite(ACID_PIN, ACID_PWM);
    acidOnSince = millis();
  } else {
    analogWrite(ACID_PIN, 0);
    acidOnTotalMs += millis() - acidOnSince;
  }
  acidOn = on;
}

float acidML() {
  unsigned long ms = acidOnTotalMs + (acidOn ? millis() - acidOnSince : 0);
  return ms / 60000.0 * ACID_ML_PER_MIN;
}

void rollReset() {
  for (uint8_t i = 0; i < RB_N; i++) { rbSum[i] = 0; rbSq[i] = 0; rbCnt[i] = 0; }
  rbIdx = 0;
  rollN = 0;
  rollMean = 0;
  rollRMS = 0;
}

void rollAdd(float e) {
  if (rbCnt[rbIdx] >= RB_S) {               // current 30 s block full -> overwrite oldest
    rbIdx = (rbIdx + 1) % RB_N;
    rbSum[rbIdx] = 0; rbSq[rbIdx] = 0; rbCnt[rbIdx] = 0;
  }
  rbSum[rbIdx] += e;
  rbSq[rbIdx]  += e * e;
  rbCnt[rbIdx]++;
  float s = 0, q = 0;
  unsigned int n = 0;
  for (uint8_t i = 0; i < RB_N; i++) { s += rbSum[i]; q += rbSq[i]; n += rbCnt[i]; }
  rollN = n;
  rollMean = s / n;
  rollRMS = sqrt(q / n);
}

void setMode(Mode m) {
  if (m == M_PICTRL && mode == M_OPEN) I = openDuty;   // bumpless: start from the duty that was holding
  mode = m;
  satSince = 0;
  rollReset();
  if (controlActive()) {
    forceUpdate = true;
  } else {
    acidSet(false);
    u = 0; P = 0; onMs = 0;
  }
  pendingEvent = 'O';
  Serial.print(F("# mode -> "));
  Serial.println(modeName(m));
}

void enterFault(const __FlashStringHelper* msg) {
  faultMsg = msg;
  setMode(M_FAULT);
  Serial.print(F("# FAULT: "));
  Serial.println(msg);
  if (test != T_NONE) endTest(F("aborted by FAULT"), false);
}

// ---------------- Sensing ----------------
// Two-point linear calibration (same math as DFRobot_PH::readPH)
float mvToPH(float mv) {
  return 7.0 + 3.0 * (mv - neutralMv) / (neutralMv - acidMv);
}

// Nernst slope scales with absolute temperature; pH 7 is the isopotential point.
float correctTemp(float p) {
  return 7.0 + (p - 7.0) * (tCal + 273.15) / (tempC + 273.15);
}

void samplePH() {
  mvBuf[bufIdx] = analogRead(PH_PIN) / 1024.0 * 5000.0;   // millivolts
  bufIdx = (bufIdx + 1) % N_SAMPLES;
  if (bufIdx == 0) bufFull = true;

  uint8_t n = bufFull ? N_SAMPLES : bufIdx;
  float s = 0;
  for (uint8_t i = 0; i < n; i++) s += mvBuf[i];
  mvAvg = s / n;

  phTrue = correctTemp(mvToPH(mvAvg));
  phSeen = phTrue + noiseAmp * (random(-1000, 1001) / 1000.0);
}

void updateTemp(unsigned long now) {
  if (!tempOK) return;
  if (!tempPending) {
    ds.reset();
    ds.skip();
    ds.write(0x44);                         // start conversion (non-blocking)
    tempPending = true;
    lastTempReq = now;
  } else if (now - lastTempReq >= 800) {    // 12-bit conversion takes 750 ms
    uint8_t d[9];
    ds.reset();
    ds.skip();
    ds.write(0xBE);                         // read scratchpad
    for (uint8_t i = 0; i < 9; i++) d[i] = ds.read();
    if (OneWire::crc8(d, 8) == d[8]) {
      float t = (int16_t)((d[1] << 8) | d[0]) / 16.0;
      if (t > -20.0 && t < 80.0 && t != 85.0) tempC = t;   // 85 = power-on value
    }
    tempPending = false;
  }
}

// ---------------- Control ----------------
void controlUpdate(unsigned long now) {
  float e = phSeen - setpoint;              // + means too basic -> needs acid

  if (mode == M_PICTRL) {
    P = kp * e;
    float Inew = constrain(I + ki * e * winS, 0.0, uMax);
    float uTry = P + Inew;
    // anti-windup: don't integrate further into saturation
    bool windup = (uTry > uMax && e > 0) || (uTry < 0 && e < 0);
    if (!windup) I = Inew;
    u = constrain(P + I, 0.0, uMax);
    uFilt += 0.1 * (u - uFilt);             // running estimate of steady-state duty

    if (u >= uMax - 0.001) {
      if (satSince == 0) satSince = now ? now : 1;
      else if (now - satSince >= SAT_FAULT_S * 1000UL) {
        enterFault(F("ACID AT MAX TOO LONG"));
        return;
      }
    } else {
      satSince = 0;
    }
  } else if (mode == M_OPEN) {
    P = 0;
    u = constrain(openDuty, 0.0, uMax);
  } else if (mode == M_BANG) {
    P = 0;
    u = (e > BANG_DEADBAND) ? bangDuty : 0.0;
  }

  onMs = (unsigned long)(u * winS * 1000.0);
  if (onMs < MIN_ON_MS) onMs = 0;
  winStart = now;
  acidSet(onMs > 0);
}

// ---------------- Tests ----------------
void printParams() {
  Serial.print(F("# params: sp="));   Serial.print(setpoint, 2);
  Serial.print(F(" kp="));            Serial.print(kp, 4);
  Serial.print(F(" ki="));            Serial.print(ki, 5);
  Serial.print(F(" win="));           Serial.print(winS, 1);
  Serial.print(F("s umax="));         Serial.print(uMax, 2);
  Serial.print(F(" open="));          Serial.print(openDuty, 3);
  Serial.print(F(" noise="));         Serial.print(noiseAmp, 3);
  Serial.print(F(" I="));             Serial.print(I, 3);
  Serial.print(F(" uAvg="));          Serial.print(uFilt, 3);
  Serial.print(F(" mode="));          Serial.print(modeName(mode));
  Serial.print(F(" run="));           Serial.print(runId);
  Serial.print(F(" T="));
  if (tempOK) Serial.print(tempC, 1); else Serial.print(F("none"));
  Serial.print(F(" Tcal="));          Serial.println(tCal, 1);
  Serial.print(F("# rolling: mean ")); Serial.print(rollMean, 3);
  Serial.print(F(" RMS "));            Serial.print(rollRMS, 3);
  Serial.print(F(" over "));           Serial.print(rollN);
  Serial.println(F(" s"));
}

void startTest(Test t) {
  if (test != T_NONE) endTest(F("replaced by new test"), false);
  test = t;
  testPhase = 0;
  testStart = phaseStart = millis();
  inBand = false; leftBand = false; firstInBand = 0;
  eSum = eSq = eSeenSq = eMaxAbs = uSum = 0;
  peakDev = overshoot = 0;
  nRec = 0;
  if (t != T_REG) rollReset();
  pendingEvent = 'T';
  Serial.print(F("# TEST START: "));
  Serial.print(testName(t));
  Serial.print(F("  run "));
  Serial.println(runId);
  printParams();
}

// true once pH has stayed within +/-BAND of setpoint for holdS seconds
bool bandHeld(float e, unsigned long now, unsigned long holdS) {
  if (fabs(e) <= BAND) {
    if (!inBand) {
      inBand = true;
      inBandSince = now;
      if (firstInBand == 0) firstInBand = now;
    }
    return now - inBandSince >= holdS * 1000UL;
  }
  inBand = false;
  return false;
}

void printPass(bool ok) {
  Serial.println(ok ? F(": PASS)") : F(": FAIL)"));
}

void printTime(const __FlashStringHelper* label, unsigned long ms) {
  float s = ms / 1000.0;
  Serial.print(F("# "));
  Serial.print(label);
  Serial.print(s, 0);
  Serial.print(F(" s ("));
  Serial.print(s / 60.0, 1);
  Serial.print(F(" min)"));
  if (tauMin > 0) {
    Serial.print(F("  (target < 2 tau = "));
    Serial.print(2 * tauMin, 1);
    Serial.print(F(" min"));
    printPass(s / 60.0 < 2 * tauMin);
  } else {
    Serial.println();
  }
}

void endTest(const __FlashStringHelper* why, bool finished) {
  Serial.print(F("# ===== "));
  Serial.print(testName(test));
  Serial.print(F(" RESULT, run "));
  Serial.print(runId);
  Serial.print(F(" - "));
  Serial.println(why);

  switch (test) {
    case T_REG: {
      if (nRec == 0) {
        Serial.println(F("# no data recorded (never settled)"));
        break;
      }
      float mean = eSum / nRec;
      float rms = sqrt(eSq / nRec);
      Serial.print(F("# sp "));       Serial.print(setpoint, 2);
      Serial.print(F(", noise +/-")); Serial.print(noiseAmp, 2);
      Serial.print(F(", mode "));     Serial.print(modeName(mode));
      Serial.print(F(", recorded "));  Serial.print(nRec);
      Serial.println(F(" s"));
      Serial.print(F("# mean error ")); Serial.print(mean, 3);
      Serial.print(F("  (target |mean| < 0.05"));
      printPass(fabs(mean) < 0.05);
      Serial.print(F("# RMS error  ")); Serial.print(rms, 3);
      Serial.print(F("  (target < 0.10"));
      printPass(rms < 0.10);
      Serial.print(F("# RMS seen by controller ")); Serial.print(sqrt(eSeenSq / nRec), 3);
      Serial.print(F(", max |error| ")); Serial.print(eMaxAbs, 3);
      Serial.print(F(", mean duty "));   Serial.print(100.0 * uSum / nRec, 1);
      Serial.println('%');
      break;
    }
    case T_DIST: {
      Serial.print(F("# peak deviation ")); Serial.print(peakDev, 3);
      Serial.print(F(" pH  (target |peak| < 0.5"));
      printPass(fabs(peakDev) < 0.5);
      if (!leftBand)     Serial.println(F("# pH never left +/-0.1 band"));
      else if (finished) printTime(F("recovery time "), inBandSince - testStart);
      else               Serial.println(F("# NOT recovered"));
      haveLastDist = true;
      lastPeak = peakDev;
      lastRecS = !leftBand ? 0 : (finished ? (long)((inBandSince - testStart) / 1000) : -1);
      break;
    }
    case T_STEP: {
      Serial.print(F("# step "));  Serial.print(stepFrom, 2);
      Serial.print(F(" -> "));     Serial.print(setpoint, 2);
      Serial.println(stepDir > 0 ? F(" (up: base feed only)") : F(" (down: acid)"));
      if (firstInBand) printTime(F("first within +/-0.1: "), firstInBand - testStart);
      if (finished)    printTime(F("settling time "), inBandSince - testStart);
      else             Serial.println(F("# NOT settled"));
      Serial.print(F("# overshoot ")); Serial.print(overshoot, 3);
      Serial.print(F(" pH  (target < 0.2"));
      printPass(overshoot < 0.2);
      break;
    }
    default: break;
  }
  if (test != T_REG) rollReset();
  test = T_NONE;
  pendingEvent = 'T';
}

void updateTest(unsigned long now) {          // called once per second
  if (test == T_NONE) return;
  float e = phTrue - setpoint;

  bool recording = (test == T_REG && testPhase == 1);
  if (!recording && now - testStart >= TEST_TIMEOUT_S * 1000UL) {
    endTest(F("TIMEOUT"), false);
    return;
  }

  switch (test) {
    case T_REG:
      if (testPhase == 0) {
        if (bandHeld(e, now, REG_SETTLE_S)) {
          testPhase = 1;
          phaseStart = now;
          Serial.print(F("# REG: settled, recording "));
          Serial.print(regWinS);
          Serial.println(F(" s"));
        }
      } else {
        float es = phSeen - setpoint;
        eSum += e;
        eSq += e * e;
        eSeenSq += es * es;
        uSum += u;
        nRec++;
        if (fabs(e) > eMaxAbs) eMaxAbs = fabs(e);
        if (now - phaseStart >= regWinS * 1000UL) endTest(F("done"), true);
      }
      break;

    case T_DIST:
      if (fabs(e) > fabs(peakDev)) peakDev = e;
      if (!leftBand) {
        if (fabs(e) > BAND) { leftBand = true; inBand = false; }
      } else if (bandHeld(e, now, HOLD_S)) {
        endTest(F("recovered"), true);
      }
      break;

    case T_STEP: {
      float os = (phTrue - setpoint) * stepDir;  // > 0 means past the new setpoint
      if (os > overshoot) overshoot = os;
      if (bandHeld(e, now, HOLD_S)) endTest(F("settled"), true);
      break;
    }
    default: break;
  }
}

// ---------------- Serial commands ----------------
void printHelp() {
  Serial.println(F("# mode off|open|pi|bang, stop, clear, sp X, step X, duty X, hold"));
  Serial.println(F("# kp ki win umax bang iset X, test reg|dist, abort, regwin tau noise run X, mark"));
  Serial.println(F("# status, help, enterph / calph / exitph"));
}

void ack(const __FlashStringHelper* name, float v, uint8_t dp) {
  Serial.print(F("# "));
  Serial.print(name);
  Serial.print(F(" = "));
  Serial.println(v, dp);
}


void handleCommand(char* line) {
  char* arg = strchr(line, ' ');
  if (arg) {
    *arg++ = 0;
    while (*arg == ' ') arg++;
  }
  bool has = arg && *arg;
  float v = has ? atof(arg) : 0;

  // ---- calibration (pump forced off) ----
  if (!strcmp(line, "enterph")) {
    if (test != T_NONE) endTest(F("aborted for calibration"), false);
    if (mode != M_CAL) setMode(M_CAL);
    Serial.println(F("# CAL: probe in pH 7 or pH 4 buffer, wait for mV to settle, then calph"));
    return;
  }
  if (!strcmp(line, "calph") || !strcmp(line, "exitph")) {
    if (mode != M_CAL) { Serial.println(F("# type enterph first")); return; }
    if (!strcmp(line, "calph")) {
      if (mvAvg > 1322 && mvAvg < 1678)      { neutralMv = mvAvg; Serial.print(F("# pH 7 buffer: ")); }
      else if (mvAvg > 1854 && mvAvg < 2210) { acidMv = mvAvg;    Serial.print(F("# pH 4 buffer: ")); }
      else { Serial.print(F("# buffer not recognized: ")); }
      Serial.print(mvAvg, 1);
      Serial.println(F(" mV  (exitph to save)"));
      return;
    }
    EEPROM.put(EE_NEUTRAL, neutralMv);
    EEPROM.put(EE_ACID, acidMv);
    if (tempOK) { tCal = tempC; EEPROM.put(EE_TCAL, tCal); }
    Serial.print(F("# saved: pH7 = "));  Serial.print(neutralMv, 1);
    Serial.print(F(" mV, pH4 = "));      Serial.print(acidMv, 1);
    Serial.println(F(" mV"));
    setMode(M_OFF);
    return;
  }
  if (mode == M_CAL) { Serial.println(F("# in calibration: finish with exitph")); return; }

  // ---- modes ----
  if (!strcmp(line, "mode") && has) {
    if (mode == M_FAULT) { Serial.println(F("# FAULT: type clear first")); return; }
    if      (!strcmp(arg, "off"))  setMode(M_OFF);
    else if (!strcmp(arg, "open")) setMode(M_OPEN);
    else if (!strcmp(arg, "pi"))   setMode(M_PICTRL);
    else if (!strcmp(arg, "bang")) setMode(M_BANG);
    else Serial.println(F("# mode off|open|pi|bang"));
  }
  else if (!strcmp(line, "stop")) setMode(M_OFF);
  else if (!strcmp(line, "clear")) { if (mode == M_FAULT) setMode(M_OFF); }
  else if (!strcmp(line, "hold")) {
    if (mode == M_FAULT) { Serial.println(F("# FAULT: type clear first")); return; }
    openDuty = (mode == M_PICTRL) ? uFilt : u;
    ack(F("open duty (held)"), openDuty, 3);
    setMode(M_OPEN);
  }

  // ---- setpoint ----
  else if (!strcmp(line, "sp") && has) {
    setpoint = constrain(v, 3.0, 9.0);
    rollReset();
    pendingEvent = 'S';
    ack(F("setpoint"), setpoint, 2);
  }
  else if (!strcmp(line, "step") && has) {
    if (test != T_NONE) endTest(F("replaced by step"), false);
    stepFrom = setpoint;
    setpoint = constrain(v, 3.0, 9.0);
    stepDir = (setpoint >= stepFrom) ? 1 : -1;
    ack(F("setpoint"), setpoint, 2);
    startTest(T_STEP);
  }

  // ---- parameters ----
  else if (!strcmp(line, "duty") && has) { openDuty = constrain(v, 0.0, 1.0); ack(F("open duty"), openDuty, 3); if (mode == M_OPEN) forceUpdate = true; }
  else if (!strcmp(line, "kp") && has)    { kp = max(v, 0.0f); ack(F("kp"), kp, 4); }
  else if (!strcmp(line, "ki") && has)    { ki = max(v, 0.0f); ack(F("ki"), ki, 5); }
  else if (!strcmp(line, "win") && has)   { winS = constrain(v, 2.0, 120.0); ack(F("window s"), winS, 1); }
  else if (!strcmp(line, "umax") && has)  { uMax = constrain(v, 0.05, 1.0); ack(F("umax"), uMax, 2); }
  else if (!strcmp(line, "bang") && has)  { bangDuty = constrain(v, 0.0, 1.0); ack(F("bang duty"), bangDuty, 2); }
  else if (!strcmp(line, "iset") && has)  { I = constrain(v, 0.0, uMax); ack(F("integral"), I, 3); }
  else if (!strcmp(line, "noise") && has) { noiseAmp = constrain(v, 0.0, 1.0); rollReset(); pendingEvent = 'S'; ack(F("noise +/-"), noiseAmp, 3); }
  else if (!strcmp(line, "regwin") && has){ regWinS = (unsigned long)constrain(v, 30.0, 3600.0); ack(F("reg window s"), regWinS, 0); }
  else if (!strcmp(line, "tau") && has)   { tauMin = max(v, 0.0f); ack(F("tau min"), tauMin, 1); }
  else if (!strcmp(line, "run") && has)   { runId = (int)v; ack(F("run"), runId, 0); }

  // ---- tests ----
  else if (!strcmp(line, "test") && has) {
    if (!strcmp(arg, "reg"))       startTest(T_REG);
    else if (!strcmp(arg, "dist")) startTest(T_DIST);
    else Serial.println(F("# test reg|dist   (use step X for setpoint tests)"));
  }
  else if (!strcmp(line, "abort")) { if (test != T_NONE) endTest(F("aborted"), false); }
  else if (!strcmp(line, "mark")) {
    pendingEvent = 'K';
    Serial.print(F("# MARK at t="));
    Serial.println(millis() / 1000.0, 1);
  }
  else if (!strcmp(line, "status")) printParams();
  else if (!strcmp(line, "help"))   printHelp();
  else Serial.println(F("# ? unknown command (type help)"));
}

void readSerial() {
  while (Serial.available() > 0) {
    char c = Serial.read();
    if (c == '\n' || c == '\r') {
      if (cmdLen > 0) {
        cmdBuf[cmdLen] = 0;
        handleCommand(cmdBuf);
        cmdLen = 0;
      }
    } else if (cmdLen < sizeof(cmdBuf) - 1) {
      cmdBuf[cmdLen++] = tolower(c);
    }
  }
}

// ---------------- Display + log ----------------
void row(uint8_t r) { oled.setCursor(0, r); }
void eol() { oled.clearToEOL(); }

void updateDisplay() {
  uint8_t layout = (mode == M_FAULT) ? 1 : (mode == M_CAL) ? 2 : 0;
  if (layout != lastLayout) { oled.clear(); lastLayout = layout; }

  if (layout == 1) {
    oled.set2X(); row(0); oled.print(F("FAULT")); eol();
    oled.set1X();
    row(3); oled.print(faultMsg); eol();
    row(4); oled.print(F("pH ")); oled.print(phTrue, 2); eol();
    row(6); oled.print(F("type 'clear'")); eol();
  }
  else if (layout == 2) {
    oled.set1X();
    row(0); oled.print(F("CALIBRATION MODE")); eol();
    row(1); oled.print(F("Pump off")); eol();
    oled.set2X(); row(3); oled.print(F("pH ")); oled.print(phTrue, 2); eol();
    oled.set1X();
    row(5); oled.print(mvAvg, 0); oled.print(F(" mV")); eol();
    row(7); oled.print(F("exitph when done")); eol();
  }
  else {
    unsigned long now = millis();
    oled.set2X(); row(0); oled.print(F("pH ")); oled.print(phTrue, 2); eol();
    oled.set1X();

    row(2); oled.print(F("Target ")); oled.print(setpoint, 2);
    if (tempOK) { oled.print(F("  ")); oled.print(tempC, 1); oled.print('C'); }
    eol();

    row(3); oled.print(modeName(mode)); oled.print(F("  acid "));
    oled.print(u * 100.0, 0); oled.print('%');
    if (acidOn) oled.print(F(" ON"));
    eol();

    // Objective 1: rolling regulation error
    row(4);
    if (rollN > 0) {
      oled.print(F("RMS ")); oled.print(rollRMS, 3);
      oled.print(F(" avg ")); oled.print(rollMean, 3);
    } else {
      oled.print(F("RMS --"));
    }
    eol();
    row(5);
    if (test == T_DIST || test == T_STEP) oled.print(F("(paused for test)"));
    else if (rollN > 0) { oled.print(F("over last ")); oled.print(rollN / 60.0, 1); oled.print(F(" min")); }
    else if (controlActive()) oled.print(F("(collecting)"));
    eol();

    // Objective 2: disturbance (live, then last result)
    row(6);
    switch (test) {
      case T_DIST:
        oled.print(F("DIST pk ")); oled.print(peakDev, 2);
        oled.print(' '); oled.print((now - testStart) / 1000); oled.print('s');
        break;
      case T_STEP:
        oled.print(F("STEP os ")); oled.print(overshoot, 2);
        oled.print(' '); oled.print((now - testStart) / 1000); oled.print('s');
        break;
      case T_REG:
        if (testPhase == 0) oled.print(F("REG settling"));
        else { oled.print(F("REG rec ")); oled.print((now - phaseStart) / 1000); oled.print('/'); oled.print(regWinS); }
        break;
      default:
        if (haveLastDist) {
          oled.print(F("Dist pk ")); oled.print(fabs(lastPeak), 2);
          if (lastRecS > 0)       { oled.print(F(" rec ")); oled.print(lastRecS); oled.print('s'); }
          else if (lastRecS == 0) oled.print(F(" in band"));
          else                    oled.print(F(" no rec"));
        }
        break;
    }
    eol();

    // Objective 3: noise status
    row(7);
    if (noiseAmp > 0) { oled.print(F("NOISE ON +/-")); oled.print(noiseAmp, 2); }
    else { oled.print(F("acid used ")); oled.print(acidML(), 0); oled.print(F(" mL")); }
    eol();
  }
}

void logLine(unsigned long now) {
  // CSV: time_s,run,mode,sp,pH,pH_seen,temp_C,error,P,I,u,acid_on,acid_mL,roll_mean,roll_rms,test,event
  Serial.print(now / 1000.0, 1);       Serial.print(',');
  Serial.print(runId);                 Serial.print(',');
  Serial.print(modeName(mode));        Serial.print(',');
  Serial.print(setpoint, 2);           Serial.print(',');
  Serial.print(phTrue, 3);             Serial.print(',');
  Serial.print(phSeen, 3);             Serial.print(',');
  Serial.print(tempC, 1);              Serial.print(',');
  Serial.print(phTrue - setpoint, 3);  Serial.print(',');
  Serial.print(P, 3);                  Serial.print(',');
  Serial.print(I, 3);                  Serial.print(',');
  Serial.print(u, 3);                  Serial.print(',');
  Serial.print(acidOn ? 1 : 0);        Serial.print(',');
  Serial.print(acidML(), 1);           Serial.print(',');
  Serial.print(rollMean, 3);           Serial.print(',');
  Serial.print(rollRMS, 3);            Serial.print(',');
  Serial.print(testName(test));        Serial.print(',');
  Serial.println(pendingEvent);
  pendingEvent = '-';
}

// ------------------------------------------------------------
void setup() {
  pinMode(ACID_PIN, OUTPUT);
  analogWrite(ACID_PIN, 0);                 // acid pump off first
  pinMode(BASE_PIN, OUTPUT);
  analogWrite(BASE_PIN, BASE_BOARD_PWM);
  pinMode(STIR_PIN, OUTPUT);
  analogWrite(STIR_PIN, STIR_BOARD_PWM);

  Serial.begin(115200);
  randomSeed(analogRead(A7));

  // Load pH calibration (same EEPROM slots the DFRobot library used)
  EEPROM.get(EE_NEUTRAL, neutralMv);
  EEPROM.get(EE_ACID, acidMv);
  if (isnan(neutralMv) || neutralMv < 1322 || neutralMv > 1678) neutralMv = 1500.0;
  if (isnan(acidMv) || acidMv < 1854 || acidMv > 2210)          acidMv = 2032.44;
  EEPROM.get(EE_TCAL, tCal);
  if (isnan(tCal) || tCal < 0.0 || tCal > 50.0) tCal = DEFAULT_TEMP;

  // DS18B20: present if something answers on the 1-Wire bus
  tempOK = ds.reset();

  Wire.begin();
  Wire.setClock(400000L);
  oled.begin(&Adafruit128x64, SCREEN_ADDRESS, OLED_RST);
  oled.setFont(Adafruit5x7);
  oled.clear();

  Serial.println(F("# pH CSTR controller - ECE 155 Team 09"));
  Serial.print(F("# DS18B20: "));
  Serial.println(tempOK ? F("found") : F("NOT found, using 25.0 C"));
  printParams();
  printHelp();
  Serial.println(F("time_s,run,mode,sp,pH,pH_seen,temp_C,error,P,I,u,acid_on,acid_mL,roll_mean,roll_rms,test,event"));
}

void loop() {
  unsigned long now = millis();

  readSerial();

  if (now - lastSample >= SAMPLE_MS) {
    lastSample = now;
    samplePH();
  }
  updateTemp(now);

  // Safety: bad reading while dosing
  if (bufFull && controlActive() && (phTrue < PH_MIN_OK || phTrue > PH_MAX_OK)) {
    enterFault(F("BAD PH READING"));
  }

  // Control: new decision every window, pump on for u * window
  if (controlActive() && bufFull) {
    if (forceUpdate || now - winStart >= (unsigned long)(winS * 1000.0)) {
      forceUpdate = false;
      controlUpdate(now);
    }
    if (acidOn && now - winStart >= onMs) acidSet(false);
  } else {
    acidSet(false);
  }

  if (now - lastDisplay >= 500) {
    lastDisplay = now;
    updateDisplay();
  }

  // Log once a second (during calibration just print mV so you can see it settle)
  if (now - lastLog >= 1000) {
    lastLog = now;
    if (mode == M_CAL) {
      Serial.print(F("# CAL "));
      Serial.print(mvAvg, 1);
      Serial.print(F(" mV  pH "));
      Serial.println(phTrue, 2);
    } else {
      if (bufFull && controlActive() && (test == T_NONE || test == T_REG)) rollAdd(phTrue - setpoint);
      logLine(now);
      updateTest(now);
    }
  }
}
